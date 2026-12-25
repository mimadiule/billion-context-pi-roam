# billion-context-pi-roam

[中文](./README.md) | [English](./README.en.md)

> **⚠️ Beta notice — do not use in production**
> This project (**v0.1.0**) is a work-in-progress beta, and [Pi Roam](https://pi.dev) itself iterates fast. Expect breaking changes and rough edges.

Billion-Context (ACP) for Pi Roam — model-driven context compression as a native Pi Roam plugin. Instead of a hard cutoff, the model gets a `compress` tool and decides **when** and **what** to compress, writing high-fidelity summaries that recycle context space while keeping the load-bearing details (file paths, decisions, error messages).

This is the glue layer between [Pi Roam](https://pi.dev) and [billion-context](https://github.com/ranxianglei/billion-context) (bili):

1. **fetch patch** — wraps `globalThis.fetch` in the Pi Roam server and every session worker, rewriting requests to configured model hosts through the local bili proxy (`http://127.0.0.1:8787` by default) with a `x-bili-plugin: pi-roam` identity header.
2. **direct tools** — registers six model tools (`compress` / `decompress` / `search_context` / `acp_status` / `acp_cache` / `acp_read_original_image`) with `direct: true`, so they appear in the model's function list and can also be called from code mode.

## Prerequisites

```bash
npm install -g billion-context
bili start          # default 127.0.0.1:8787; Web UI at /__bili/sessions
```

## Install

Pi Roam loads plugins from the family root `~/.config/pi/plugins/<folder>`:

```bash
npm install -g billion-context-pi-roam
mkdir -p ~/.config/pi/plugins/pi-billion-context
cp -r "$(npm root -g)/billion-context-pi-roam/." ~/.config/pi/plugins/pi-billion-context/
rm -rf ~/.config/pi/plugins/pi-billion-context/node_modules
```

or from git:

```bash
git clone https://github.com/mimadiule/billion-context-pi-roam ~/.config/pi/plugins/pi-billion-context
```

Note: on Windows, Pi Roam's plugin staging can fail with EPERM (symlink); a manual copy is the reliable path. Restart Pi Roam (or apply the plugin in settings) after installing.

## Configuration

The plugin reads `~/.config/pi/billion-context.json`:

```json
{
  "enabled": true,
  "origin": "http://127.0.0.1:8787",
  "hosts": ["llm.keboda.com"],
  "agent": "pi-roam"
}
```

| Key | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Master switch; `false` installs no patch and registers no tools |
| `origin` | `http://127.0.0.1:8787` | Local bili proxy address |
| `hosts` | `[]` | Model-API hosts routed through bili (exact match); loopback never passes through |
| `agent` | `pi-roam` | clientHint reported to bili (`x-bili-plugin` header) |

**Verify**: in a new session ask the model to call `acp_status` — a block ledger means it is mounted; bili's session list should show a session with `clientHint: pi-roam`.

## Architecture

```
├── plugin.json    # Pi Roam plugin manifest (shin.billion-context)
├── plugin.ts      # plugin entry
├── server.ts      # server facet: installs the fetch patch
├── worker.ts      # worker facet: fetch patch + session identity + six direct tools
├── patch.ts       # globalThis.fetch patch (host matching, URL rewrite, headers, idempotent)
└── client.ts      # bili wire-protocol client (manifest / tool forwarding / register / runtime-info)
```

## Acknowledgments

| Upstream | Author | Role |
|---|---|---|
| **[billion-context](https://github.com/ranxianglei/billion-context)** | [ranxianglei](https://github.com/ranxianglei) | The compression kernel and proxy (bili) this plugin bridges to |
| **[billion-context-pi](https://github.com/ranxianglei/billion-context-pi)** | [ranxianglei](https://github.com/ranxianglei) | Official pi.dev adapter; reference for the wire protocol and tool semantics |
| **[billion-context-dsh](https://github.com/ranxianglei/billion-context-dsh)** | [ranxianglei](https://github.com/ranxianglei) | DeepSeek Harness adapter; model for this repo's packaging and docs |

## License

MIT
