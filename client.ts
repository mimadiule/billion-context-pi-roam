// The bili native-client wire: the same endpoints the pi.dev plugin (`bili plugin install pi`)
// speaks, so the proxy sees a native client — manifest, tool calls, identity and runtime info —
// not bare proxied traffic. Calls to the proxy origin are loopback, so the fetch patch leaves
// them untouched.

type Json = Record<string, unknown>;

export type ManifestTool = {
	readonly name: string;
	readonly description: string;
	readonly input_schema: object;
};

/** One JSON fetch with a timeout and an optional external abort, parsed leniently. */
async function fetchJson(
	url: string,
	init: RequestInit | undefined,
	timeoutMs: number,
	signal?: AbortSignal,
): Promise<{ ok: boolean; status: number; json: Json | undefined }> {
	const timeout = AbortSignal.timeout(timeoutMs);
	const composed = signal ? AbortSignal.any([timeout, signal]) : timeout;
	const response = await fetch(url, { ...init, signal: composed });
	const json = (await response.json().catch(() => undefined)) as Json | undefined;
	return { ok: response.ok, status: response.status, json };
}

/** The proxy's tool manifest, anthropic lane: name, description, JSON-schema parameters. */
export async function fetchManifest(origin: string): Promise<readonly ManifestTool[]> {
	const { ok, status, json } = await fetchJson(`${origin}/__bili/plugin/manifest`, undefined, 10_000);
	if (!ok || !json?.ok) throw new Error(`bili manifest fetch failed (${status})`);
	const tools = (json.tools as Json | undefined)?.anthropic;
	if (!Array.isArray(tools)) throw new Error("bili manifest has no anthropic tools");
	return tools as readonly ManifestTool[];
}

export type ToolOutcome = {
	readonly text: string;
	readonly failed: boolean;
};

/** Runs one proxy-side tool (compress, decompress, ...) for this conversation. */
export async function forwardTool(
	origin: string,
	conversationId: string,
	tool: string,
	args: unknown,
	signal?: AbortSignal,
): Promise<ToolOutcome> {
	const body = {
		conversationId,
		tool,
		args: (args ?? {}) as Json,
		nativeCaller: conversationId !== "unknown",
	};
	const { ok, status, json } = await fetchJson(
		`${origin}/__bili/plugin/tool`,
		{ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
		120_000,
		signal,
	);
	if (!ok || !json?.ok) {
		throw new Error(`bili proxy tool ${tool} failed (${status}): ${String(json?.error ?? "unknown error")}`);
	}
	const text = typeof json.result === "string" ? json.result : JSON.stringify(json.result ?? "");
	const outcome = typeof json.outcome === "string" ? json.outcome : undefined;
	return { text, failed: outcome === "failure" || outcome === "refused" };
}

/** Tells the proxy this conversation exists and which agent owns it (pi-roam). */
export async function postIdentityRegister(origin: string, conversationId: string, agent: string): Promise<void> {
	const { ok, status } = await fetchJson(
		`${origin}/__bili/plugin/register`,
		{
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ conversationId, agent, identity: true }),
		},
		10_000,
	);
	if (!ok) throw new Error(`bili register failed (${status})`);
}

export type RuntimeInfo = {
	agent: string;
	model?: string;
	contextWindow?: number;
	maxOutput?: number;
	baseURL?: string;
	conversationId?: string;
	source: string;
};

/** Reports model/runtime facts the proxy needs for window and attribution decisions. */
export async function reportRuntimeInfo(origin: string, info: RuntimeInfo): Promise<void> {
	await fetchJson(
		`${origin}/__bili/plugin/runtime-info`,
		{ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(info) },
		10_000,
	);
}
