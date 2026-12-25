// bili cooperative plugin protocol v2 client (docs/plugin-protocol.md):
// the plugin is a thin pipe — tool schemas and compression philosophy come from the
// running proxy via the manifest, executions forward verbatim, results return verbatim.
import { readConfigSync } from "./config.ts";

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

/** Poll for the manifest while the proxy may still be starting up (server facet spawns it). */
export async function waitForManifest(timeoutMs = 20_000, pollMs = 300): Promise<Manifest | undefined> {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const manifest = await fetchManifest();
		if (manifest?.toolNames?.length) return manifest;
		if (Date.now() >= deadline) return undefined;
		const { promise, resolve } = Promise.withResolvers<void>();
		setTimeout(resolve, pollMs);
		await promise;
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
