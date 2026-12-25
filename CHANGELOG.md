# Changelog

## [0.1.0] — 2026-12-25

- First public release of the Pi Roam plugin for Billion-Context (ACP), cooperative plugin protocol v2: a thin pipe to the local bili proxy.
- Exposes the proxy's manifest tools (`compress`, `decompress`, `search_context`, `acp_status`) to Pi Roam agents and routes matching model-API hosts through the proxy.
- Self-starts or attaches to the bili proxy from the server facet (no PowerShell window; parent-pid watchdog), with `~/.config/pi/billion-context.json` configuration (`enabled`, `origin`, `hosts`, `contextWindow`).
- Embeds the proxy's Web UI inside Pi Roam: as an app page, a session side pane ("Billion Context" in the "+" menu), a "This Pi" settings row and a Cmd+K command.
