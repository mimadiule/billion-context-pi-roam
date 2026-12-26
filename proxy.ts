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
/** After the first healthy probe, re-probe at this delay to make sure the spawned proxy stays up
 * (a proxy that binds the port and then dies must not be reported as ready). */
const START_STABLE_MS = 2_000;
/** Heartbeat: re-probe the proxy this often and respawn it when it has died. */
const HEARTBEAT_MS = 30_000;

function delay(ms: number): Promise<void> {
	const { promise, resolve } = Promise.withResolvers<void>();
	setTimeout(resolve, ms);
	return promise;
}

export type ProxyHealth = {
	ok?: boolean;
	pid?: number;
	version?: string;
	instanceId?: string;
	watchdog?: { armed?: boolean; parentPid?: number };
};

/** False when the pid is definitely gone (ESRCH); true when it exists or we cannot tell. */
function pidAlive(pid: number | undefined): boolean {
	if (!pid || pid <= 0 || pid === process.pid) return true;
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

/** Deep probe: the proxy answers health AND its manifest endpoint works (exercises the session
 * store and tool assembly that a bare `ok` does not). Also reports whether the instance is
 * "doomed": its parent-pid watchdog is armed but the parent is already dead, so it will exit on
 * its own shortly — it must not be treated as a usable proxy. */
export async function probeDeep(origin: string): Promise<{ health: ProxyHealth; doomed: boolean } | undefined> {
	const health = await probeHealth(origin);
	if (!health) return undefined;
	try {
		const response = await fetch(`${origin}/__bili/plugin/manifest`, {
			signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
		});
		if (!response.ok) return undefined;
		const manifest = (await response.json()) as { ok?: boolean; toolNames?: string[] };
		if (!manifest.ok || !manifest.toolNames?.length) return undefined;
	} catch {
		return undefined;
	}
	const doomed =
		health.watchdog?.armed === true &&
		typeof health.watchdog.parentPid === "number" &&
		!pidAlive(health.watchdog.parentPid);
	return { health, doomed };
}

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

/** True when the first healthy probe is followed, START_STABLE_MS later, by a second deep probe
 * from the SAME instance: a proxy that dies right after binding (stale lock, crash on init) or
 * one being replaced mid-probe by another instance (flapping port) is not "ready". */
export async function probeStable(origin: string): Promise<ProxyHealth | undefined> {
	const first = await probeDeep(origin);
	if (!first || first.doomed) return undefined;
	await delay(START_STABLE_MS);
	const second = await probeDeep(origin);
	if (!second || second.doomed) return undefined;
	if (first.health.instanceId && second.health.instanceId && first.health.instanceId !== second.health.instanceId) {
		return undefined;
	}
	return second.health;
}

/** Ensure a bili proxy is reachable at the configured origin. Returns its origin or undefined. */
export async function ensureProxy(): Promise<string | undefined> {
	const config = await readConfig();
	if (!config.enabled) return undefined;
	const explicit = process.env.BILLION_CONTEXT_PROXY?.trim();
	const origin = explicit || config.origin;
	const attached = await probeDeep(origin);
	if (attached && !attached.doomed) return origin;
	// A watchdog-doomed instance still holds the port; wait briefly for it to exit, then spawn ours.
	if (attached?.doomed) {
		console.warn(`[billion-context] proxy at ${origin} is watchdog-doomed (parent gone); waiting for it to exit`);
		const deadline = Date.now() + SPAWN_WAIT_MS;
		while (Date.now() < deadline) {
			await delay(SPAWN_POLL_MS * 4);
			if (!(await probeHealth(origin))) break;
		}
	}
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
		if (await probeStable(origin)) return origin;
		const { promise, resolve } = Promise.withResolvers<void>();
		setTimeout(resolve, SPAWN_POLL_MS);
		await promise;
	}
	console.warn(`[billion-context] spawned proxy (pid ${child.pid}) did not stay healthy at ${origin}; tools disabled`);
	return undefined;
}

/**
 * Keep the proxy alive for the process's lifetime: probe every HEARTBEAT_MS and re-run
 * ensureProxy when it is gone. Initial state is re-checked too, so a proxy that died between
 * server start and the first beat is respawned here. Returns a stop function (never in practice).
 */
export function startProxyHeartbeat(): () => void {
	let ensuring = false;
	const beat = () => {
		if (ensuring) return;
		ensuring = true;
		void (async () => {
			try {
				const config = await readConfig();
				if (!config.enabled) return;
				if (await probeHealth(config.origin)) return;
				console.warn(`[billion-context] heartbeat: proxy at ${config.origin} is down; restarting it`);
				const ready = await ensureProxy();
				if (ready) console.log(`[billion-context] heartbeat: proxy ready again at ${ready}`);
				else console.warn(`[billion-context] heartbeat: restart failed; will retry next beat`);
			} finally {
				ensuring = false;
			}
		})();
	};
	const timer = setInterval(beat, HEARTBEAT_MS);
	timer.unref?.();
	return () => clearInterval(timer);
}
