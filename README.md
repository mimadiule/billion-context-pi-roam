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

这是 ACP（Active Context Pruning，源自 [billion-context](https://github.com/ranxianglei/billion-context)）在 **Pi Roam** 上的**纯进程内**原生插件适配——与 [billion-context-dsh](https://github.com/ranxianglei/billion-context-dsh) 对 DeepSeek Harness 的做法同构：

- **零代理、零子进程** —— 压缩账本直接住在插件里，在 fetch 层就地折叠请求历史；不弹任何终端窗口
- **模型驱动** —— 摘要由模型自己书写，没有第二次 LLM 摘要调用
- **持久且可恢复** —— 账本按会话落盘（`~/.local/share/billion-context-pi-roam/`）；`decompress` 可恢复原文，`search_context` 可在块内查找
- **原生直通** —— 四个工具以 `direct: true` 注册，直接出现在模型的函数列表里

## 工作原理

1. **fetch 补丁**（`patch.ts` + `acp.ts`）：在 Pi Roam 的 server 与每个会话 worker 里包一层 `globalThis.fetch`。发往所配模型 host 的每个请求，其 `messages` 数组先与**进程内账本**对账（按内容哈希对齐、新消息分配 `mNNNNN` 引用），再按压缩账本折叠：被折叠的范围替换为一段 `[ACP] Compressed mX–mY` 摘要消息。折叠边界自动外扩，保证 toolCall/toolResult 配对不被拆散。
2. **模型工具**（`worker.ts`）：四个 direct 工具直接操作账本——`compress` 写入折叠（重复压缩同一范围即分层蒸馏 tier 2/3），`decompress` 只读恢复原文，`search_context` 在摘要与被折叠原文中检索，`acp_status` 给出上下文分解与可压缩范围表。
3. **系统提示段**（ACP guidance）：一次性注入压缩哲学，让模型知道何时调用、摘要写什么。

压缩、蒸馏、恢复、检索全部在本进程内完成；账本落盘，重启不失。

## 安装

Pi Roam 的插件目录是 family root：`~/.config/pi/plugins/<文件夹名>`。

**方式一：npm 安装 + 拷贝。**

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

插件读 `~/.config/pi/billion-context.json`：

```json
{
  "enabled": true,
  "hosts": ["llm.keboda.com"],
  "contextWindow": 200000
}
```

| 键 | 默认值 | 含义 |
|---|---|---|
| `enabled` | `true` | 总开关；`false` 时 fetch 补丁不安装、工具不注册 |
| `hosts` | `[]`（**必配**） | 需要过账本的模型 API host 列表（精确或子域匹配）；loopback 地址永不过账 |
| `contextWindow` | `200000` | `acp_status` 压力计算用的上下文窗口大小 |

**验证**：新开会话让模型调用 `acp_status`——能看到 CONTEXT BREAKDOWN 即挂载成功。

## 模型工具

| 工具 | 作用 |
| --- | --- |
| `compress` | 用你书写的紧凑摘要替换一段会话范围（startId/endId 来自 acp_status 的范围表）；对某块的同一范围再次压缩 = 分层蒸馏（tier 2/3） |
| `decompress` | 恢复已压缩块的原始内容（只读；`toFile` 可落盘） |
| `search_context` | 按关键词搜索压缩块摘要与被折叠原文（拉丁词干 + CJK bigram 计分）；命中回链所属块 |
| `acp_status` | CONTEXT BREAKDOWN：视图 token 与窗口占比、压缩块账本、可压缩范围表（其引用即 `compress` 的 startId/endId） |

## 架构

```
├── plugin.json    # Pi Roam 插件清单（shin.billion-context）
├── plugin.ts      # 插件入口
├── server.ts      # server 进程 facet：安装 fetch 补丁
├── worker.ts      # worker 进程 facet：fetch 补丁 + 四个 direct 模型工具 + ACP 系统提示段
├── patch.ts       # globalThis.fetch 补丁（host 匹配、消息折叠、幂等）
└── acp.ts         # 进程内 ACP 内核：账本、引用对账、折叠、蒸馏、检索、状态报告、落盘
```

## 上游项目与致谢

| 上游项目 | 作者 | 角色 |
|---|---|---|
| **[billion-context](https://github.com/ranxianglei/billion-context)** | [ranxianglei](https://github.com/ranxianglei) | ACP 哲学与工具语义的源头 |
| **[billion-context-pi](https://github.com/ranxianglei/billion-context-pi)** | [ranxianglei](https://github.com/ranxianglei) | pi.dev 官方适配器 |
| **[billion-context-dsh](https://github.com/ranxianglei/billion-context-dsh)** | [ranxianglei](https://github.com/ranxianglei) | DeepSeek Harness 适配器；**进程内零代理**的路线与打包形态参考 |
| **[Pi Roam](https://pi.dev)** | Earendil Inc | 本插件所扩展的宿主平台 |

本项目是 Pi Roam 的原创粘合层（进程内核、账本与折叠引擎为本仓库实现）；上游版权与许可归其各自作者所有。

## License

MIT
