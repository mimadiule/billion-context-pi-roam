// Plugin configuration: ~/.config/pi/billion-context.json
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export type Config = {
	enabled: boolean;
	origin: string;
	hosts: string[];
	contextWindow: number;
};

export const DEFAULT_ORIGIN = "http://127.0.0.1:8787";
const DEFAULT_CONTEXT_WINDOW = 200_000;
export const CONFIG_PATH = join(homedir(), ".config", "pi", "billion-context.json");
const DEFAULTS: Config = {
	enabled: true,
	origin: "http://127.0.0.1:8787",
	hosts: [],
	contextWindow: DEFAULT_CONTEXT_WINDOW,
};

let cached: Config | undefined;

function parseConfig(text: string): Config {
	const parsed = JSON.parse(text) as Partial<Config>;
	return {
		enabled: parsed.enabled !== false,
		origin: typeof parsed.origin === "string" && parsed.origin ? parsed.origin : DEFAULTS.origin,
		hosts: Array.isArray(parsed.hosts) ? parsed.hosts.filter((h) => typeof h === "string") : [],
		contextWindow:
			typeof parsed.contextWindow === "number" && parsed.contextWindow > 1000
				? parsed.contextWindow
				: DEFAULT_CONTEXT_WINDOW,
	};
}

export async function readConfig(): Promise<Config> {
	if (cached) return cached;
	try {
		cached = parseConfig(await readFile(CONFIG_PATH, "utf8"));
	} catch {
		cached = { ...DEFAULTS };
	}
	return cached;
}

/** Same as `readConfig`, for callers that cannot await (facet setup). */
export function readConfigSync(): Config {
	if (cached) return cached;
	try {
		cached = parseConfig(readFileSync(CONFIG_PATH, "utf8"));
	} catch {
		cached = { ...DEFAULTS };
	}
	return cached;
}
