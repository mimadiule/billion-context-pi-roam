# Changelog

## [0.2.0] — 2026-12-26

- Reliable proxy lifecycle. The server facet now keeps bili alive instead of trusting a single startup check:
  - **Stable-start check**: a freshly spawned proxy must answer a deep probe again 2s after its first healthy reply — a proxy that binds the port and immediately dies is not reported as ready.
  - **Heartbeat**: every 30s the facet re-probes the proxy and respawns it when it has died; startup failure no longer disables compression for the server's lifetime.
  - **Deep probe**: health must be backed by a working `/__bili/plugin/manifest` (exercises the session store and tool assembly), both probes must come from the same `instanceId`, and an instance whose parent-pid watchdog is armed but whose parent is already dead ("doomed") is never treated as usable — the plugin waits for it to exit and spawns its own.

## [0.1.0] — 2026-12-25

- First public release of the Pi Roam plugin for Billion-Context (ACP), cooperative plugin protocol v2: a thin pipe to the local bili proxy.
- Exposes the proxy's manifest tools (`compress`, `decompress`, `search_context`, `acp_status`) to Pi Roam agents and routes matching model-API hosts through the proxy.
- Self-starts or attaches to the bili proxy from the server facet (no PowerShell window; parent-pid watchdog), with `~/.config/pi/billion-context.json` configuration (`enabled`, `origin`, `hosts`, `contextWindow`).
- Embeds the proxy's Web UI inside Pi Roam: as an app page, a session side pane ("Billion Context" in the "+" menu), a "This Pi" settings row and a Cmd+K command.
