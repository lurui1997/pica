# 灵鹊 Pica

**本地优先的 AI Agent 协议网关与人机协作控制台：四协议互转、本地隐私脱敏、作用域令牌与 HITL 审批看板，都跑在你自己的电脑上。**

[English](./README_EN.md) · [在线体验](https://lurui1997.github.io/pica/) · [架构一页](https://lurui1997.github.io/pica/overview/) · [更新日志](./CHANGELOG.md)

[![Version](https://img.shields.io/badge/Version-2.0.1-1e7a52?style=flat-square)](./CHANGELOG.md)
[![Live Demo](https://img.shields.io/badge/GitHub%20Pages-Live%20Demo-0f6d72?style=flat-square)](https://lurui1997.github.io/pica/)
[![License: MIT](https://img.shields.io/badge/License-MIT-171715?style=flat-square)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-3c873a?style=flat-square)](./install.sh)
[![TypeScript](https://img.shields.io/badge/TypeScript-React%2019-3178c6?style=flat-square)](./package.json)

Claude Code 说 Anthropic Messages，Codex 说 OpenAI Responses，Gemini CLI 又是另一套格式。Pica 在 `127.0.0.1:3425` 起一个本地网关，让这些客户端用各自的原生协议接入，再由网关翻译成上游供应商实际使用的协议；请求离开本机前先做确定性脱敏，密钥只存在本机 `~/.pica/secrets.json`（`0600`）。同一个进程还提供项目看板、HITL 审批队列、多租户 RBAC 和远程访问令牌的管理界面。

## 界面

宣纸浅色与夜羽深色，同一套工作台。下图为 GitHub Pages 在线演练模式，数据只存在浏览器里。

| 宣纸 · 浅色 | 夜羽 · 深色 |
| :-- | :-- |
| ![灵鹊浅色工作台](./docs/preview-light.png) | ![灵鹊深色工作台](./docs/preview-dark.png) |

## 30 秒快速开始

需要 Node.js 18+ 与 git。

macOS / Linux 一键安装（克隆到 `~/.pica/app`，构建后把 `pica` 链接到 `~/.local/bin`）：

```sh
curl -fsSL https://raw.githubusercontent.com/lurui1997/pica/main/install.sh | sh
pica start
```

或从源码启动：

```bash
git clone https://github.com/lurui1997/pica.git && cd pica
npm install && npm run build && npm start
```

浏览器打开 **`http://127.0.0.1:3425`**。然后把客户端指向本地网关，例如：

```bash
# Claude Code（Anthropic Messages 入口，注意不带 /v1）
export ANTHROPIC_BASE_URL=http://127.0.0.1:3425
export ANTHROPIC_API_KEY=pica

# OpenAI 兼容客户端
export OPENAI_BASE_URL=http://127.0.0.1:3425/v1
export OPENAI_API_KEY=pica

curl -sS http://127.0.0.1:3425/api/health
curl -sS http://127.0.0.1:3425/v1/models
```

上游供应商的真实密钥用 `pica provider add <id> <key>` 写入本机密钥库，不需要交给各个客户端。

只想先看看界面？打开 [lurui1997.github.io/pica](https://lurui1997.github.io/pica/) 即可在浏览器里演练看板、脱敏和协议互转。

## 架构

```mermaid
flowchart LR
    subgraph Clients["编码 Agent / 客户端"]
        CC["Claude Code<br/>Anthropic Messages"]
        CX["Codex CLI<br/>OpenAI Responses"]
        OA["OpenAI 兼容客户端<br/>Chat Completions"]
        GM["Gemini CLI<br/>generateContent"]
    end

    subgraph Pica["Pica 本地进程 · 127.0.0.1:3425"]
        UI["React 控制台 + pica CLI<br/>看板 · HITL 审批 · 租户 · 令牌"]
        SEC["接入校验<br/>CIDR · Scoped Token · RBAC · 跨站 Origin 拒绝"]
        MASK["隐私脱敏<br/>占位符替换 · 响应跨分片还原"]
        ROUTE["路由与容灾<br/>intent / smart / order / round-robin / least-used<br/>429 · 402 · 5xx 首字节前转移"]
        TRANS["协议互转"]
        BUDGET["项目 / 租户 / 令牌预算<br/>超额返回 402"]
        STORE[("~/.pica<br/>config.json · secrets.json (0600)")]
    end

    subgraph Up["上游"]
        CLOUD["云端供应商"]
        LOCAL["本机推理，如 Ollama"]
    end

    CC --> SEC
    CX --> SEC
    OA --> SEC
    GM --> SEC
    SEC --> BUDGET --> MASK --> ROUTE --> TRANS
    TRANS --> CLOUD
    TRANS --> LOCAL
    UI --> STORE
    SEC --> STORE
```

## 核心能力

| 能力 | 实际行为 | 代码位置 |
| :-- | :-- | :-- |
| 四协议互转 | `/v1/messages`、`/v1/responses`、`/v1/chat/completions`、`/v1beta/models/:model:generateContent` 四种入口，JSON 与 SSE 流式都可翻译到另一种上游协议 | `server/translator.ts` |
| 路由与故障转移 | 五种策略：按意图、智能、顺序、轮询、最少用量；上游 `429` / `402` / `5xx` 在首字节前切换到下一个候选 | `server/router.ts` |
| 本地隐私脱敏 | API Key、PEM 私钥、JWT、带密码的数据库 URL、邮箱、Luhn 银行卡、手机号/证件号等规则；命中 `block` 规则时本地中止并返回 `503`；流式响应由 `StreamUnmasker` 跨分片还原 | `src/engine/masking.ts`、`server/streamUnmask.ts` |
| Agent 配置改写 | 扫描 10 个本机 Coding Agent 的 JSON / TOML / YAML 配置，原子改写模型并先备份到 `~/.pica/backups/`，`pica restore <agent>` 可回滚 | `server/agentConfig.ts` |
| 预算熔断 | 项目日/月预算、租户月预算、令牌日预算，转发前判定，超限返回 `402` | `server/proxy.ts` |
| 零信任远程访问 | 默认只监听 `127.0.0.1`；五种暴露模式（local-only、lan-cidr、tailscale、cloudflare-tunnel、ssh-reverse）；CIDR 白名单；`pica_tok_` 令牌明文只显示一次，落盘为 SHA-256 | `server/security.ts` |
| 控制面防护 | `/api/*` 拒绝跨站 Origin、非 JSON 写请求和伪造 Host 的环回连接 | `server/security.ts` |
| 多租户与 RBAC | 标准域与强合规域；合规租户可锁定脱敏开关；`owner / admin / maintainer / developer / viewer` 五级角色在服务端校验 | `src/engine/rbac.ts` |
| 协作看板与 HITL | 项目、任务看板与审批队列；租户开启 `requireApprovalForHighRisk` 时，高风险任务创建后进入 `awaiting_approval`，人可以批准、打回或接管 | `src/engine/collaboration.ts` |
| 运行时登记与探活 | 登记 `local-cli`、`acp`、`docker-sandbox`、`local-llm`、`remote-node`、`mcp-host` 六类运行时节点并探活；HTTP(S) 端点会真实请求，其他端点只刷新记录状态 | `server/index.ts` |

说明：协作看板和 HITL 审批管理的是 Pica 自己记录的任务与审批单，模型代理 `/v1/*` 不会因为某个审批单未批准而拦截请求。运行时网格是登记、分配与探活，不会替你启动 Docker 容器或 Agent 进程。

## 两种运行模式

| 模式 | 何时用 | 实际能力 |
| :-- | :-- | :-- |
| **本地（`npm start` / `pica start`）** | 日常研发 | `http://127.0.0.1:3425` 上的真实代理、密钥库、配置改写、RBAC、预算与探活 |
| **GitHub Pages** | 先看一遍 | 看板、审批、脱敏和协议翻译都在浏览器里，不连你的本机端口 |

## 适合的场景

- **一个密钥库，多个客户端。** Claude Code、Codex 和 OpenAI 兼容工具都指向 `127.0.0.1:3425`，上游密钥只配置一次。
- **用 A 家的客户端调 B 家的模型。** 客户端按原生协议发请求，由网关翻译成上游协议。
- **敏感信息不出本机。** 请求转发前替换密钥和个人信息为占位符，响应回到客户端时还原。
- **给同事或另一台设备开一个受控入口。** 通过 Tailscale、Cloudflare Tunnel 或 SSH 隧道暴露，配合 CIDR 与可吊销的作用域令牌。
- **控制花费。** 给项目、租户或令牌设预算，超额时网关直接返回 `402`。

## 和同类项目怎么分

下表提炼自 [开源生态调研](./docs/OSS_RESEARCH.md)，是定位对照，不是性能评测。

|  | **灵鹊 Pica** | LiteLLM | Bifrost | CC Switch | Vibe Kanban |
| :-- | :-- | :-- | :-- | :-- | :-- |
| 人机协作看板与 HITL 审批 | 项目、任务看板、审批队列 | 无 | 无 | 无 | 看板与 Worktree 是核心 |
| 多运行时登记（CLI / ACP / Docker / 本机推理 / 远程 / MCP） | 六类，可探活 | 推理端点 | 推理端点 | 切换本机 CLI 的供应商配置 | 本机 CLI + Worktree |
| 四协议互转与 429 转移 | 原生 | 以 OpenAI 兼容为主 | 高性能网关，偏统一入口 | 不做协议转换 | 交给各 CLI |
| 本地确定性脱敏，合规租户可锁死 | 内置 | 外挂护栏 | 外挂护栏 | 无 | 无 |
| 作用域令牌、CIDR、隧道 | 五种暴露方式，可吊销 | Virtual Key / 预算 | Virtual Key / 预算 | 无 | 无 |
| 交付形态 | Node 18+ 本地进程 + GitHub Pages 演练 | Python 与数据库 | Go 服务 | 桌面配置切换器 | Rust 二进制 |

CC Switch 适合「给 Claude Code / Codex 换一家供应商」。LiteLLM 与 Bifrost 适合「把模型 API 做成团队网关」。Vibe Kanban 适合「用看板并行跑编码代理」。Pica 把协议互转、脱敏、审批看板和零信任远程访问放进同一个 `127.0.0.1` 进程。

## 零信任远程的最短例子

```bash
pica token create remote-dev --tenant=tenant-finsec --scopes=gateway:invoke,projects:read
tailscale serve --bg https+insecure://127.0.0.1:3425
export OPENAI_BASE_URL=https://pica-gw.tailnet.ts.net/v1
export OPENAI_API_KEY=pica_tok_你的作用域令牌
```

控制面 `/api/*` 不接受来自其他网站的浏览器请求，也不接受把 Host 伪造成公网域名的环回连接。模型代理 `/v1/*` 仍给兼容客户端使用，远程调用要带作用域令牌。细节见运维手册。

## CLI

```bash
pica start [--port=3425] [--lan]
pica doctor
pica ls
pica quota
pica provider add <id> <key>
pica claude deepseek/deepseek-v4-pro
pica use budget
pica sync
pica restore claude
pica tenant ls
pica project ls
pica runtime ls
pica group ls
pica mask test "email ops@corp.io"
pica token ls
pica token create ci-bot --tenant=tenant-finsec --scopes=gateway:invoke,projects:read
pica token revoke <tokenId>
pica version
```

## 配置

Pica 不读取 `.env` 文件，只识别少量环境变量，默认值如下：

| 变量 | 默认值 | 作用 |
| :-- | :-- | :-- |
| `PICA_PORT` | `3425` | 监听端口 |
| `PICA_LAN` | 未设置 | 设为 `1` 时监听 `0.0.0.0` |
| `PICA_HOME` | `~/.pica` | 配置、密钥库与备份目录 |
| `PICA_USER_HOME` | 系统 home | 扫描和改写 Agent 配置时使用的用户目录 |

## 目录

```text
pica/
├── docs/                 # 调研、设计、运维手册、全景页与界面预览
├── server/               # 零依赖 Node 网关：httpRouter.ts、routes/* 领域模块、security.ts（RBAC/CIDR/RPM 限流）、代理与 CLI
├── src/                  # React 19 + Vanilla CSS 控制台（6-Studio Atelier 体系、Modal/StudioTabs/DiffCodeBlock 原语）
├── tests/                # 引擎单测、路由与快速接入测试、真实 HTTP 网关集成测试
├── bin/pica.mjs
└── install.sh
```

## 文档

| 文档 | 内容 | 读者 |
| :-- | :-- | :-- |
| **[English README](./README_EN.md)** | English overview and quick start | Global readers |
| **[开源生态调研 (`docs/OSS_RESEARCH.md`)](./docs/OSS_RESEARCH.md)** | 看板、运行时、网关与零信任的对照，以及安全教训 | 选型 |
| **[技术设计 (`docs/COLLABORATION_DESIGN.md`)](./docs/COLLABORATION_DESIGN.md)** | 五层架构、HITL 时序、RBAC、威胁模型 | 研发与安全评审 |
| **[运维与 API (`docs/OPERATIONS_AND_API.md`)](./docs/OPERATIONS_AND_API.md)** | 隧道部署、REST、错误码、CLI | 运维与集成 |
| **[交互全景 (`docs/pica-overview.html`)](https://lurui1997.github.io/pica/overview/)** | 可切换的业务流程与架构图 | 介绍与汇报 |
| **[更新日志 (`CHANGELOG.md`)](./CHANGELOG.md)** | v1 到 v2 以及后续修复 | 所有人 |

## 测试

```bash
npm test
npm run typecheck
npm run build
```

`tests/gateway.integration.test.ts` 覆盖协议互转、429 转移、磁盘改写、RBAC、令牌吊销、租户隔离，以及跨站 Origin、`text/plain` 简单请求和伪造 Host 被拒绝。

## 参与贡献

见 [CONTRIBUTING.md](./CONTRIBUTING.md)。安全问题请按 [SECURITY.md](./SECURITY.md) 私下报告，不要发到公开 Issue。

## 致谢

灵感来自 [yetone/magpie](https://github.com/yetone/magpie)、[BloopAI/vibe-kanban](https://github.com/BloopAI/vibe-kanban)、[OpenHands](https://github.com/OpenHands/openhands)、[ACP](https://github.com/agentclientprotocol/agent-client-protocol)、[LiteLLM](https://github.com/BerriAI/litellm) 与 [Bifrost](https://github.com/maximhq/bifrost)。本仓库是独立实现，MIT 许可。
