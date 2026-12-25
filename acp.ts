// In-process ACP kernel: per-conversation ledger of messages and compressed blocks.
// The fetch patch folds the request history through the ledger before it leaves the machine;
// the model tools (compress / decompress / search_context / acp_status) read and write it.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export type StoredMsg = {
	ref: number;
	hash: string;
	text: string;
	role: string;
	calls: string[];
	results: string[];
	raw: unknown;
};
export type Fold = { id: number; start: number; end: number; summary: string; tier: number };
type ConvState = { next: number; msgs: StoredMsg[]; folds: Fold[] };

export type Config = {
	enabled: boolean;
	hosts: string[];
	contextWindow: number;
};

const DEFAULT_CONTEXT_WINDOW = 200_000;
export const CONFIG_PATH = join(homedir(), ".config", "pi", "billion-context.json");
const STORE_DIR = join(homedir(), ".local", "share", "billion-context-pi-roam");

let cachedConfig: Config | undefined;
export async function readConfig(): Promise<Config> {
	if (cachedConfig) return cachedConfig;
	let config: Config = { enabled: true, hosts: [], contextWindow: DEFAULT_CONTEXT_WINDOW };
	try {
		const parsed = JSON.parse(await readFile(CONFIG_PATH, "utf8")) as Partial<Config>;
		config = {
			enabled: parsed.enabled !== false,
			hosts: Array.isArray(parsed.hosts) ? parsed.hosts.filter((h) => typeof h === "string") : [],
			contextWindow:
				typeof parsed.contextWindow === "number" && parsed.contextWindow > 1000
					? parsed.contextWindow
					: DEFAULT_CONTEXT_WINDOW,
		};
	} catch {
		// no config file: disabled until hosts are configured
		config.enabled = false;
	}
	cachedConfig = config;
	return config;
}

// --- token estimate: CJK chars ≈ 1 token, others ≈ 4 chars/token
export function estimateTokens(text: string): number {
	let cjk = 0;
	let other = 0;
	for (const ch of text) {
		if (/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/.test(ch)) cjk++;
		else other++;
	}
	return Math.ceil(cjk + other / 4);
}

// --- canonical text of a message (pi-ai Message shape)
function contentText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((b) => {
			const block = b as Record<string, unknown>;
			if (block.type === "text") return String(block.text ?? "");
			if (block.type === "thinking") return "";
			if (block.type === "toolCall")
				return `[toolCall ${String(block.name ?? "")} ${JSON.stringify(block.arguments ?? {})}]`;
			if (block.type === "image") return `[image ${String(block.mimeType ?? "").length}]`;
			return `[${String(block.type ?? "?")}]`;
		})
		.filter(Boolean)
		.join("\n");
}

type Canonical = { hash: string; text: string; role: string; calls: string[]; results: string[] };

function canonicalOf(message: unknown): Canonical {
	const m = message as Record<string, unknown>;
	const role = String(m.role ?? "?");
	const raw = JSON.stringify(m.content ?? "");
	const text = contentText(m.content);
	const calls: string[] = [];
	const results: string[] = [];
	if (Array.isArray(m.content)) {
		for (const b of m.content as Record<string, unknown>[]) {
			if (b.type === "toolCall" && typeof b.id === "string") calls.push(b.id);
			if (b.type === "toolResult" && typeof b.toolCallId === "string") results.push(b.toolCallId);
		}
	}
	if (role === "toolResult" && typeof m.toolCallId === "string") results.push(m.toolCallId);
	// hash over role + content skeleton (image data replaced by size)
	const skeleton = raw.replace(/"data":"[^"]*"/g, (s) => `"data":<${s.length}>`);
	let h = 5381;
	for (let i = 0; i < skeleton.length; i++) h = ((h * 33) ^ skeleton.charCodeAt(i)) >>> 0;
	return { hash: `${role}:${h.toString(36)}:${text.length}`, text, role, calls, results };
}

// --- persistence
const cache = new Map<string, ConvState>();

