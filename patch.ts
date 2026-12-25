// fetch patch, cooperative plugin mode: stamp the identity headers on every model request
// and route matched hosts through the proxy's /bili/ pass-through. Errors fall through to
// the original request — the patch can never break a model call.
import { readConfig } from "./config.ts";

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
	if (/^localhost$|^127\.|^::1|\[::1\]/.test(host)) return false;
	return hosts.some((h) => h === host || host.endsWith(`.${h}`));
}

function stampHeaders(headers: Headers, body: Record<string, unknown>, contextWindow: number): Headers {
	headers.set("x-bili-plugin", "pi-roam");
	headers.set("x-bili-plugin-conversation", conversationId);
	headers.set("x-bili-plugin-context-window", String(contextWindow));
	if (typeof body.model === "string") headers.set("x-bili-plugin-model", body.model);
	headers.set("x-bili-plugin-agent", "main");
	return headers;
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
				if ((url.protocol === "https:" || url.protocol === "http:") && hostMatches(config.hosts, url)) {
					const rawBody =
						input instanceof Request
							? await input.clone().text()
							: typeof init?.body === "string"
								? init.body
								: undefined;
					const body = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : undefined;
					if (body && Array.isArray(body.messages)) {
						const target = new URL(
							`${config.origin}/bili/${url.protocol}//${url.host}${url.pathname}${url.search}`,
						);
						if (input instanceof Request) {
							const headers = stampHeaders(new Headers(input.headers), body, config.contextWindow);
							return original(
								new Request(target, { method: input.method, body: JSON.stringify(body), headers }),
							);
						}
						const headers = stampHeaders(new Headers(init?.headers), body, config.contextWindow);
						return original(target, { ...init, body: JSON.stringify(body), headers });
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
