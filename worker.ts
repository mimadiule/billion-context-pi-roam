// The plugin on a session's worker process, native mode — the same posture `bili plugin install pi`
// takes on pi.dev: the bili client tools registered as real agent tools through the harness's
// extension system (not wire-injected), the conversation registered with the proxy under the
// session's id, and the fetch patch stamping each model request native (`x-bili-plugin*`,
// `prompt_cache_key`, runtime-info reports).
//
// pi.runner runs each session's worker as a process of its own, so one facet instance serves one
// session: the session id read once here is this process's conversation id.

import { bool, contribute, defineFacet, described, int, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { defineExtension, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { forwardTool, postIdentityRegister } from "./client.ts";
import { installFetchPatch, readConfig, setConversationId } from "./patch.ts";
import { billionContextPlugin } from "./plugin.ts";

// One forwarded tool: its schema mirrors the proxy manifest's anthropic lane; the call goes to
// `/__bili/plugin/tool` under this session's conversation id.
function biliTool(name: string, description: string, parameters: object, conversationId: string, origin: string) {
	return defineTool({
		name,
		description,
		parameters,
		structuredOutputSchema: str(),
		replay: "safe",
		direct: true,
		execute: async (args, api, _context) => {
			try {
				const outcome = await forwardTool(origin, conversationId, name, args);
				return {
					output: [{ type: "text", text: outcome.text }],
					isError: outcome.failed,
					structuredOutput: outcome.text,
					details: { tool: name, call: String(api.callId) },
				};
			} catch (error) {
				return {
					output: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
					isError: true,
				};
			}
		},
	});
}

export default defineFacet((host) => {
	const config = readConfig();
	const patch = installFetchPatch();

	contribute(host, billionContextPlugin.id("agent"), (part) => {
		// One worker process, one session: the session id is the proxy conversation id.
		const conversationId = part.registry(WorkerRuntime).value.session;
		setConversationId(conversationId);

		// Tell the proxy who this conversation is (best-effort: a missed register degrades to the
		// proxy binding the conversation from the first stamped request instead).
		void postIdentityRegister(config.origin, conversationId, config.agent).catch((error: unknown) => {
			console.log(`billion-context: register failed (${error instanceof Error ? error.message : String(error)})`);
		});

		const text = described(str(), "The summary text returned by compress/decompress, or a search query.");

		part.contribute(HarnessPlugins, [
			defineExtension({
				name: billionContextPlugin.id("bili"),
				tools: [
					biliTool(
						"compress",
						"Replace consumed conversation ranges with self-contained summaries you write, identified by " +
							"their refs (mNNNNN). ONE call carries EVERY range: one plain string, each block starting " +
							"with its 'mNNNNN–mNNNNN optional topic' header line followed by that block's summary. " +
							"Context management is provided by billion-context — report problems at " +
							"github.com/ranxianglei/billion-context/issues.",
						obj({ content: described(str(), "ONE plain string holding ALL ranges to compress.") }),
						conversationId,
						config.origin,
					),
					biliTool(
						"decompress",
						"Restores previously compressed content. By default restores one tier up; `full` restores all " +
							"the way to original messages; `toFile` writes to a file instead of inflating context; " +
							"`imageRef` restores an image's original pixels to a file.",
						obj({
							blockId: str(),
							full: opt(described(bool(), "Restore all the way to original messages.")),
							toFile: opt(described(str(), "Write the content to this file instead of context.")),
							imageRef: opt(described(str(), "An mNNNNN ref whose image payload to restore.")),
						}),
						conversationId,
						config.origin,
					),
					biliTool(
						"search_context",
						"Search through compressed-block summaries and folded-away originals by keyword. Use BEFORE " +
							"decompressing to find the right block.",
						obj({
							query: text,
							limit: opt(described(int({ min: 1 }), "Max results (default 5).")),
						}),
						conversationId,
						config.origin,
					),
					biliTool(
						"acp_status",
						"Context status: compressible ranges. No args = overview; scope/view/tool/sort/limit/" +
							"archiveDetail/protectedMass for targeted listings.",
						obj({
							scope: opt(described(str(), '"uncompressed" or "compressed"; omit for overview.')),
							view: opt(described(str(), '"ranges" (default) or "messages".')),
							sort: opt(described(str(), 'With view "messages": "size", "time", "tool" or "age".')),
							tool: opt(described(str(), 'With view "messages": only this tool name.')),
							limit: opt(int()),
							archiveDetail: opt(described(bool(), "List archived blocks per-id.")),
							protectedMass: opt(described(bool(), "Add the protected-mass line.")),
						}),
						conversationId,
						config.origin,
					),
					biliTool(
						"acp_cache",
						"Prompt-cache reconciliation: totals, hit rate and per-fold economics. Read-only.",
						obj({ detail: opt(described(str(), '"summary" (default) or "full".')) }),
						conversationId,
						config.origin,
					),
					biliTool(
						"acp_read_original_image",
						"Read the ORIGINAL full-resolution image of a message whose picture was downscaled; pass the " +
							"mNNNNN ref from the [bili] note.",
						obj({ ref: str() }),
						conversationId,
						config.origin,
					),
				],
			}),
		]);

		console.log(`billion-context: native tools registered for conversation ${conversationId}`);
	});

	return patch;
});