function convPath(conversationId: string): string {
	const safe = conversationId.replace(/[^a-zA-Z0-9_-]/g, "_");
	return join(STORE_DIR, `${safe}.json`);
}

async function loadState(conversationId: string): Promise<ConvState> {
	const hit = cache.get(conversationId);
	if (hit) return hit;
	let state: ConvState = { next: 1, msgs: [], folds: [] };
	try {
		const parsed = JSON.parse(await readFile(convPath(conversationId), "utf8")) as ConvState;
		if (parsed && typeof parsed.next === "number" && Array.isArray(parsed.msgs) && Array.isArray(parsed.folds))
			state = parsed;
	} catch {
		// first sight of this conversation
	}
	cache.set(conversationId, state);
	return state;
}

async function saveState(conversationId: string, state: ConvState): Promise<void> {
	cache.set(conversationId, state);
	try {
		await mkdir(STORE_DIR, { recursive: true });
		await writeFile(convPath(conversationId), JSON.stringify(state));
	} catch {
		// persistence is best-effort; the in-memory ledger keeps working
	}
}

// --- fold view: stored messages minus folded refs, spliced with summary markers
type ViewMsg = { raw: unknown; ref: number };

function foldView(state: ConvState, onlyIds?: number[]): { raw: unknown; ref: number }[] {
	const hidden = new Set<number>();
	for (const fold of state.folds) {
		if (onlyIds && !onlyIds.includes(fold.id)) continue;
		for (let r = fold.start; r <= fold.end; r++) hidden.add(r);
	}
	const out: ViewMsg[] = [];
	let spliced = false;
	for (const msg of state.msgs) {
		if (hidden.has(msg.ref)) {
			if (!spliced) {
				spliced = true;
				const covering = state.folds.filter(
					(f) => (!onlyIds || onlyIds.includes(f.id)) && f.start <= msg.ref && msg.ref <= f.end,
				);
				const f = covering[covering.length - 1];
				out.push({
					ref: -f.id,
					raw: {
						role: "user",
						content: `[ACP] Compressed conversation range m${pad(f.start)}–m${pad(f.end)}${f.tier > 1 ? ` (tier ${f.tier})` : ""}. The full content of this range was folded into the summary below; search_context and decompress can recover details.\n\n${f.summary}`,
						timestamp: 0,
					},
				});
			}
			continue;
		}
		out.push({ raw: msg.raw, ref: msg.ref });
	}
	return out;
}

function pad(ref: number): string {
	return String(ref).padStart(5, "0");
}

// --- request path: sync the ledger with the incoming messages, return the folded view
export async function foldRequest(conversationId: string, messages: unknown[]): Promise<unknown[]> {
	const state = await loadState(conversationId);
	const lead = messages.length > 0 && (messages[0] as Record<string, unknown>).role === "system" ? 1 : 0;
	const rest = messages.slice(lead);
	const canonical = rest.map(canonicalOf);
	// The harness re-sends the RAW history every request; folds live only in the outgoing
	// body. Match against the raw stored list (stable refs), then fold on top.
	let common = 0;
	while (
		common < canonical.length &&
		common < state.msgs.length &&
		canonical[common].hash === state.msgs[common].hash
	)
		common++;
	// append unseen messages (beyond the matched prefix; mid-history edits keep the stored originals)
	for (let i = common; i < canonical.length; i++) {
		if (i < state.msgs.length) continue;
		const c = canonical[i];
		state.msgs.push({
			ref: state.next++,
			hash: c.hash,
			text: c.text,
			role: c.role,
			calls: c.calls,
			results: c.results,
			raw: rest[i],
		});
	}
	// clamp folds to the stored range
	if (state.msgs.length) {
		const first = state.msgs[0].ref;
		const last = state.msgs[state.msgs.length - 1].ref;
		state.folds = state.folds.filter((f) => f.start >= first && f.end <= last);
	}
	const view = foldView(state).map((v) => v.raw);
	void saveState(conversationId, state);
	return [...messages.slice(0, lead), ...view];
}

