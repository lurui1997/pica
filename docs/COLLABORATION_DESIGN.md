# 灵鹊 Pica v2 技术设计方案：人机协作 · 多运行时 · 远程访问 · 多租户安全平台

> **文档状态**：Pica v2.0 设计定稿（同步指导 `server/`、`src/` 与 `tests/` 实现）  
> **关联文档**：[开源生态调研报告](./OSS_RESEARCH.md) · [可视化总览](./pica-overview.html)

---

## 一、总体系统架构

Pica v2 采用 **「五层双模」架构**：控制面（React UI / CLI / REST API）与数据面（多协议网关 + 隐私脱敏 + 多运行时适配）解耦，既可作为本机或内网零外部依赖网关真实运行，也可在 GitHub Pages 上以纯前端模式演练完整工作流。

```mermaid
flowchart TD
    subgraph L1["接入与协作界面层"]
        WebUI["Pica Web Console (双模 SPA)"]
        CliTool["pica CLI 命令行工具"]
        RemoteClients["远程团队成员 / CI Webhook / 外部 Agent"]
    end

    subgraph L2["零信任接入与多租户安全层 (server/security.ts)"]
        IpGuard["CIDR 白名单 & 反代边界校验"]
        TokenAuth["Scoped Token 认证 (SHA-256 + timingSafeEqual)"]
        RbacGuard["5 级 RBAC 权限矩阵 & Tenant Scope 隔离"]
        AuditSink["防篡改零明文安全审计日志"]
    end

    subgraph L3["人机协作与项目管理核心层"]
        Tenants["多租户组织 (Security Baseline + Secret Namespace)"]
        Projects["项目空间 (Repo + 分支 + 日/月预算熔断)"]
        Collab["人机任务看板 (Backlog -> InProgress -> HITL)"]
        HitlGate["高风险人工审批门 (批准 / 打回修改 / 人工接管)"]
    end

    subgraph L4["多运行时编排与模型网关层"]
        RuntimeMesh["多运行时网格 (CLI / ACP / Docker Sandbox / Local LLM / Remote / MCP)"]
        MaskEngine["确定性隐私脱敏与跨分片流式还原 (合规锁可强制)"]
        Router["5 策略智能路由 & 429/402/5xx 首字节前故障转移"]
        Translator["4 协议双向互转 (Anthropic / Responses / Chat / Gemini)"]
    end

    subgraph L5["持久化存储 (~/.pica)"]
        CfgJson["config.json (租户 / 项目 / 任务 / 运行时 / 令牌元数据)"]
        SecJson["secrets.json (0600 · 租户命名空间密钥 + Token Hash)"]
        TelJson["telemetry.json (用量历史 / 脱敏审计 / 安全审计事件)"]
    end

    WebUI --> L2
    CliTool --> L3
    RemoteClients --> IpGuard --> TokenAuth --> RbacGuard
    RbacGuard --> AuditSink
    RbacGuard --> Tenants --> Projects --> Collab --> HitlGate
    Projects --> RuntimeMesh
    Collab --> RuntimeMesh
    RuntimeMesh --> MaskEngine --> Router --> Translator
    L3 --> CfgJson
    L2 --> SecJson
    L2 --> TelJson
```

---

## 二、核心子系统设计

### 1. 人机协作与 HITL（Human-in-the-Loop）闭环流程

借鉴 `Vibe Kanban` 的 Worktree 任务隔离与 `OpenHands` / `AgentFlow` 的人工审批门机制，Pica 将高风险代码修改、生产迁移与外部推送纳入状态机强管控：

