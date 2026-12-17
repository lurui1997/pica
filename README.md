# 灵鹊 Pica

**本地 AI Agent 的人机协作、多运行时调度与零信任协议网关平台。**

把项目看板、HITL 审批、六类运行时和四协议网关放在同一台电脑上：高风险变更先经人看过，密钥和脱敏不出本机。

[在线体验](https://lurui1997.github.io/pica/) · [架构一页](https://lurui1997.github.io/pica/overview/) · [更新日志](./CHANGELOG.md)

[![Version](https://img.shields.io/badge/Version-2.0.1-1e7a52?style=flat-square)](./CHANGELOG.md)
[![Deploy to GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-Live%20Demo-0f6d72?style=flat-square)](https://lurui1997.github.io/pica/)
[![License: MIT](https://img.shields.io/badge/License-MIT-171715?style=flat-square)](./LICENSE)

## 在线体验

打开 [lurui1997.github.io/pica](https://lurui1997.github.io/pica/) 即可在浏览器里演练看板、脱敏和协议互转。数据只留在本机浏览器。

## 一键安装

macOS / Linux：

```sh
curl -fsSL https://raw.githubusercontent.com/lurui1997/pica/main/install.sh | sh
```

或从源码启动：

```bash
git clone https://github.com/lurui1997/pica.git && cd pica
npm install && npm run build && npm start
```

浏览器打开 **`http://127.0.0.1:3425`**。侧边栏会显示 **本地网关已直连**。

## 界面

宣纸浅色与夜羽深色，同一套工作台。

| 宣纸 · 浅色 | 夜羽 · 深色 |
| :-- | :-- |
| ![灵鹊浅色工作台](./docs/preview-light.png) | ![灵鹊深色工作台](./docs/preview-dark.png) |

## English Overview

Pica is a local control plane for AI coding agents. It combines a human-in-the-loop project board, a mesh of six runtimes (local CLIs, ACP, Docker worktrees, Ollama, remote nodes, and MCP), and a zero-trust protocol gateway that translates Anthropic Messages, OpenAI Responses, OpenAI Chat, and Gemini without dropping streaming, tools, or cache markers.

Secrets stay on disk under `0600`. Privacy masking runs before any byte leaves the machine. Remote callers use scoped tokens, CIDR allowlists, and Tailscale, Cloudflare, or SSH tunnels — the control plane does not trust cross-site browser calls to `127.0.0.1`.

Try the [hosted walkthrough](https://lurui1997.github.io/pica/) or run `npm start` and open `http://127.0.0.1:3425`.

## 和同类项目怎么分

下表提炼自 [开源生态调研](./docs/OSS_RESEARCH.md)。Pica 要的不是再做一个单项工具，而是把这几件事放进同一个本地进程。

|  | **灵鹊 Pica** | LiteLLM | Bifrost | CC Switch | Vibe Kanban |
| :-- | :-- | :-- | :-- | :-- | :-- |
| 人机协作看板与 HITL 审批 | 项目、Worktree、审批门 | 无 | 无 | 无 | 看板与 Worktree 是核心 |
| 多运行时（CLI / ACP / Docker / 本机推理 / 远程） | 六类网格，可探活 | 推理端点 | 推理端点 | 切换本机 CLI 的供应商配置 | 本机 CLI + Worktree |
| 四协议无损互转与 429 转移 | 原生 | 以 OpenAI 兼容为主 | 高性能网关，偏统一入口 | 不做协议转换 | 交给各 CLI |
| 本地确定性脱敏，合规租户可锁死 | 内置 | 外挂护栏 | 外挂护栏 | 无 | 无 |
| 作用域令牌、CIDR、隧道 | 五种暴露方式，可吊销 | Virtual Key / 预算 | Virtual Key / 预算 | 无 | 无 |
| 零外部依赖单包，并可在线演练 | Node 22 + GitHub Pages | Python 与数据库 | Go 服务 | 桌面配置切换器 | Rust 二进制 |

CC Switch 适合「给 Claude Code / Codex 换一家供应商」。LiteLLM 与 Bifrost 适合「把模型 API 做成团队网关」。Vibe Kanban 适合「用看板并行跑编码代理」。Pica 把审批、运行时、协议、脱敏和零信任远程访问收进同一个 `127.0.0.1`。

## 平台在做什么

1. **人机协作看板与 HITL 审批。** 高风险动作（推送、生产迁移、高危 Shell、密钥、预算放行）先挂起，人可以批准、打回或接管。
2. **多运行时网格。** 本机 Coding CLI 仍做原子改写；ACP、Docker Worktree、Ollama、远程节点和 MCP 用同一套探活与槽位。
3. **项目预算。** 项目绑定仓库、分支、路由组和日/月预算，超额时网关返回 `402`。
4. **零信任远程访问。** 默认只听 `127.0.0.1`。Tailscale、Cloudflare、SSH 隧道加上 CIDR 与 `pica_tok_` 作用域令牌。明文只出现一次，磁盘上是 SHA-256。
5. **多租户与 RBAC。** 标准域与强合规域分开存密钥。合规租户可以锁住脱敏开关。五种角色在服务端生效。

| 模式 | 何时用 | 实际能力 |
| :-- | :-- | :-- |
| **本地（`npm start`）** | 日常研发 | `http://127.0.0.1:3425` 上的真实代理、密钥库、配置改写、RBAC、预算与探活 |
| **GitHub Pages** | 先看一遍 | 看板、审批、脱敏和协议翻译都在浏览器里，不连你的本机端口 |

## 文档

| 文档 | 内容 | 读者 |
| :-- | :-- | :-- |
| **[开源生态调研 (`docs/OSS_RESEARCH.md`)](./docs/OSS_RESEARCH.md)** | 看板、运行时、网关与零信任的对照，以及安全教训 | 选型 |
| **[技术设计 (`docs/COLLABORATION_DESIGN.md`)](./docs/COLLABORATION_DESIGN.md)** | 五层架构、HITL 时序、RBAC、威胁模型 | 研发与安全评审 |
| **[运维与 API (`docs/OPERATIONS_AND_API.md`)](./docs/OPERATIONS_AND_API.md)** | 隧道部署、REST、错误码、CLI | 运维与集成 |
| **[交互全景 (`docs/pica-overview.html`)](https://lurui1997.github.io/pica/overview/)** | 可切换的业务流程与架构图 | 介绍与汇报 |
| **[更新日志 (`CHANGELOG.md`)](./CHANGELOG.md)** | v1 到 v2 以及后续修复 | 所有人 |

## 零信任远程的最短例子

```bash
pica token create remote-dev --tenant=tenant-finsec --scopes=gateway:invoke,projects:read
tailscale serve --bg https+insecure://127.0.0.1:3425
export OPENAI_BASE_URL=https://pica-gw.tailnet.ts.net/v1
export OPENAI_API_KEY=pica_tok_你的作用域令牌
```

控制面 `/api/*` 不接受来自其他网站的浏览器请求，也不接受把 Host 伪造成公网域名的环回连接。模型代理 `/v1/*` 仍给兼容客户端使用，远程调用要带作用域令牌。细节见运维手册。

## 目录

```text
pica/
├── docs/                 # 调研、设计、运维手册、全景页与界面预览
├── server/               # Node 22 网关、鉴权、代理与 CLI
├── src/                  # React 控制台，十个视图按需加载
├── tests/                # 引擎单测与真实 HTTP 集成测试
├── bin/pica.mjs
└── install.sh
```

## CLI

```bash
pica doctor
pica ls
pica provider add <id> <key>
pica claude deepseek/deepseek-v4-pro
pica use budget
pica sync
pica restore claude
pica tenant ls
pica project ls
pica runtime ls
pica token ls
pica token create ci-bot --tenant=tenant-finsec --scopes=gateway:invoke,projects:read
pica token revoke <tokenId>
```

## 测试

```bash
npm test
npm run typecheck
npm run build
```

`tests/gateway.integration.test.ts` 覆盖协议互转、429 转移、磁盘改写、RBAC、令牌吊销、租户隔离，以及跨站 Origin、`text/plain` 简单请求和伪造 Host 被拒绝。

## 致谢

灵感来自 [yetone/magpie](https://github.com/yetone/magpie)、[BloopAI/vibe-kanban](https://github.com/BloopAI/vibe-kanban)、[OpenHands](https://github.com/OpenHands/openhands)、[ACP](https://github.com/agentclientprotocol/agent-client-protocol)、[LiteLLM](https://github.com/BerriAI/litellm) 与 [Bifrost](https://github.com/maximhq/bifrost)。本仓库是独立实现，MIT 许可。
