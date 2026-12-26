// The plugin on the server process: installs the fetch patch for model calls made here,
// ensures the bili proxy is running (spawning it detached with a parent-pid watchdog when absent),
// and tells the plugin's page where the proxy's Web UI lives.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { Http } from "@earendil-works/pi-roam/v1/server";
import { readConfigSync } from "./config.ts";
import { installFetchPatch } from "./patch.ts";
import { billionContextPlugin } from "./plugin.ts";
import { ensureProxy, startProxyHeartbeat } from "./proxy.ts";

const ORIGIN_ROUTE = billionContextPlugin.route("origin");

export default defineFacet((_host, self) => {
	console.log(installFetchPatch());
	const origin = new URL(process.env.BILLION_CONTEXT_PROXY?.trim() || readConfigSync().origin).origin;
	self.contribute(Http, {
		csp: { "frame-src": [origin] },
		routes: {
			[`GET ${ORIGIN_ROUTE}`]: {
				public: true,
				handler: async () => ({ kind: "json", value: { origin } }),
			},
		},
	});
	void ensureProxy().then((ready) => {
		if (ready) console.log(`[billion-context] proxy ready at ${ready}`);
		else console.warn(`[billion-context] proxy not available at startup; heartbeat will keep retrying`);
	});
	startProxyHeartbeat();
});