```mermaid
sequenceDiagram
    actor Human as 人类研发 / Maintainer
    participant Board as 项目与协作看板
    participant Hitl as HITL 审批引擎 & RBAC
    participant Runtime as 目标 AI 运行时
    participant Gateway as Pica 模型网关 & 审计

    Human->>Board: 创建协作任务并指定责任人 + 运行时 + 风险等级
    alt 高风险任务或租户强制门禁
        Board->>Hitl: 自动生成待审批请求 (Pending Approval + Diff 预览)
        Board-->>Runtime: 暂停高风险执行动作
    else 低/中风险任务
        Board->>Runtime: 分配至独立 Git 分支 / Worktree 执行
        Runtime->>Gateway: 携带 x-pica-tenant / x-pica-project 调用模型
        Gateway-->>Runtime: 本地脱敏 -> 路由 -> 流式还原结果
        Runtime->>Board: 写入 AI 进度评论并提交变更 Diff 请求审查
        Board->>Hitl: 状态迁移至 awaiting_approval
    end

    Human->>Hitl: 审查 Diff 与上下文成本后做决策
    Hitl->>Hitl: 校验 RBAC 权限 (approvals:decide)
    alt 批准放行 (approve)
        Hitl->>Board: 状态 -> completed，记录审计事件 (allow)
    else 打回修改 (reject)
        Hitl->>Board: 状态 -> changes_requested，附带人类修改意见
    else 人工接管 (takeover)
        Hitl->>Board: 状态 -> in_progress，责任切换为人类接管
    end
```

- **核心状态流转**：`backlog` → `in_progress` → `awaiting_approval` ↔ `changes_requested` → `completed`。
- **任务时间线（Human ↔ AI Timeline）**：每条评论显式区分 `authorKind: 'human' | 'ai' | 'system'`，人类批注、AI 阶段总结与审批决定统一按时间顺序沉淀在任务卡片内。

---

### 2. 多运行时统一网格（Multi-Runtime Mesh）

Pica v2 将原有的「本机 CLI Agent 列表」升级为统一的 **六类运行时适配器模型**：

```mermaid
flowchart LR
    Dispatch["项目与任务调度指令"] --> Mesh["Pica Multi-Runtime Mesh"]

    Mesh --> R1["local-cli (Claude Code / Codex / Gemini CLI / OpenCode)"]
    Mesh --> R2["acp (Agent Client Protocol 标准服务器)"]
    Mesh --> R3["docker-sandbox (每任务独立 Worktree 容器沙盒)"]
    Mesh --> R4["local-llm (Ollama / LM Studio / vLLM 本机零外发)"]
    Mesh --> R5["remote-node (Tailscale / SSH 远端 GPU 节点)"]
    Mesh --> R6["mcp-host (统一托管 Web Search / GitHub / Postgres MCP)"]

    Mesh --> Health["实时探测 Probe (HTTP 健康检查 / 本机可执行探测)"]
```

- **本机 CLI Agent 无损兼容**：保留原有外科手术级配置改写（JSON / TOML / YAML `# >>> pica:begin/end`）与 `~/.pica/backups/` 还原机制。
- **实时探活（Probe）**：对 `http://` / `https://` 类运行时端点执行真实 HTTP 探测并记录延迟 `latencyMs` 与心跳时间 `lastHeartbeat`；对 `local-cli` 运行时结合本机配置文件与可执行检查判定在线状态。

---

### 3. 项目管理与成本熔断（Project & Budget Governance）

每个 `ProjectItem` 严格归属于唯一的 `tenantId`，形成资源与费用边界：

| 绑定维度 | 字段 | 实际控制能力 |
| :-- | :-- | :-- |
| **代码仓库与隔离边界** | `repoUrl`, `defaultBranch`, `workdir` | 任务默认派生分支与工作区上下文定位 |
| **路由与能力装配** | `routingGroupId`, `boundRuntimeIds`, `boundInstructionIds`, `boundMcpIds` | 项目下任务默认可用的路由池、运行时节点与规范资料 |
| **日 / 月预算双层熔断** | `dailyBudgetUsd`, `spendTodayUsd`, `monthlyBudgetUsd`, `spendMonthUsd` | 每次代理请求前经 `evaluateProjectBudget` 实时判定；超额直接返回 **HTTP `402 pica_budget_exceeded`** 并拒绝调用上游计费接口 |

