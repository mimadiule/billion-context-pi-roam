# billion-context-pi-roam

[中文](./README.md) | [English](./README.en.md)

> **⚠️ Beta notice — do not use in production**
> This project (**v0.1.0**) is a work-in-progress beta, and [Pi Roam](https://pi.dev) itself iterates fast. Expect breaking changes and rough edges.

Billion-Context (ACP) for Pi Roam — model-driven context compression via the [billion-context](https://github.com/ranxianglei/billion-context) cooperative plugin protocol v2, the same protocol family as [billion-context-dsh](https://github.com/ranxianglei/billion-context-dsh) and [billion-context-pi](https://github.com/ranxianglei/billion-context-pi). Instead of a hard cutoff, the model gets a `compress` tool and decides **when** and **what** to compress, writing high-fidelity summaries that recycle context space while keeping the load-bearing details.

The plugin is a thin pipe: it routes model requests through the local bili proxy with identity headers, and registers verbatim the tools the proxy's manifest serves (schemas come from the proxy — single source of truth, no drift). Compression, folding, refs and nudges all live in the proxy; if it is unreachable the plugin self-disables (uncompressed, but never broken). The plugin itself spawns no processes.

## Prerequisites

```bash
npm install -g billion-context
bili start          # default 127.0.0.1:8787; Web UI at /__bili/sessions
```

## Install

**Option 1: Pi Roam plugin install (recommended, macOS / Linux).**

```bash
pi-roam plugin install npm:billion-context-pi-roam
```

Or click **Add plugin** on Pi Roam's Plugins page and enter `npm:billion-context-pi-roam`.

**Option 2: install from a git source.**

```bash
pi-roam plugin install git:github.com/mimadiule/billion-context-pi-roam
```

**Option 3: manual copy (Windows and other symlink-restricted environments).**

Pi Roam's plugin staging fails on Windows with EPERM (symlink, ERNDL-1059); a manual copy is the reliable path. Pi Roam loads plugins from the family root `~/.config/pi/plugins/<folder>`:

```bash
npm install -g billion-context-pi-roam
mkdir -p ~/.config/pi/plugins/pi-billion-context
cp -r "$(npm root -g)/billion-context-pi-roam/." ~/.config/pi/plugins/pi-billion-context/
rm -rf ~/.config/pi/plugins/pi-billion-context/node_modules
```

Or:

```bash
git clone https://github.com/mimadiule/billion-context-pi-roam ~/.config/pi/plugins/pi-billion-context
```

Restart Pi Roam (or apply the plugin in settings) after installing.

## Configuration

The plugin reads `~/.config/pi/billion-context.json`:

```json
{
  "enabled": true,
  "origin": "http://127.0.0.1:8787",
  "hosts": ["llm.keboda.com"],
  "contextWindow": 200000
}
```

| Key | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Master switch; `false` installs no patch and registers no tools |
| `origin` | `http://127.0.0.1:8787` | Local bili proxy address (env `BILLION_CONTEXT_PROXY` overrides — same as MITM mode) |
| `hosts` | `[]` (**required**) | Model-API hosts routed through bili (exact or subdomain match); loopback never passes |
| `contextWindow` | `200000` | Context window reported to the proxy (authoritative for its nudge pressure math) |

**Verify**: in a new session ask the model to call `acp_status` — bili's block ledger means it is mounted; the session list should show `clientHint: pi-roam`.

## Tools

The tool set and schemas are served by the running proxy's manifest; typically:

| Tool | Purpose |
|---|---|
| `compress` | Replace a consumed conversation range with your own compact summary; re-compressing a block distills it (tier 2/3) |
| `decompress` | Restore a block's original content (read-only) |
| `search_context` | Search block summaries and folded originals by keyword |
| `acp_status` | Context breakdown: token view, block ledger, compressible ranges |

## Architecture

```
├── plugin.json    # Pi Roam plugin manifest (shin.billion-context)
├── plugin.ts      # plugin entry
├── server.ts      # server facet: installs the fetch patch
├── worker.ts      # worker facet: fetch patch + session identity + manifest-driven tools (protocol §1/§3)
├── patch.ts       # globalThis.fetch patch: identity headers + /bili/ pass-through routing (protocol §2)
├── client.ts      # protocol client: manifest fetch + tool forwarding (protocol §1/§3)
└── config.ts      # ~/.config/pi/billion-context.json
```

## Acknowledgments

| Upstream | Author | Role |
|---|---|---|
| **[billion-context](https://github.com/ranxianglei/billion-context)** | [ranxianglei](https://github.com/ranxianglei) | The compression kernel and proxy (bili); definer of the cooperative plugin protocol |
| **[billion-context-dsh](https://github.com/ranxianglei/billion-context-dsh)** | [ranxianglei](https://github.com/ranxianglei) | DeepSeek Harness adapter; model for this repo's packaging and docs |
| **[billion-context-pi](https://github.com/ranxianglei/billion-context-pi)** | [ranxianglei](https://github.com/ranxianglei) | Official pi.dev adapter |
| **[Pi Roam](https://pi.dev)** | Earendil Inc | The host platform this plugin extends |

## License

MIT