// --- compress: fold [startRef, endRef] with the model's summary
export async function compressRange(
	conversationId: string,
	startRef: number,
	endRef: number,
	summary: string,
): Promise<{ ok: true; fold: Fold; savedTokens: number } | { ok: false; error: string }> {
	const state = await loadState(conversationId);
	if (!state.msgs.length) return { ok: false, error: "No messages recorded yet for this conversation." };
	const first = state.msgs[0].ref;
	const last = state.msgs[state.msgs.length - 1].ref;
	if (!Number.isInteger(startRef) || !Number.isInteger(endRef) || startRef > endRef)
		return { ok: false, error: `startId/endId must be message refs like m00012, with start ≤ end.` };
	if (startRef < first || endRef > last)
		return { ok: false, error: `Range m${startRef}–m${endRef} out of recorded bounds m${first}–m${last}.` };
	// do not split toolCall/toolResult pairs: expand end over results of calls inside, move start past results of calls outside
	const inRange = (r: number) => r >= startRef && r <= endRef;
	let changed = true;
	while (changed) {
		changed = false;
		for (const msg of state.msgs) {
			if (!inRange(msg.ref)) continue;
			for (const call of msg.calls) {
				for (const other of state.msgs) {
					if (other.results.includes(call) && !inRange(other.ref)) {
						if (other.ref > endRef) {
							endRef = other.ref;
							changed = true;
						} else if (other.ref < startRef) {
							startRef = other.ref;
							changed = true;
						}
					}
				}
			}
			for (const result of msg.results) {
				for (const other of state.msgs) {
					if (other.calls.includes(result) && !inRange(other.ref)) {
						if (other.ref > endRef) {
							endRef = other.ref;
							changed = true;
						} else if (other.ref < startRef) {
							startRef = other.ref;
							changed = true;
						}
					}
				}
			}
		}
	}
	// contained folds are superseded
	const contained = state.folds.filter((f) => f.start >= startRef && f.end <= endRef);
	const exact = contained.find((f) => f.start === startRef && f.end === endRef);
	const tier = exact ? exact.tier + 1 : contained.length > 0 ? Math.max(...contained.map((f) => f.tier)) : 1;
	const foldedTokens = state.msgs
		.filter((m) => m.ref >= startRef && m.ref <= endRef)
		.reduce((sum, m) => sum + estimateTokens(m.text), 0);
	const fold: Fold = { id: (state.folds.at(-1)?.id ?? 0) + 1, start: startRef, end: endRef, summary, tier };
	state.folds = state.folds.filter((f) => !contained.includes(f));
	state.folds.push(fold);
	void saveState(conversationId, state);
	return { ok: true, fold, savedTokens: foldedTokens - estimateTokens(summary) };
}

// --- decompress: the original content of a fold
export async function decompressBlock(conversationId: string, foldId: number): Promise<string | undefined> {
	const state = await loadState(conversationId);
	const fold = state.folds.find((f) => f.id === foldId);
	if (!fold) return undefined;
	return state.msgs
		.filter((m) => m.ref >= fold.start && m.ref <= fold.end)
		.map((m) => `m${String(m.ref).padStart(5, "0")} [${m.role}] ${m.text}`)
		.join("\n\n");
}

