// fetch patch: routes configured model hosts through the in-process ACP ledger.
// No proxy, no child processes: the request history is folded in place, then sent
// to the model host exactly as the harness addressed it.
import { foldRequest, readConfig } from "./acp.ts";

const PATCHED = Symbol("shin.billion-context.patched");

let conversationId = "unknown";

export function setConversationId(id: string): void {
	conversationId = id;
}

export function getConversationId(): string {
	return conversationId;
}

function hostMatches(hosts: string[], url: URL): boolean {
	const host = url.hostname;
	const loopback = /^localhost$|^127\.|^::1|\[::1\]/.test(host);
	if (loopback) return false;
	return hosts.some((h) => h === host || host.endsWith(`.${h}`));
}

export function installFetchPatch(): boolean {
	const g = globalThis as typeof globalThis & Record<symbol, unknown>;
	if (g[PATCHED]) return false;
	const original = globalThis.fetch;
	if (!original) return false;
	g[PATCHED] = true;
	globalThis.fetch = async function patchedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
		try {
			const config = await readConfig();
			if (config.enabled && config.hosts.length > 0) {
				const url = input instanceof URL ? input : input instanceof Request ? new URL(input.url) : new URL(input);
				if (url.protocol === "https:" || url.protocol === "http:") {
					if (hostMatches(config.hosts, url)) {
						const method = (input instanceof Request ? input.method : (init?.method ?? "GET")).toUpperCase();
						if (method === "POST") {
							let rawBody: string | undefined;
							if (input instanceof Request) rawBody = await input.clone().text();
							else if (typeof init?.body === "string") rawBody = init.body;
							if (rawBody) {
								let body: unknown;
								try {
									body = JSON.parse(rawBody);
								} catch {
									body = undefined;
								}
								if (
									body &&
									typeof body === "object" &&
									Array.isArray((body as Record<string, unknown>).messages)
								) {
									const parsed = body as Record<string, unknown>;
									const folded = await foldRequest(conversationId, parsed.messages as unknown[]);
									parsed.messages = folded;
									const newBody = JSON.stringify(parsed);
									if (input instanceof Request)
										return original(new Request(url, { method, body: newBody, headers: input.headers }));
									return original(url, { ...init, body: newBody });
								}
							}
						}
					}
				}
			}
		} catch {
			// any patch error falls through to the original request
		}
		return original(input as RequestInfo, init);
	} as typeof globalThis.fetch;
	return true;
}
