# billion-context-pi-roam

[中文](./README.md) | [English](./README.en.md)

> **⚠️ 测试版声明——请勿用于生产环境**
> 本项目（**v0.1.0**）仍处于开发中的测试版。[Pi Roam](https://pi.dev) 自身也处于快速迭代阶段。**请勿将两者用于工程化 / 生产环境**——预期会有破坏性变更与粗糙之处。

<p align="center">
<strong>衷心感谢以下项目——请给它们一个 ⭐：</strong>
<br />
<a href="https://github.com/ranxianglei/billion-context">billion-context</a> ·
<a href="https://github.com/ranxianglei/billion-context-pi">billion-context-pi</a> ·
<a href="https://github.com/ranxianglei/billion-context-dsh">billion-context-dsh</a> ·
<a href="https://github.com/ranxianglei/acp-kernel">acp-kernel</a>
</p>

<p align="center">
<strong>Billion-Context (ACP)</strong> for <a href="https://pi.dev">Pi Roam</a>
<br />
由模型决定<em>何时</em>压缩、<em>压缩什么</em>——而不是一个硬性上限。
</p>

---

<p align="center">
<a href="https://www.npmjs.com/package/billion-context-pi-roam"><img src="https://img.shields.io/npm/v/billion-context-pi-roam.svg?style=flat-square" alt="npm"></a>
<a href="https://github.com/mimadiule/billion-context-pi-roam/blob/main/LICENSE"><img src="https://img.shields.io/npm/l/billion-context-pi-roam.svg?style=flat-square" alt="license"></a>
<a href="https://github.com/mimadiule/billion-context-pi-roam"><img src="https://img.shields.io/badge/GitHub-mimadiule%2Fbillion--context--pi--roam-181717?style=flat-square&logo=github" alt="GitHub"></a>
</p>

---

## 为什么？

当对话变长，模型会耗尽上下文。多数工具直接硬截断——悄悄丢弃早期消息。**billion-context-pi-roam** 给模型一个 `compress` 工具：由 LLM 决定**何时**、**压缩什么**，写成高保真摘要，保留关键细节（文件路径、决策、错误信息）的同时回收上下文空间。

这是 [billion-context](https://github.com/ranxianglei/billion-context)（bili）的**协作插件协议 v2** 在 Pi Roam 上的实现——与 [billion-context-dsh](https://github.com/ranxianglei/billion-context-dsh)、[billion-context-pi](https://github.com/ranxianglei/billion-context-pi) 同一协议家族：

- **薄管道** —— 插件只做两件事：把模型请求经代理过账 + 原样注册/转发代理下发的工具。压缩内核、折叠、引用、nudge 全部在 bili 代理里，**单一事实来源，永不漂移**（bili 升级无需动插件）
- **模型驱动** —— 摘要由模型自己书写，没有第二次 LLM 摘要调用
- **持久且可恢复** —— 折叠块存进 bili 的会话库；`decompress` 可恢复原文，`search_context` 可在块内查找
- **即插即用** —— 工具 schema 直接来自代理 manifest；代理不在时插件自动停用（不压缩，但绝不弄坏会话）
- **零子进程** —— 插件本身不启动任何进程；bili 代理正常以无窗口守护方式运行（插件负责保活，见下）

## 工作原理

1. **fetch 补丁**（`patch.ts`）：在 Pi Roam 的 server 与每个会话 worker 里包一层 `globalThis.fetch`，给发往所配模型 host 的请求盖上身份头（`x-bili-plugin: pi-roam`、会话 id、上下文窗口、模型名），并把请求路由到本地 bili 代理的 `/bili/...` 直通地址。代理由此看到完整对话流，负责折叠历史与注入 nudge。
2. **工具直通**（`worker.ts` + `client.ts`）：启动时拉取代理 manifest，把 `toolNames` 列出的工具**原样注册**为 direct 模型工具（schema 逐字来自代理）；模型调用时转发 `POST /__bili/plugin/tool`，结果逐字返回。

## 前置条件

安装并启动 bili 代理：

```bash
npm install -g billion-context
bili start          # 默认 127.0.0.1:8787；Web UI: http://127.0.0.1:8787/__bili/sessions
```

## 安装

**方式一：Pi Roam 插件安装（推荐，macOS / Linux）。**

```bash
pi-roam plugin install npm:billion-context-pi-roam
```

或在 Pi Roam 的 Plugins 页面点 **Add plugin**，填入 `npm:billion-context-pi-roam`。

**方式二：从 git 源安装。**

```bash
pi-roam plugin install git:github.com/mimadiule/billion-context-pi-roam
```

**方式三：手动拷贝（Windows 等符号链接受限环境）。**

Pi Roam 的插件 staging 在 Windows 上会因符号链接权限失败（EPERM，ERNDL-1059），手工拷贝是当前可靠的安装路径。Pi Roam 的插件目录是 family root：`~/.config/pi/plugins/<文件夹名>`。

```bash
npm install -g billion-context-pi-roam
mkdir -p ~/.config/pi/plugins/pi-billion-context
cp -r "$(npm root -g)/billion-context-pi-roam/." ~/.config/pi/plugins/pi-billion-context/
rm -rf ~/.config/pi/plugins/pi-billion-context/node_modules
```

或：

```bash
git clone https://github.com/mimadiule/billion-context-pi-roam ~/.config/pi/plugins/pi-billion-context
```

装完重启 Pi Roam（或在设置里 apply 插件），新开会话即可用。

## 配置

插件读 `~/.config/pi/billion-context.json`：

```json
{
  "enabled": true,
  "origin": "http://127.0.0.1:8787",
  "hosts": ["llm.keboda.com"],
  "contextWindow": 200000
}
```

| 键 | 默认值 | 含义 |
|---|---|---|
| `enabled` | `true` | 总开关；`false` 时不装补丁、不注册工具 |
| `origin` | `http://127.0.0.1:8787` | 本地 bili 代理地址（设置环境变量 `BILLION_CONTEXT_PROXY` 可覆盖，MITM 模式同款）。**以 bili 实际监听端口为准**——若代理以 `bili start --port <n>` 等方式跑在其它端口（如 18787），`origin` 必须跟着改，否则插件拉不到 manifest、会静默自停用（不压缩，但会话不受影响）。 |
| `hosts` | `[]`（**必配**） | 需要过 bili 的模型 API host 列表（精确或子域匹配）；loopback 地址永不过账 |
| `contextWindow` | `200000` | 上报给代理的上下文窗口（nudge 压力计算用它，优先于代理内置表） |

**代理生命周期（v0.2.0 起）**：server facet 启动时对代理做**深度探测**（`health` + `manifest` 都要通，两次探测须同一 `instanceId`，父进程看门狗已"武装"但父进程已死的"将死"实例不算可用），spawn 后 2 秒复探确认稳定；之后**每 30 秒心跳**一次，发现代理失联即自动重启。因此 bili 挂掉最多 30 秒内自愈，不需要手动干预。

**验证**：新开会话让模型调用 `acp_status`——能看到 bili 的块账本即挂载成功；bili 会话列表（`/__bili/sessions`）应出现 `clientHint: pi-roam` 的会话。

## 模型工具

工具集合与 schema 由运行中的 bili 代理通过 manifest 下发（注册什么就有什么），典型为：

| 工具 | 作用 |
| --- | --- |
| `compress` | 用你书写的紧凑摘要替换一段会话范围；对某块再次压缩 = 分层蒸馏（tier 2/3） |
| `decompress` | 恢复已压缩块的原始内容（只读） |
| `search_context` | 按关键词搜索压缩块摘要与被折叠原文；命中回链所属块 |
| `acp_status` | CONTEXT BREAKDOWN：视图 token、压缩块账本、可压缩范围表 |

## 架构

```
├── plugin.json    # Pi Roam 插件清单（shin.billion-context）
├── plugin.ts      # 插件入口
├── server.ts      # server 进程 facet：安装 fetch 补丁
├── worker.ts      # worker 进程 facet：fetch 补丁 + 会话身份 + 按 manifest 注册工具（协议 §1/§3）
├── patch.ts       # globalThis.fetch 补丁：身份头 + /bili/ 直通路由（协议 §2）
├── client.ts      # 协议客户端：manifest 拉取 + 工具转发（协议 §1/§3）
└── config.ts      # ~/.config/pi/billion-context.json
```

## 上游项目与致谢

| 上游项目 | 作者 | 角色 |
|---|---|---|
| **[billion-context](https://github.com/ranxianglei/billion-context)** | [ranxianglei](https://github.com/ranxianglei) | 压缩内核与代理本体（bili）；协作插件协议的定义者 |
| **[billion-context-dsh](https://github.com/ranxianglei/billion-context-dsh)** | [ranxianglei](https://github.com/ranxianglei) | DeepSeek Harness 适配器；打包与文档形态参考 |
| **[billion-context-pi](https://github.com/ranxianglei/billion-context-pi)** | [ranxianglei](https://github.com/ranxianglei) | pi.dev 官方适配器 |
| **[Pi Roam](https://pi.dev)** | Earendil Inc | 本插件所扩展的宿主平台 |

本项目是 Pi Roam 的原创粘合层；上游版权与许可归其各自作者所有。

## License

MIT
