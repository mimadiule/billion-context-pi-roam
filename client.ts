// bili cooperative plugin protocol v2 client (docs/plugin-protocol.md):
// the plugin is a thin pipe — tool schemas and compression philosophy come from the
// running proxy via the manifest, executions forward verbatim, results return verbatim.
import { DEFAULT_ORIGIN } from "./config.ts";

export type ManifestTool = { name: string; description?: string; input_schema?: unknown };
export type Manifest = {
	ok?: boolean;
	protocolVersion?: number;
	toolNames?: string[];
	tools?: { anthropic?: ManifestTool[] };
};

export function proxyOrigin(): string {
	const env = (globalThis as typeof globalThis & { process?: { env?: Record<string, string | undefined> } }).process
		?.env;
	return env?.BILLION_CONTEXT_PROXY ?? readConfigSync().origin;
}

// the manifest fetch and the patch both need the origin before any async config read has landed
import { readFileSync } from "node:fs";
import { CONFIG_PATH } from "./config.ts";

function readConfigSync(): { origin: string } {
	try {
		const parsed = JSON.parse(readFileSync(CONFIG_PATH, "utf8")) as { origin?: string };
		if (typeof parsed.origin === "string" && parsed.origin) return parsed as { origin: string };
	} catch {
		// defaults
	}
	return { origin: DEFAULT_ORIGIN };
}

/** The proxy's tool manifest, or undefined when the proxy is not reachable (self-disable). */
export async function fetchManifest(): Promise<Manifest | undefined> {
	try {
		const response = await fetch(`${proxyOrigin()}/__bili/plugin/manifest`, { signal: AbortSignal.timeout(5000) });
		if (!response.ok) return undefined;
		return (await response.json()) as Manifest;
	} catch {
		return undefined;
	}
}

/** Forward a tool execution verbatim. Returns the proxy's result text, or a failure receipt on transport failure. */
export async function forwardTool(
	conversationId: string,
	tool: string,
	args: Record<string, unknown>,
): Promise<{ result?: string; failed: boolean } | undefined> {
	try {
		const response = await fetch(`${proxyOrigin()}/__bili/plugin/tool`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ conversationId, tool, args }),
			signal: AbortSignal.timeout(120_000),
		});
		if (!response.ok) return { result: `bili proxy answered ${response.status} for ${tool}.`, failed: true };
		const json = (await response.json()) as { result?: string; outcome?: string };
		const failed = json.outcome === "failure" || json.outcome === "refused";
		return { result: json.result, failed };
	} catch (error) {
		return { result: `bili proxy unreachable: ${String(error)}`, failed: true };
	}
}