// --- search: fold summaries + folded originals, scored by term hits (latin words + CJK bigrams)
export async function searchContext(conversationId: string, query: string, limit = 5): Promise<string[]> {
	const state = await loadState(conversationId);
	const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
	const cjk = [...query].filter((c) => /[\u2E80-\u9FFF]/.test(c));
	const bigrams: string[] = [];
	for (let i = 0; i < cjk.length - 1; i++) bigrams.push(cjk[i] + cjk[i + 1]);
	const score = (text: string): number => {
		const lower = text.toLowerCase();
		let s = 0;
		for (const t of terms) if (t.length > 2 && lower.includes(t)) s += 2;
		for (const b of bigrams) if (text.includes(b)) s += 2;
		return s;
	};
	type Hit = { foldId: number; where: "summary" | "original"; ref?: number; score: number; snippet: string };
	const hits: Hit[] = [];
	for (const fold of state.folds) {
		const s = score(fold.summary);
		if (s > 0)
			hits.push({
				foldId: fold.id,
				where: "summary",
				score: s,
				snippet: snippet(fold.summary, query),
			});
		for (const m of state.msgs) {
			if (m.ref < fold.start || m.ref > fold.end) continue;
			const ms = score(m.text);
			if (ms > 0)
				hits.push({
					foldId: fold.id,
					where: "original",
					ref: m.ref,
					score: ms + 1,
					snippet: snippet(m.text, query),
				});
		}
	}
	hits.sort((a, b) => b.score - a.score);
	return hits
		.slice(0, limit)
		.map(
			(h) =>
				`b${h.foldId} ${h.where}${h.ref ? ` m${String(h.ref).padStart(5, "0")}` : ""} (score ${h.score}): ${h.snippet}`,
		);
}

function snippet(text: string, query: string): string {
	const idx = text.toLowerCase().indexOf(query.toLowerCase().split(/\s+/)[0] ?? "");
	const start = Math.max(0, (idx < 0 ? 0 : idx) - 60);
	return `${start > 0 ? "…" : ""}${text.slice(start, start + 220).replace(/\s+/g, " ")}${start + 220 < text.length ? "…" : ""}`;
}

// --- status: ranges the model can compress
export async function statusReport(conversationId: string, contextWindow: number): Promise<string> {
	const state = await loadState(conversationId);
	if (!state.msgs.length)
		return "No messages recorded yet — the ledger fills as model requests flow through the plugin.";
	const first = state.msgs[0].ref;
	const last = state.msgs[state.msgs.length - 1].ref;
	const view = foldView(state);
	const viewTokens = view.reduce((sum, v) => sum + estimateTokens(canonicalOf(v.raw).text), 0);
	const rawTokens = state.msgs.reduce((sum, m) => sum + estimateTokens(m.text), 0);
	const pct = Math.min(100, Math.round((viewTokens / contextWindow) * 100));
	const lines: string[] = [];
	lines.push(
		`CONTEXT BREAKDOWN — est. ${viewTokens.toLocaleString()} tokens in view (raw ${rawTokens.toLocaleString()}; ${(rawTokens - viewTokens).toLocaleString()} folded away) of ${contextWindow.toLocaleString()} window ≈ ${pct}%`,
	);
	if (state.folds.length) {
		lines.push("");
		lines.push("Compressed blocks:");
		for (const f of state.folds)
			lines.push(
				`  b${f.id}: m${String(f.start).padStart(5, "0")}–m${String(f.end).padStart(5, "0")} tier ${f.tier} — ${f.summary.slice(0, 100).replace(/\s+/g, " ")}…`,
			);
	}
	// uncompressed ranges
	lines.push("");
	lines.push("Compressible ranges (feed startId/endId to compress):");
	const hiddenRefs = new Set<number>();
	for (const f of state.folds) for (let r = f.start; r <= f.end; r++) hiddenRefs.add(r);
	let spanStart: number | undefined;
	let spanTokens = 0;
	const flush = (endRef: number) => {
		if (spanStart !== undefined)
			lines.push(
				`  m${String(spanStart).padStart(5, "0")}–m${String(endRef).padStart(5, "0")}  ≈${spanTokens.toLocaleString()} tokens`,
			);
		spanStart = undefined;
		spanTokens = 0;
	};
	for (const m of state.msgs) {
		if (hiddenRefs.has(m.ref)) {
			flush(m.ref - 1);
			continue;
		}
		if (spanStart === undefined) spanStart = m.ref;
		spanTokens += estimateTokens(m.text);
	}
	flush(last);
	if (state.folds.length === 0 && first === last) lines.push(`  m${String(first).padStart(5, "0")} (single message)`);
	lines.push("");
	lines.push(
		"Tier distillation: compressing a block's exact range again (same startId/endId, new summary) raises its tier.",
	);
	return lines.join("\n");
}