---

### 4. 多租户隔离与 RBAC 权限矩阵

```mermaid
flowchart TD
    T1["租户 A: 灵鹊研发实验室 (标准研发基线)"] --> P1["项目: Pica Core / Edge SDK"]
    T1 --> K1["密钥命名空间: tenant-atelier:* (可共享默认池)"]

    T2["租户 B: 星河金融合规域 (强合规隔离基线)"] --> P2["项目: FinSec Audit"]
    T2 --> K2["密钥命名空间: tenant-finsec:* (严格禁止跨租户回退)"]
    T2 --> L2["强制策略锁: enforcePrivacyMasking = true + 严格内网 CIDR"]
```

#### RBAC 5 级角色权限矩阵

| 权限项 | `owner` | `admin` | `maintainer` | `developer` | `viewer` |
| :-- | :-- | :-- | :-- | :-- | :-- |
| `workspace:read`（查看租户、项目、看板与审计） | ✓ | ✓ | ✓ | ✓ | ✓ |
| `gateway:invoke`（调用 LLM 代理网关） | ✓ | ✓ | ✓ | ✓ | ✗ |
| `tasks:write`（新建任务、更新状态与发表评论） | ✓ | ✓ | ✓ | ✓ | ✗ |
| `projects:write`（创建项目、修改仓库与预算） | ✓ | ✓ | ✓ | ✗ | ✗ |
| `approvals:decide`（批准 / 打回 / 接管 HITL） | ✓ | ✓ | ✓ | ✗ | ✗ |
| `runtimes:manage`（注册、探活运行时与改写 Agent） | ✓ | ✓ | ✓ | ✗ | ✗ |
| `providers:manage`（接入供应商与维护密钥池） | ✓ | ✓ | ✗ | ✗ | ✗ |
| `remote:manage`（暴露模式、CIDR 与签发/吊销令牌） | ✓ | ✓ | ✗ | ✗ | ✗ |
| `security:manage`（租户策略、防脱敏锁定与成员权限） | ✓ | ✗ | ✗ | ✗ | ✗ |

---

### 5. 零信任远程访问与作用域令牌（Scoped Access Tokens）

1. **五种暴露模式（Exposure Modes）**：
   - `local-only`（默认）：仅监听 `127.0.0.1`
   - `lan-cidr`：受控局域网，绑定 `0.0.0.0` + 必须通过 CIDR 白名单 + 强制 Bearer Token
   - `tailscale`：通过 `tailscale serve --bg https+insecure://127.0.0.1:3425` 暴露到个人/团队 Tailnet
   - `cloudflare-tunnel`：通过 `cloudflared tunnel run` 零公网开端口映射并结合 Access 策略
   - `ssh-reverse`：通过 `ssh -N -R 127.0.0.1:3425:127.0.0.1:3425 bastion` 定向穿透至受控跳板机
2. **Scoped Token 安全设计**：
   - 令牌格式：`pica_tok_<48 hex chars>`；
   - **单次明文返回**：签发接口 `POST /api/tokens` 仅在响应体返回一次 `plainToken`，服务端将其 SHA-256 摘要存入 `~/.pica/secrets.json`（`0600`），`GET /api/state` 仅返回脱敏前缀 `prefix` 与作用域元数据；
   - **细粒度绑定**：绑定 `tenantId`、可选 `projectId`、预设 `role`、权限列表 `scopes`（`gateway:invoke` / `projects:read` / `projects:write` / `approvals:decide` / `runtimes:manage` / `admin`）、过期时间 `expiresAt` 与日预算上限 `dailyBudgetUsd`；
   - **即时吊销**：`DELETE /api/tokens/:id` 执行后下一个请求立即返回 `401 Unauthorized`。

---

## 三、REST API v2 与 CLI 扩展契约

