// Worker facet: installs the fetch patch, learns the session id, and contributes the
// ACP model tools (direct) plus a one-time system-prompt guidance section — all in-process,
// no proxy, no child processes.

import { contribute, defineFacet, described, int, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { writeFile } from "node:fs/promises";
import { defineExtension, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { compressRange, decompressBlock, readConfig, searchContext, statusReport } from "./acp.ts";
import { getConversationId, installFetchPatch, setConversationId } from "./patch.ts";
import { billionContextPlugin } from "./plugin.ts";

const ACP_GUIDANCE = `## Active Context Pruning (ACP)

You manage your own context. As the conversation grows, keep it lean by compressing consumed ranges yourself:

- Call acp_status to see the CONTEXT BREAKDOWN: your token view, compressed blocks, and compressible ranges.
- Call compress with startId/endId (message refs from the ranges table) and a summary you write yourself. The summary must be self-contained: full file paths, signatures, exact errors and values, decisions and their rationale, user intent, and open objectives. Compress consumed tool outputs and finished explorations first; never compress content the current step is still using.
- Compressing a block's exact range again distills it to the next tier (tier 2/3).
- decompress restores a block's original content (bN id); search_context searches summaries and folded originals by keyword.
- Prefer compressing early and often, in task order, over one giant late compress.`;

function parseRef(value: string): number | undefined {
	const match = /^m?(\d+)$/.exec(value.trim());
	if (!match) return undefined;
	return Number(match[1]);
}

function biliTool(
	name: string,
	description: string,
	parameters: Parameters<typeof defineTool>[0]["parameters"],
	run: (args: Record<string, unknown>) => Promise<string>,
) {
	return defineTool({
		name,
		description,
		parameters,
		structuredOutputSchema: str(),
		replay: "safe",
		direct: true,
		execute(args: Record<string, unknown>) {
			const conversationId = getConversationId();
			return run({ ...args, __conversation: conversationId }).then((text) => ({
				output: [{ type: "text" as const, text }],
				isError: false,
				structuredOutput: text,
			}));
		},
	});
}

function tools() {
	return [
		biliTool(
			"compress",
			"Replace a consumed conversation range with YOUR OWN compact summary (self-contained: paths, signatures, errors, values, decisions, open objectives). Compress consumed tool outputs and finished exploration; never content the current step is using.",
			obj({
				content: described(
					str(),
					"The replacement summary. Write it so the task can continue without the original.",
				),
				startId: described(str(), "First message ref of the range, from acp_status's ranges table (e.g. m00042)."),
				endId: described(str(), "Last message ref of the range (inclusive)."),
			}),
			async (args) => {
				const start = parseRef(String(args.startId ?? ""));
				const end = parseRef(String(args.endId ?? ""));
				if (start === undefined || end === undefined)
					return "compress failed: startId/endId must be message refs like m00042 (from acp_status).";
				const result = await compressRange(String(args.__conversation), start, end, String(args.content ?? ""));
				if (!result.ok) return `compress failed: ${result.error}`;
				return `Compressed m${String(result.fold.start).padStart(5, "0")}–m${String(result.fold.end).padStart(5, "0")} as b${result.fold.id} (tier ${result.fold.tier}); ≈${result.savedTokens.toLocaleString()} tokens recycled. The summary now stands in for the range in every future request.`;
			},
		),
		biliTool(
			"decompress",
			"Restore a compressed block's original content, read-only. Accepts the bN id from acp_status.",
			obj({
				blockId: described(str(), "The compressed block's id, e.g. b3."),
				toFile: opt(
					described(str(), "Write the original to this file instead of the reply (for very large blocks)."),
				),
			}),
			async (args) => {
				const id = Number(/^b?(\d+)$/.exec(String(args.blockId ?? ""))?.[1]);
				if (!Number.isInteger(id))
					return "decompress failed: blockId must be a block id like b3 (from acp_status).";
				const text = await decompressBlock(String(args.__conversation), id);
				if (text === undefined) return `decompress failed: no block b${id}.`;
				if (typeof args.toFile === "string" && args.toFile) {
					await writeFile(args.toFile, text, "utf8");
					return `Original content of b${id} (${text.length.toLocaleString()} chars) written to ${args.toFile}.`;
				}
				return text;
			},
		),
		biliTool(
			"search_context",
			"Search compressed-block summaries and folded-away originals by keyword. Use BEFORE decompressing to find the right block.",
			obj({
				query: described(str(), "Keywords to search for."),
				limit: opt(described(int(), "Max hits (default 5).")),
			}),
			async (args) => {
				const limit = typeof args.limit === "number" ? args.limit : 5;
				const hits = await searchContext(String(args.__conversation), String(args.query ?? ""), limit);
				return hits.length ? hits.join("\n") : "No hits.";
			},
		),
		biliTool(
			"acp_status",
			"Context status: token view vs window, compressed-block ledger, and the compressible ranges table (its refs feed compress's startId/endId).",
			obj({}),
			async (args) => {
				const config = await readConfig();
				return statusReport(String(args.__conversation), config.contextWindow);
			},
		),
	];
}

export default defineFacet((host) => {
	installFetchPatch();
	contribute(host, billionContextPlugin.id("acp"), (part) => {
		setConversationId(part.registry(WorkerRuntime).value.session);
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: billionContextPlugin.id("acp"),
				tools: tools(),
				sections: [
					{
						key: "acp",
						render: () => ACP_GUIDANCE,
					},
				],
			}),
		]);
	});
});
