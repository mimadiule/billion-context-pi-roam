# billion-context-pi-roam

[中文](./README.md) | [English](./README.en.md)

> **⚠️ Beta notice — do not use in production**
> This project (**v0.1.0**) is a work-in-progress beta, and [Pi Roam](https://pi.dev) itself iterates fast. Expect breaking changes and rough edges.

Billion-Context (ACP) for Pi Roam — model-driven context compression as a **fully in-process** native plugin. Instead of a hard cutoff, the model gets a `compress` tool and decides **when** and **what** to compress, writing high-fidelity summaries that recycle context space while keeping the load-bearing details (file paths, decisions, error messages).

Same architecture as [billion-context-dsh](https://github.com/ranxianglei/billion-context-dsh) on DeepSeek Harness: **no proxy, no child processes, no terminal windows** — the compression ledger lives inside the plugin and folds the request history in place at the fetch layer.

## How it works

1. **fetch patch** — wraps `globalThis.fetch` in the Pi Roam server and every session worker. Each request to a configured model host is reconciled against the in-process ledger (content-hash alignment, stable `mNNNNN` refs), then folded: compressed ranges are replaced by an `[ACP] Compressed mX–mY` summary message. Fold boundaries auto-expand so toolCall/toolResult pairs never split.
2. **model tools** — four direct tools (`direct: true`, in the model's function list): `compress` writes a fold (re-compressing the same range distills it, tier 2/3), `decompress` restores originals read-only, `search_context` searches summaries and folded originals, `acp_status` reports the context breakdown and compressible ranges.
3. **system-prompt section** — one-time ACP guidance.

The ledger persists per conversation under `~/.local/share/billion-context-pi-roam/` and survives restarts.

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
  "hosts": ["llm.keboda.com"],
  "contextWindow": 200000
}
```

| Key | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Master switch; `false` installs no patch and registers no tools |
| `hosts` | `[]` (**required**) | Model-API hosts whose requests pass through the ledger (exact or subdomain match); loopback never does |
| `contextWindow` | `200000` | Context window used for the pressure math in `acp_status` |

**Verify**: in a new session ask the model to call `acp_status` — a CONTEXT BREAKDOWN means it is mounted.

## Architecture

```
├── plugin.json    # Pi Roam plugin manifest (shin.billion-context)
├── plugin.ts      # plugin entry
├── server.ts      # server facet: installs the fetch patch
├── worker.ts      # worker facet: fetch patch + four direct tools + ACP system-prompt section
├── patch.ts       # globalThis.fetch patch (host matching, message folding, idempotent)
└── acp.ts         # in-process ACP kernel: ledger, ref reconciliation, folding, distillation, search, status, persistence
```

## Acknowledgments

| Upstream | Author | Role |
|---|---|---|
| **[billion-context](https://github.com/ranxianglei/billion-context)** | [ranxianglei](https://github.com/ranxianglei) | Origin of the ACP philosophy and tool semantics |
| **[billion-context-pi](https://github.com/ranxianglei/billion-context-pi)** | [ranxianglei](https://github.com/ranxianglei) | Official pi.dev adapter |
| **[billion-context-dsh](https://github.com/ranxianglei/billion-context-dsh)** | [ranxianglei](https://github.com/ranxianglei) | DeepSeek Harness adapter; model for the in-process, zero-proxy route and this repo's packaging |
| **[Pi Roam](https://pi.dev)** | Earendil Inc | The host platform this plugin extends |

## License

MIT
