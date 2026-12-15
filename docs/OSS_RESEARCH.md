# Pica v2 开源生态调研报告（2025–2026）

> **调研范围**：人机协作看板（Human-in-the-Loop）、多运行时编码与沙盒标准、多租户 AI 网关与虚拟密钥治理、零信任远程访问。  
> **调研目标**：提炼当前活跃开源项目的工程范式与安全教训，明确 **灵鹊 Pica v2** 在「人机协作 × 多运行时 × 项目管控 × 远程访问 × 多租户安全」方向上的差异化架构方案。

---

## 一、四大技术赛道调研

### 赛道 A：人机协作与 Agent 项目看板（Human-AI Collaboration & Kanban）

| 项目 | 许可协议 / 技术栈 | 核心范式 | 值得借鉴的设计 | 局限 / Pica 补足点 |
| :-- | :-- | :-- | :-- | :-- |
| **[BloopAI/vibe-kanban](https://github.com/BloopAI/vibe-kanban)** | Apache 2.0 · Rust / Web | 看板驱动并行编排 Claude Code、Codex 等编码代理 | 为每张任务卡创建独立 **Git Worktree 与分支**，避免多 Agent 并发改写冲突；将人类精力聚焦在规划与 Diff 审阅。 | 缺乏多租户 RBAC 隔离、跨协议统一模型路由与企业级审计脱敏。 |
| **[OpenHands/openhands](https://github.com/OpenHands/openhands)** | MIT · Python / React | 自托管 AI 开发者控制中心（支持 OpenHands / Claude / Codex / Gemini / OpenCode / ACP） | 每次执行启动独立 **Docker Sandbox Runtime**（Bash + Browser + Git Workspace）；引入 Agent Canvas 承载组织级自动化。 | 重型 Docker 控制面在个人笔记本与轻量团队主机上部署门槛偏高。 |
| **[untra/operator](https://github.com/untra/operator)** & **[OrchestratorInc/agent-orchestrator](https://github.com/OrchestratorInc/agent-orchestrator)** | MIT · TypeScript / Go | Ticket-First 多项目代理监工 | 以项目和 Issue 为一等公民追踪代理舰队从规划到合并 PR 的全流程，支持暂停/人工介入（Takeover）。 | 缺少原生 LLM 协议转换网关、本地隐私脱敏与上游 429 自动故障转移。 |
| **[UrRhb/agentflow](https://github.com/UrRhb/agentflow)** & **[kdlbs/kandev](https://github.com/kdlbs/kandev)** | Open Source | 远程移动端/桌面端 HITL 审批流 | 高风险 Shell / Git Push / 生产变更操作先挂起为人工确认卡，附带上下文 Diff 与一键批准/打回。 | 缺少与虚拟密钥、项目日/月预算熔断联动的统一网关。 |

**核心结论**：下一代开发者平台不再只是「模型 API 转发器」，而应以 **Project → Task → Worktree/Runtime → HITL Approval Gate** 为核心工作流，把「人类定边界、AI 并行写、人类把关高风险变更」做成闭环。

---

### 赛道 B：多运行时标准化与远程工作区（Multi-Runtime & Remote Workspaces）

1. **Agent Client Protocol (ACP · [agentclientprotocol/agent-client-protocol](https://github.com/agentclientprotocol/agent-client-protocol))**
   - 由 Zed Industries 发起并于 2025–2026 被 GitHub Copilot CLI ACP、OpenHands、acp-ui 等广泛采用，定位为 **「AI Coding Agent 的 LSP」**。
   - **架构启示**：控制面不应该为每款 CLI 写一套私有启动胶水，而应提供统一的 **Runtime Adapter** 抽象——同一套项目任务可以下发给本机 CLI（Claude Code / Codex / Gemini CLI）、ACP 兼容服务、Docker Worktree 沙盒、本机推理引擎（Ollama / LM Studio / vLLM）、远程 SSH/Tunnel 工作节点或 MCP Tool Host。

2. **[coder/coder](https://github.com/coder/coder)（远程自托管开发环境与代理工作区）**
   - 验证了「控制面统一身份 + 远端隔离执行节点心跳探活」的模式。
   - **关键安全教训（2026 年 7 月安全公告警示）**：Coder 在高并发多租户远程工作区场景下曾暴露两类典型高危风险——**跨工作区归属校验缺失导致的越权访问**，以及 **OIDC 登录中未强制校验 `email_verified` 声明**。这提醒我们：多租户平台必须在服务端每一个 REST 与代理入口处**强校验归属关系（Tenant / Project Scope）与完整令牌权限，绝不能只做前端隐藏**。

3. **OpenCode / OpenClaw / Ollama（本机与边缘运行时）**
   - 证明大量团队同时混合使用「云端旗舰订阅 + 内网/本机 GPU 推理 + 远程开发机 Node」，需要统一的健康探活（`probe`）、延迟监控、并发槽位显示与随时下线切换。

---

### 赛道 C：多租户 AI 网关、虚拟密钥与护栏（Multi-Tenant Gateways & Governance）

| 项目 | 架构重点 | 可复用机制 |
| :-- | :-- | :-- |
| **[yetone/magpie](https://github.com/yetone/magpie)** | 本地订阅池、原子改写配置、确定性隐私脱敏、4 协议互转 | 极简零侵入本地体验：保留用户配置注释、跨 TCP 分片 SSE 脱敏还原、`Retry-After` 首字节前无感转移。 |
| **[BerriAI/litellm](https://github.com/BerriAI/litellm)** & **[maximhq/bifrost](https://github.com/maximhq/bifrost)** | 企业级 `Organization → Team → User → Virtual Key` 树形治理 | 按组织/项目设置 **Scoped Virtual Keys**、每日/每月预算上限、RBAC 角色矩阵与单点预算熔断。 |
| **[Portkey-AI/gateway](https://github.com/Portkey-AI/gateway)**（2026.03 开源） | 插件化护栏与全链路审计 | 强制合规护栏策略、PII 检测与不可篡改事件审计流。 |
| **Agent Router**（原 Envoy AI Gateway，2026.09 捐献至 Linux 基金会 AAIF） | 云原生代理层路由器 | 基于意图与模型路由池的流量调度和健康熔断标准。 |
| **[QuantumNous/new-api](https://github.com/QuantumNous/new-api)** | 多租户令牌分组、渠道模型映射与额度限制 | 虚拟模型映射（`model-map`）与按分组计费配额理念。 |

---

### 赛道 D：零信任远程访问（Zero-Trust Remote Exposure）

现代个人与小型工程团队远程访问本地 AI 网关与工作台的三大安全基线：
1. **默认环回隔离（Loopback Default）**：未显式开启远程暴露时仅绑定 `127.0.0.1`，不向局域网或公网开放接口。
2. **隧道优先而非裸端口映射**：推荐使用 **Tailscale Serve**（Tailnet ACL + 自动 HTTPS）、**Cloudflare Tunnel (`cloudflared`)**（Zero-Trust Access 零公网开端口）或 **SSH 反向隧道**，仅在受控代理背后暴露控制面。
3. **纵深防御三件套**：所有非环回来源强制校验 **IP/CIDR 白名单** + **一次性发放/SHA-256 哈希存储的 Scoped Bearer Token（`pica_tok_...`）** + **反代 `X-Forwarded-For` 仅在环回可信代理显式开启时信任**，杜绝请求头伪造绕过 IP 限制。

---

## 二、跨项目 7 维度能力对比矩阵

| 维度 | yetone/magpie | Vibe Kanban | OpenHands | LiteLLM / Bifrost | **灵鹊 Pica v2（目标）** |
| :-- | :-- | :-- | :-- | :-- | :-- |
| **四大 LLM 协议互转与订阅池** | 支持 | 依赖各 CLI | 依赖代理实现 | 部分支持（偏 OpenAI） | **原生全量支持 + 429 故障转移** |
| **人机协作看板与 HITL 审批门** | 无 | 核心强项（Worktree） | Agent Canvas | 无 | **内置项目看板 + 高风险 HITL 审批 + 接管** |
| **多运行时统一网格（CLI/ACP/Docker/远程）** | 仅本机 CLI | 本机 CLI + Worktree | Docker Sandbox + ACP | 仅推理端点 | **6 类统一运行时网格 + 实时健康探活** |
| **项目管理与日/月预算熔断** | 无 | 基础项目目录 | 对话级 | 强（Team/Key 预算） | **Tenant → Project 绑定仓库/路由/预算熔断** |
| **确定性本地隐私脱敏与流式还原** | 核心强项 | 无 | 基础护栏 | 外部护栏插件 | **内置 + 合规租户可强制锁死防关闭** |
| **零信任远程访问与 Scoped Token** | 基础 LAN 分享 | 无 | 自托管认证 | Virtual Key | **5 种暴露模式 + CIDR + 作用域 Token + 秒级吊销** |
| **轻量双模部署（零外部依赖单包 + GitHub Pages）** | 桌面应用 + CLI | Rust 二进制 | 重型 Docker 编排 | Python / PostgreSQL / Redis | **纯 Node 22 零外部依赖单包 + 在线双模 SPA** |

---

## 三、关键安全红线与工程教训总结

1. **绝不在非可信边界盲信代理头**：`X-Forwarded-For` 只能在管理员明确启用 `tlsTerminatedByProxy` 且 TCP 对端为环回地址（如本机 `cloudflared` / `tailscale serve` / `nginx`）时取用，否则必须以 `req.socket.remoteAddress` 为准，防止外网伪造内网 IP 绕过 CIDR 白名单。
2. **绝不将后端安全仅放在前端 UI**：RBAC（`owner` / `admin` / `maintainer` / `developer` / `viewer`）、租户隔离、令牌作用域检查（`gateway:invoke`、`projects:write`、`approvals:decide` 等）必须在网关和控制面 REST API 层同步执行并返回规范 `401` / `403`。
3. **零明文密钥与最小回显原则**：
   - 上游供应商 API Key 按租户命名空间（`${tenantId}:${providerId}`）隔离存储于 `0600` 权限的 `~/.pica/secrets.json`；高安全租户禁用全局兜底回退，彻底避免跨租户 Key 串流。
   - 远程 Scoped Token（`pica_tok_...`）仅在创建响应返回**一次明文**，磁盘仅保留 SHA-256 哈希，校验使用常量时间比对 `crypto.timingSafeEqual`。
4. **合规基线强制锁定（Policy Lock）**：当某租户启用 `enforcePrivacyMasking: true` 时，即使普通成员尝试调用 `PATCH /api/masking` 关闭全局脱敏也必须被服务端拒绝（`403 pica_tenant_policy_locked`）并记入安全审计日志。

---

## 四、Pica v2 的差异化架构定位

**灵鹊 Pica v2** 将 **Magpie 的本机极简操控与隐私脱敏体验** 与 **企业团队的人机协作、多运行时、多租户零信任治理** 融为一体：
- 保持 **Node.js 22 零外部运行时依赖单包** 与 **5 分钟上手** 的优雅工程底座；
- 让人类团队与 Claude Code / Codex / ACP / Docker Sandbox / 本机 Ollama / 远程节点在**同一个项目边界与安全策略下协同交付代码**，并做到 **高风险可控、预算可熔断、远程可审计、配置可无损回滚**。
