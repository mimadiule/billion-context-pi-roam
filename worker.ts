// Worker facet, cooperative plugin protocol v2: install the fetch patch, learn the session id,
// then register exactly the tools the proxy's manifest serves (schemas verbatim from the proxy)
// and forward every execution to /__bili/plugin/tool. If the proxy is unreachable the tools
// self-disable — the agent keeps working uncompressed, never broken.

import { contribute, defineFacet, str } from "@earendil-works/pi-roam/v1";
import { defineExtension, type Extension, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { forwardTool, type ManifestTool, waitForManifest } from "./client.ts";
import { getConversationId, installFetchPatch, setConversationId } from "./patch.ts";
import { billionContextPlugin } from "./plugin.ts";

// biome-ignore lint/suspicious/noExplicitAny: the manifest's JSON schema is passed through verbatim
type AnySchema = any;

function pipeTool(spec: ManifestTool) {
	return defineTool({
		name: spec.name,
		description: spec.description ?? "",
		parameters: (spec.input_schema ?? { type: "object", properties: {} }) as AnySchema,
		structuredOutputSchema: str(),
		replay: "safe",
		direct: true,
		execute(args: Record<string, unknown>) {
			const conversationId = getConversationId();
			return forwardTool(conversationId, spec.name, args).then((answer) => {
				const text = answer?.result ?? JSON.stringify(args);
				return {
					output: [{ type: "text" as const, text }],
					isError: answer?.failed ?? true,
					structuredOutput: text,
				};
			});
		},
	});
}

// The facet's setup is synchronous: `contribute` is valid only while it runs. The manifest is
// fetched once the part is live, and the extension list is a writable so it lands when it arrives.
export default defineFacet((host) => {
	installFetchPatch();
	contribute(host, billionContextPlugin.id("agent"), (part) => {
		setConversationId(part.registry(WorkerRuntime).value.session);
		const extensions = part.writable<readonly Extension[]>([]);
		part.contribute(HarnessPlugins, extensions);
		part.onLive(async () => {
			const manifest = await waitForManifest();
			if (!manifest?.toolNames?.length || !manifest.tools?.anthropic?.length) return; // self-disable: no proxy, no tools
			const byName = new Map(
				manifest.tools.anthropic.filter((t) => manifest.toolNames?.includes(t.name)).map((t) => [t.name, t]),
			);
			const tools = manifest.toolNames.flatMap((name) => {
				const spec = byName.get(name);
				return spec ? [pipeTool(spec)] : [];
			});
			extensions.set([defineExtension({ name: billionContextPlugin.id("agent"), tools })]);
		});
	});
});