### 1. 控制面新增端点

| 方法与路径 | 所需 RBAC 权限 | 说明 |
| :-- | :-- | :-- |
| `GET /api/audit` | `workspace:read` | 获取当前租户范围的零明文安全审计事件列表 |
| `POST /api/tenants` / `PATCH /api/tenants/:id` | `security:manage` | 创建新租户或更新租户安全基线策略 |
| `POST /api/tenants/switch` | `workspace:read` | 切换活跃租户、默认项目与（环回/管理员下）体验角色 |
| `PATCH /api/remote` | `remote:manage` | 更新远程暴露模式、CIDR 白名单与反代可信边界 |
| `POST /api/tokens` / `DELETE /api/tokens/:id` | `remote:manage` | 签发一次性 Scoped Token（返回单次 `plainToken`）或吊销令牌 |
| `POST /api/projects` / `PATCH /api/projects/:id` | `projects:write` | 创建项目或更新仓库绑定与日/月预算上限 |
| `POST /api/tasks` / `PATCH /api/tasks/:id` | `tasks:write` | 创建人机协作任务（高风险自动生成待审批项）或更新进度 |
| `POST /api/tasks/:id/comments` | `tasks:write` | 向任务时间线追加人类 / AI / 系统消息 |
| `POST /api/approvals/:id/decide` | `approvals:decide` | 执行 HITL 决策（`approve` / `reject` / `takeover`） |
| `POST /api/runtimes` / `PATCH /api/runtimes/:id` | `runtimes:manage` | 注册或启停多运行时节点 |
| `POST /api/runtimes/:id/probe` | `runtimes:manage` | 对目标运行时执行实时健康与延迟探测 |

### 2. CLI 新增子命令

```bash
pica tenant ls                                   # 列出全部租户及安全策略基线
pica project ls                                  # 列出项目、预算消耗与所属租户
pica runtime ls                                  # 查看多运行时网格节点状态与延迟
pica token ls                                    # 查看已签发的 Scoped Token 摘要与吊销状态
pica token create ci-bot --tenant=tenant-finsec --scopes=gateway:invoke,projects:read
pica token revoke <tokenId>                      # 立即吊销远程访问令牌
```

---

## 四、威胁模型与安全控制对照表

| 威胁场景 | 潜在风险 | Pica v2 落地方案（代码层面验证） |
| :-- | :-- | :-- |
| **外网伪造 `X-Forwarded-For` 绕过内网 CIDR 白名单** | 攻击者访问未受控控制面或代理 | 仅当 `tlsTerminatedByProxy === true` 且物理 TCP Socket 为 `127.0.0.1`/`::1` 时解析首跳，否则强制以物理对端 IP 为准，外网未授权 IP 直接 `403`。 |
| **合规租户脱敏防线被人为误关** | 高敏感数据随 Prompt 外泄至公网模型 | `tenant.securityPolicy.enforcePrivacyMasking === true` 时，`PATCH /api/masking` 尝试设为 `false` 返回 `403 pica_tenant_policy_locked`，且代理层强制开启脱敏。 |
| **跨租户密钥越权混用** | A 租户无授权调用 B 租户付费订阅密钥 | 开启 `isolateProviderSecrets` 的租户密钥仅读写 `${tenantId}:${providerId}`；若携带其他租户 Token 跨租户访问直接返回 `403 pica_tenant_mismatch`。 |
| **Agent 失控循环刷爆账单** | 单个任务在无人值守下产生巨额费用 | 每次请求前校验 `project` 与 `token` 预算及高风险 HITL 闸门，超额返回 `402 pica_budget_exceeded`。 |
| **令牌库泄露引发二次扩权** | 磁盘备份被窃取后重放完整 Token | `config.json` 仅存前缀，哈希（SHA-256）存于 `0600` 权限 `secrets.json`，且比对采用 `crypto.timingSafeEqual`。 |
