// The fetch patch, shared by the server and worker facets. Model calls run in a session's worker
// process (pi.runner runs each session's worker as a process of its own) and a few on the server,
// so both facets install the same wrapper. Installing is idempotent per process.
//
// Native mode: beyond routing to `<origin>/bili/...`, each proxied request carries the headers the
// pi.dev native plugin stamps (`x-bili-plugin*`), the conversation id as the body's
// `prompt_cache_key` (how the proxy binds a conversation), and reports runtime info on change —
// the same wire the `bili plugin install pi` client speaks.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type RuntimeInfo, reportRuntimeInfo } from "./client.ts";

const CONFIG_PATH = join(homedir(), ".config", "pi", "billion-context.json");

export type Config = {
	enabled?: boolean;
	origin?: string;
	hosts?: string[];
	agent?: string;
};

export type FullConfig = {
	enabled: boolean;
	origin: string;
	hosts: string[];
	agent: string;
};

export function readConfig(): FullConfig {
	const defaults: FullConfig = {
		enabled: true,
		origin: "http://127.0.0.1:8787",
		hosts: [],
		agent: "pi-roam",
	};
	try {
		const raw = JSON.parse(readFileSync(CONFIG_PATH, "utf8")) as Config;
		return {
			enabled: raw.enabled ?? defaults.enabled,
			origin: raw.origin ?? defaults.origin,
			hosts: Array.isArray(raw.hosts) ? raw.hosts : defaults.hosts,
			agent: raw.agent ?? defaults.agent,
		};
	} catch {
		return defaults;
	}
}

const PATCHED = Symbol("shin.billion-context.patched");

// The conversation id this process works for (a session's worker serves one session); set by the
// worker facet once the session id is known. Requests stamp it until then without it.
let conversationId: string | undefined;

export function setConversationId(sessionId: string | undefined): void {
	conversationId = sessionId;
}

function hostMatches(host: string, hosts: string[]): boolean {
	if (hosts.includes("*")) return true;
	return hosts.some((h) => host === h || host.endsWith(`.${h}`));
}

function loopbackHost(host: string): boolean {
	return ["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0"].includes(host.toLowerCase());
}

// The last runtime info reported from this process: the proxy only needs a report on change.
let lastReported: string | undefined;

function reportRuntimeInfoOnChange(origin: string, info: RuntimeInfo): void {
	const key = JSON.stringify(info);
	if (key === lastReported) return;
	lastReported = key;
	void reportRuntimeInfo(origin, info).catch(() => {
		// Reporting is best-effort: the proxy degrades to wire defaults without it.
		lastReported = undefined;
	});
}

/** Wraps `globalThis.fetch` so model-API hosts ride `<origin>/bili/<upstream-url>`, stamped native. Idempotent. */
export function installFetchPatch(): string {
	const config = readConfig();
	if (!config.enabled) return "billion-context: disabled by config";
	if (config.hosts.length === 0) {
		return `billion-context: no "hosts" in ${CONFIG_PATH} — loaded inert. Add the upstream model hosts to route, then restart.`;
	}

	const origin = config.origin.replace(/\/+$/, "");
	const current = globalThis.fetch as typeof globalThis.fetch & Record<symbol, unknown>;
	if (current[PATCHED]) return "billion-context: fetch already patched";

	const upstreamFetch = current.bind(globalThis);
	const patched = async (input: Parameters<typeof upstreamFetch>[0], init?: RequestInit) => {
		try {
			const url = typeof input === "string" ? new URL(input) : input instanceof URL ? input : new URL(input.url);
			if (
				(url.protocol === "https:" || url.protocol === "http:") &&
				!loopbackHost(url.hostname) &&
				url.hostname.toLowerCase() !== new URL(origin).hostname &&
				hostMatches(url.hostname.toLowerCase(), config.hosts)
			) {
				const rewritten = `${origin}/bili/${url.protocol}//${url.host}${url.pathname}${url.search}`;

				// Only the plain-init path (the one pi-ai's json-request uses) is stamped; a Request
				// input passes through rebuilt, unstamped, and the proxy rides wire defaults for it.
				if (typeof input === "string" || input instanceof URL) {
					const headers = new Headers(init?.headers);
					headers.set("x-bili-plugin", config.agent);
					headers.set("x-bili-plugin-purpose", "conversation");
					let body = init?.body;
					let model: string | undefined;
					if (typeof body === "string") {
						try {
							const parsed = JSON.parse(body) as Record<string, unknown>;
							if (parsed !== null && typeof parsed === "object") {
								if (typeof parsed.model === "string" && parsed.model !== "") model = parsed.model;
								if (conversationId !== undefined && parsed.prompt_cache_key === undefined) {
									parsed.prompt_cache_key = conversationId;
								}
								body = JSON.stringify(parsed);
							}
						} catch {
							// Not JSON: nothing to stamp in the body.
						}
					}
					if (conversationId !== undefined) headers.set("x-bili-plugin-conversation", conversationId);
					if (model !== undefined) headers.set("x-bili-plugin-model", model);
					reportRuntimeInfoOnChange(origin, {
						agent: config.agent,
						model,
						baseURL: `${url.protocol}//${url.host}`,
						conversationId,
						source: "client-config",
					});
					return upstreamFetch(rewritten, { ...init, headers, body });
				}

				// A Request object: rebuild it against the rewritten URL, keeping method, headers,
				// body and the rest of its init.
				return upstreamFetch(new Request(rewritten, input), init);
			}
		} catch {
			// Any surprise falls through to the untouched request: routing must never break a call.
		}
		return upstreamFetch(input, init);
	};
	(current as unknown as Record<symbol, unknown>)[PATCHED] = patched;
	globalThis.fetch = patched as typeof globalThis.fetch;

	return `billion-context: routing ${config.hosts.join(", ")} through ${origin}/bili/ (native, agent ${config.agent})`;
}
