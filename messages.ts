// The plugin's page texts people read: its app title, command, loading/unavailable states and the open-in-browser link.

import { billionContextPlugin } from "./plugin.ts";

export const messages = billionContextPlugin.messages({
	en: {
		appTitle: "Billion Context",
		paneTitle: "Billion Context",
		commandTitle: "Billion Context",
		commandSearchTerm: "bili",
		settingValue: "Web UI",
		loading: "Connecting to the bili proxy…",
		unavailable: "The bili proxy is not reachable. Start pi-roam or the proxy, then reload.",
		openInBrowser: "Open in browser",
	},
});
