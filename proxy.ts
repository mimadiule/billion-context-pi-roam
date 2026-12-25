// Self-managed proxy: attach to a healthy proxy at the configured origin, otherwise spawn the
// installed `billion-context` proxy detached (no console window) with a parent-pid watchdog tied
// to this process, then wait for it to become healthy. Mirrors the native dsh/pi bootstrap.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { readConfig } from "./config.ts";

const HEALTH_TIMEOUT_MS = 2000;
const SPAWN_WAIT_MS = 15_000;
const SPAWN_POLL_MS = 250;

export type ProxyHealth = { ok?: boolean; pid?: number; version?: string };

/** Probe `/__bili/health`; undefined when unreachable or not a healthy bili proxy. */
export async function probeHealth(origin: string): Promise<ProxyHealth | undefined> {
	try {
		const response = await fetch(`${origin}/__bili/health`, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) });
		if (!response.ok) return undefined;
		const json = (await response.json()) as ProxyHealth;
		return json.ok ? json : undefined;
	} catch {
		return undefined;
	}
}

/** Locate `billion-context/dist/index.js` from the env, PATH entries, or standard global roots. */
export function findProxyScript(): string | undefined {
	const explicit = process.env.BILLION_CONTEXT_PROXY_SCRIPT?.trim();
	if (explicit && existsSync(explicit)) return explicit;
	const roots = [
		join(homedir(), ".npm-global", "node_modules"),
		join(process.env.APPDATA ?? "", "npm", "node_modules"),
		join(dirname(process.execPath), "node_modules"),
		join(dirname(process.execPath), "..", "lib", "node_modules"),
	];
	for (const dir of (process.env.PATH ?? "").split(delimiter)) {
		if (!dir) continue;
		roots.push(join(dir, "node_modules"), join(dir, "..", "lib", "node_modules"));
	}
	for (const root of roots) {
		const candidate = join(root, "billion-context", "dist", "index.js");
		if (existsSync(candidate)) return candidate;
	}
	return undefined;
}

/** Ensure a bili proxy is reachable at the configured origin. Returns its origin or undefined. */
export async function ensureProxy(): Promise<string | undefined> {
	const config = await readConfig();
	if (!config.enabled) return undefined;
	const explicit = process.env.BILLION_CONTEXT_PROXY?.trim();
	const origin = explicit || config.origin;
	if (await probeHealth(origin)) return origin;
	// An explicit BILLION_CONTEXT_PROXY is an attach target: never spawn a second proxy behind it.
	if (explicit) return undefined;
	const script = findProxyScript();
	if (!script) {
		console.warn(`[billion-context] no bili proxy at ${origin} and billion-context is not installed; tools disabled`);
		return undefined;
	}
	const url = new URL(origin);
	const host = url.hostname;
	const port = url.port || (url.protocol === "https:" ? "443" : "80");
	const child = spawn(process.execPath, [script, "start", "--host", host, "--port", port], {
		detached: true,
		windowsHide: true,
		stdio: "ignore",
		env: {
			...process.env,
			BILI_PARENT_PID: String(process.pid),
			BILI_LAUNCHER_LANE: "pi-roam",
		},
	});
	child.on("error", (error) => console.warn(`[billion-context] proxy spawn failed: ${String(error)}`));
	child.unref();
	const deadline = Date.now() + SPAWN_WAIT_MS;
	while (Date.now() < deadline) {
		if (await probeHealth(origin)) return origin;
		const { promise, resolve } = Promise.withResolvers<void>();
		setTimeout(resolve, SPAWN_POLL_MS);
		await promise;
	}
	console.warn(
		`[billion-context] spawned proxy (pid ${child.pid}) did not become healthy at ${origin}; tools disabled`,
	);
	return undefined;
}
