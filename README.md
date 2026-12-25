# billion-context-pi-roam

[中文](./README.md) | [English](./README.en.md)

> **⚠️ 测试版声明——请勿用于生产环境**
> 本项目（**v0.1.0**）仍处于开发中的测试版。[Pi Roam](https://pi.dev) 自身也处于快速迭代阶段。**请勿将两者用于工程化 / 生产环境**——预期会有破坏性变更与粗糙之处。

<p align="center">
<strong>衷心感谢以下项目——请给它们一个 ⭐：</strong>
<br />
<a href="https://github.com/ranxianglei/billion-context">billion-context</a> ·
<a href="https://github.com/ranxianglei/billion-context-pi">billion-context-pi</a> ·
<a href="https://github.com/ranxianglei/acp-kernel">acp-kernel</a> ·
<a href="https://github.com/ranxianglei/billion-context-dsh">billion-context-dsh</a>
</p>

<p align="center">
<strong>Billion-Context</strong> for <a href="https://pi.dev">Pi Roam</a>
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

这是 [billion-context](https://github.com/ranxianglei/billion-context)（bili，模型驱动的上下文管理代理）在 **Pi Roam** 上的原生插件适配。与 Pi Roam 内置的自动压缩不同，它：

- **模型驱动** —— 摘要由模型自己书写，没有第二次 LLM 摘要调用
- **只建议、不强令** —— bili 的压力策略只 *nudge*（提醒），是否压缩、何时压缩由模型决定
- **持久且可恢复** —— 压缩范围存进 bili 的会话库；`decompress` 可恢复原文，`search_context` 可在块内查找
- **原生直通** —— 六个工具以 direct 模型工具注册（不再藏在 code mode 后面），模型裸调即命中

## 工作原理

插件做两件事：

1. **fetch 补丁**（`patch.ts`）：在 Pi Roam 的 server 与每个会话 worker 里包一层 `globalThis.fetch`，把发往所配模型 host（如 `llm.keboda.com`）的请求重写为本地 bili 代理（默认 `http://127.0.0.1:8787`）的 `/bili/...` 直通地址，并附加 `x-bili-plugin: pi-roam` 身份头。模型流量由此进入 bili 的会话账本。
2. **工具直通**（`worker.ts` + `client.ts`）：通过 Pi Roam 的 extension 工具机制注册六个模型工具，调用时经 bili 的 `/__bili/plugin/tool` 端点转发到对应会话的压缩账本上执行。

压缩内核、摘要规则、nudge 决策全部在 bili 里实现，本插件只是 Pi Roam 与 bili 之间的粘合层——bili 升级无需动插件。

## 前置条件

安装并启动 bili 代理：

```bash
npm install -g billion-context
bili start          # 默认 127.0.0.1:8787；Web UI: http://127.0.0.1:8787/__bili/sessions
```

## 安装

**方式一：npm 安装 + 手工拷贝（当前 Pi Roam 版本的通用方式）。**

Pi Roam 的插件目录是 family root：`~/.config/pi/plugins/<文件夹名>`。把包源码拷进去（不要拷 node_modules）：

```bash
npm install -g billion-context-pi-roam
mkdir -p ~/.config/pi/plugins/pi-billion-context
cp -r "$(npm root -g)/billion-context-pi-roam/." ~/.config/pi/plugins/pi-billion-context/
rm -rf ~/.config/pi/plugins/pi-billion-context/node_modules
```

> Windows 注意：Pi Roam 的插件 staging 在 Windows 上可能因符号链接权限失败（EPERM），手工拷贝是当前可靠的安装路径。

**方式二：从 git 源安装。**

```bash
git clone https://github.com/mimadiule/billion-context-pi-roam ~/.config/pi/plugins/pi-billion-context
```

装完重启 Pi Roam（或在设置里 apply 插件），新开会话即可用。

## 配置

插件读一个 JSON 配置文件 `~/.config/pi/billion-context.json`：

```json
{
  "enabled": true,
  "origin": "http://127.0.0.1:8787",
  "hosts": ["llm.keboda.com"],
  "agent": "pi-roam"
}
```

| 键 | 默认值 | 含义 |
|---|---|---|
| `enabled` | `true` | 总开关；`false` 时 fetch 补丁不安装、工具不注册 |
| `origin` | `http://127.0.0.1:8787` | 本地 bili 代理地址 |
| `hosts` | `[]` | 需要经 bili 转发的模型 API host 列表（精确匹配）；loopback 地址永不过境 |
| `agent` | `pi-roam` | 上报给 bili 的 clientHint（`x-bili-plugin` 头），用于 bili 侧按 agent 适配 |

**验证**：新开会话让模型调用 `acp_status`——能看到块账本即挂载成功；也可在 bili 的会话列表（`/__bili/sessions`）里确认出现 `clientHint: pi-roam` 的会话。

## 模型工具

| 工具 | 作用 |
| --- | --- |
| `compress` | 用你书写的紧凑摘要替换会话范围；对某块的摘要再次压缩 = 分层蒸馏（tier 2/3） |
| `decompress` | 恢复已压缩块的原始内容（只读，可 `full` 全量 / `toFile` 落盘） |
| `search_context` | 按关键词搜索压缩块摘要与被遮蔽原文；命中回链所属块 |
| `acp_status` | 上下文概览与可压缩范围表；支持 `scope` / `view` / `sort` / `limit` 钻取 |
| `acp_cache` | 提示缓存账本：命中率、逐折经济账 |
| `acp_read_original_image` | 读取被降采样图片的原始分辨率版本 |

前四个是日常主力；`acp_cache` / `acp_read_original_image` 低频。所有工具以 `direct: true` 注册——直接出现在模型的函数列表里，同时仍可从 code mode 以 `tools.compress(...)` 调用。

## 架构

```
├── plugin.json    # Pi Roam 插件清单（shin.billion-context）
├── plugin.ts      # 插件入口
├── server.ts      # server 进程 facet：安装 fetch 补丁
├── worker.ts      # worker 进程 facet：fetch 补丁 + 会话身份注册 + 六个 direct 模型工具
├── patch.ts       # globalThis.fetch 补丁（host 匹配、URL 重写、身份头、幂等）
└── client.ts      # bili wire 协议客户端（manifest / tool 转发 / register / runtime-info）
```

## 上游项目与致谢

| 上游项目 | 作者 | 角色 |
|---|---|---|
| **[billion-context](https://github.com/ranxianglei/billion-context)** | [ranxianglei](https://github.com/ranxianglei) | 压缩内核与代理本体（bili）；本插件所对接的上游 |
| **[billion-context-pi](https://github.com/ranxianglei/billion-context-pi)** | [ranxianglei](https://github.com/ranxianglei) | pi.dev 官方适配器；wire 协议与工具语义的参考 |
| **[billion-context-dsh](https://github.com/ranxianglei/billion-context-dsh)** | [ranxianglei](https://github.com/ranxianglei) | DeepSeek Harness 适配器；本仓库的打包与文档形态参考 |
| **[Pi Roam](https://pi.dev)** | Earendil Inc | 本插件所扩展的宿主平台 |

本项目是 Pi Roam 与 bili 之间的原创粘合层；上游版权与许可归其各自作者所有。

## License

MIT
