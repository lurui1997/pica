# 灵鹊 Pica v2 运维指南与 API / CLI 参考手册

> 本文档面向团队管理员、安全工程师与平台集成开发者，涵盖 **零信任远程接入配置、多租户安全基线管理、全量 REST API v2 契约、CLI 命令参考与本地存储/备份说明**。

---

## 一、快速启动与运行模式

### 1. 本机研发模式（默认最安全）

```bash
# 方式 A：一键安装全局 pica 命令
curl -fsSL https://raw.githubusercontent.com/lurui1997/pica/main/install.sh | sh

# 方式 B：源码启动
git clone https://github.com/lurui1997/pica.git && cd pica
npm install && npm run build && npm start
```

默认监听 **`http://127.0.0.1:3425`**（仅环回可见），同时托管 Web 控制台、Control Plane REST API 与四大 LLM 协议代理端点。

### 2. 零信任远程访问配置（团队 / 跨设备）

请勿直接将网关端口裸露到公网，推荐按以下三种受控方式之一暴露：

#### 方案 A：Tailscale Serve（推荐 · Tailnet mTLS + ACL）

```bash
# 1. 保持 Pica 仅监听本机 127.0.0.1:3425
pica start --port=3425

# 2. 通过 Tailscale Serve 暴露为 Tailnet HTTPS 域名
tailscale serve --bg https+insecure://127.0.0.1:3425
```

在 Web 控制台「远程访问与隧道」中切换为 **Tailscale Serve**：
- 自动启用 `requireBearerForRemote: true`（非环回请求必须带 `Authorization: Bearer pica_tok_...`）；
- 自动启用 `tlsTerminatedByProxy: true`（仅当物理 TCP 对端为 `127.0.0.1` 时信任反代传入的首跳 `X-Forwarded-For`）；
- 保留 `100.64.0.0/10`（Tailscale CGNAT 网段）与 `127.0.0.1/32` 在 CIDR 白名单内。

#### 方案 B：Cloudflare Tunnel（公网零开端口 + Access）

```bash
pica start --port=3425
cloudflared tunnel --url http://127.0.0.1:3425 run pica-zero-trust
```

#### 方案 C：受控局域网（0.0.0.0 + 严格 CIDR + Bearer）

```bash
PICA_LAN=1 pica start --port=3425 --lan
```

在「远程访问与隧道」中将 CIDR 白名单收敛至办公网段（如 `192.168.10.0/24`），并签发绑定租户与预算上限的 Scoped Token 分发给成员。

---

## 二、多租户安全基线与密钥隔离说明

| 安全策略开关 | 字段名 | 生效机制 |
| :-- | :-- | :-- |
| **强制隐私脱敏锁定** | `enforcePrivacyMasking` | 设为 `true` 时（如 `tenant-finsec`），`PATCH /api/masking` 试图关闭脱敏会直接返回 **`HTTP 403 pica_tenant_policy_locked`**；同时代理层 `server/proxy.ts` 强制开启深层脱敏。 |
| **独立密钥命名空间** | `isolateProviderSecrets` | 设为 `true` 时，供应商密钥严格从 `~/.pica/secrets.json` 的 `${tenantId}:${providerId}` 槽位读取，**严禁回退到默认/全局密钥池**，缺失即返回 `HTTP 401 pica_missing_provider_key`。 |
| **高风险 HITL 审批门** | `requireApprovalForHighRisk` | 设为 `true` 时，任何 `riskLevel: "high"` 任务创建后自动进入 `awaiting_approval` 并在 HITL 队列生成带 Diff 预览的待审单。 |
| **租户允许网段** | `allowedCidrs` | 与全局 `remoteAccess.allowedCidrs` 形成**双层交集校验**，任一不匹配即返回 `HTTP 403` 并写入安全审计。 |
| **日 / 月预算熔断** | `dailyBudgetUsd` / `monthlyBudgetUsd` | 代理转发前由 `evaluateProjectBudget` 实时判定，超限直接返回 **`HTTP 402 pica_budget_exceeded`**，绝不向外部计费上游转发请求。 |

---

## 三、请求上下文与认证请求头

向 Pica 发起网关调用或控制面 REST API 请求时支持以下标准请求头：

| Header | 说明 | 示例 |
| :-- | :-- | :-- |
| `Authorization` | 远程访问必需；也可使用 `x-pica-token` 或 `x-api-key` 传递 `pica_tok_...` | `Bearer pica_tok_84f1c9...` |
| `x-pica-tenant` | 指定目标租户 ID（若携带 Scoped Token，必须与令牌绑定租户一致，否则 `403`） | `tenant-finsec` |
| `x-pica-project` | 指定目标项目 ID（用于预算熔断与消费归集；若令牌已限定项目则须一致） | `proj-pica-core` |
| `x-pica-role` | 仅本机环回无令牌操作时用于切换 RBAC 角色体验；远程/令牌请求以令牌绑定角色为准 | `viewer` / `owner` |
| `x-pica-agent` | 显式声明调用方 Agent 标识，用于遥测归类 | `claude-code` |

---

## 四、REST API v2 全量接口参考

### 1. 多协议 LLM 代理数据面（需 `gateway:invoke` 权限与 Scope）

| 方法 | 路径 | 入口协议 | 说明 |
| :-- | :-- | :-- | :-- |
| `GET` | `/v1/models` | OpenAI 兼容 | 返回当前租户可见的路由组 (`group/*`) 与启用的上游模型列表 |
| `POST` | `/v1/chat/completions` | `openai-chat` | 支持 JSON 与 SSE 流式响应，自动脱敏/还原与跨协议翻译 |
| `POST` | `/v1/messages` | `anthropic-messages` | Claude Code 原生协议入口，支持跨协议调度至 OpenAI/DeepSeek/Gemini |
| `POST` | `/v1/responses` | `openai-responses` | Codex CLI 原生协议入口 |
| `POST` | `/v1beta/models/:model:generateContent` | `google-gemini` | Gemini CLI 原生协议入口（`:streamGenerateContent?alt=sse` 支持流式） |

代理响应头默认携带可观测字段：`x-pica-routed-model`、`x-pica-failover-count`、`x-pica-masked-count`、`x-pica-tenant`、`x-pica-project`。

### 2. 多租户、远程访问与安全治理控制面

| 方法 | 路径 | RBAC 权限 | Token Scope | 说明 |
| :-- | :-- | :-- | :-- | :-- |
| `GET` | `/api/health` | 公开 | — | 健康检查，返回 `version: "2.0.0"`、当前活跃租户与已配置供应商 |
| `GET` | `/api/state` | `workspace:read` | — | 获取租户脱敏视图全量状态（**永不返回明文 API Key 或 Token**） |
| `GET` | `/api/audit` | `workspace:read` | — | 获取零明文安全审计日志（支持 `?tenant=<id>` 过滤） |
| `POST` | `/api/tenants/switch` | `workspace:read` | 仅本机 | 切换活跃 `tenantId` / `projectId` / 体验 `role` |
| `POST` | `/api/tenants` | `security:manage` | `admin` | 创建新租户（`standard` 或 `regulated`） |
| `PATCH` | `/api/tenants/:id` | `security:manage` | `admin` | 更新租户安全基线策略或月度预算限额 |
| `PATCH` | `/api/remote` | `remote:manage` | `admin` | 修改暴露模式、反代边界与 CIDR 白名单 |
| `POST` | `/api/tokens` | `remote:manage` | `admin` | 签发 Scoped Token，响应体单次返回 `plainToken` |
| `DELETE` | `/api/tokens/:id` | `remote:manage` | `admin` | 立即吊销令牌，下一次调用即返回 `401` |

### 3. 项目管理、人机协作与多运行时控制面

| 方法 | 路径 | RBAC 权限 | Token Scope | 说明 |
| :-- | :-- | :-- | :-- | :-- |
| `POST` | `/api/projects` | `projects:write` | `projects:write` | 新建项目工作区并绑定仓库、路由池与日/月预算 |
| `PATCH` | `/api/projects/:id` | `projects:write` | `projects:write` | 修改预算上限、暂停/恢复项目熔断状态 |
| `POST` | `/api/tasks` | `tasks:write` | `projects:write` | 新建协作任务（高风险自动生成 HITL 审批请求） |
| `PATCH` | `/api/tasks/:id` | `tasks:write` | `projects:write` | 流转任务状态、更换负责运行时或人类负责人 |
| `POST` | `/api/tasks/:id/comments` | `tasks:write` | `projects:write` | 向任务时间线追加人类 / AI / 系统评论 |
| `POST` | `/api/approvals/:id/decide` | `approvals:decide` | `approvals:decide` | 裁决 HITL 审批单（`approve` / `reject` / `takeover`） |
| `POST` | `/api/runtimes` | `runtimes:manage` | `runtimes:manage` | 注册新运行时节点（CLI/ACP/Docker/Local LLM/Remote/MCP） |
| `PATCH` | `/api/runtimes/:id` | `runtimes:manage` | `runtimes:manage` | 更新运行时节点配置或状态 |
| `POST` | `/api/runtimes/:id/probe` | `runtimes:manage` | `runtimes:manage` | 对目标运行时发起实时健康与延迟探测 |

### 4. 模型供应、Agent 配置、脱敏与资料库控制面

| 方法 | 路径 | RBAC 权限 | 说明 |
| :-- | :-- | :-- | :-- |
| `POST` | `/api/agents/scan` | `runtimes:manage` | 扫描本机已安装的 Coding Agent CLI 与配置文件 |
| `GET` | `/api/agents/:id/diff` | `workspace:read` | 获取本机磁盘真实配置文件的外科手术式 Diff |
| `POST` | `/api/agents/:id/model` | `runtimes:manage` | 原子写入目标 Agent 模型并备份原文件 |
| `POST` | `/api/agents/:id/restore` | `runtimes:manage` | 从 `~/.pica/backups/` 恢复原生配置 |
| `POST` | `/api/agents/:id/effort` | `runtimes:manage` | 调整推理思考深度 (`off` / `low` / `medium` / `high`) |
| `POST` | `/api/profiles` & `/api/profiles/:id/apply` | `runtimes:manage` | 保存或一键应用全局模型方案 |
| `POST` / `PATCH` | `/api/providers` & `/api/providers/:id` | `providers:manage` | 接入或更新供应商与租户隔离密钥 |
| `POST` | `/api/providers/:id/test` | `providers:manage` | 实测上游供应商连通性与延迟 |
| `PATCH` | `/api/groups/:id` | `runtimes:manage` | 修改路由组策略或意图映射目标模型 |
| `PATCH` / `POST` | `/api/masking` & `/api/masking/test` | `security:manage` | 维护脱敏规则（受合规租户锁保护）或在线试算 |
| `PATCH` | `/api/middlewares/:id` | `runtimes:manage` | 启停或编辑网关中间件插件配置 |
| `PATCH` / `POST` | `/api/library` & `/api/library/sync` | `runtimes:manage` | 管理统一指令/MCP/技能并同步写入磁盘 |
| `PATCH` / `POST` | `/api/settings` & `/api/reset` | `workspace:read` / `security:manage` | 切换主题/货币/活跃项目，或重置演示数据 |

### 5. 规范安全错误码速查

| HTTP 状态码 | 错误类型 (`error` / `error.type`) | 触发原因 |
| :-- | :-- | :-- |
| `401` | `pica_remote_auth_required` / `pica_invalid_token` / `pica_token_revoked` / `pica_token_expired` | 远程未认证、令牌无效、已吊销或已过期 |
| `401` | `pica_missing_provider_key` | 当前租户命名空间未配置目标供应商密钥（隔离租户不回退默认密钥） |
| `402` | `pica_budget_exceeded` / `pica_token_budget_exceeded` | 项目日/月预算、租户月预算或令牌日预算耗尽，触发网关熔断 |
| `403` | `pica_rbac_denied` / `pica_scope_denied` | 当前 RBAC 角色或令牌 Scopes 权限不足 |
| `403` | `pica_tenant_mismatch` / `pica_project_mismatch` | Scoped Token 跨租户或跨项目越权访问 |
| `403` | `pica_cidr_denied` / `pica_tenant_cidr_denied` | 来源 IP 不在全局或租户允许的 CIDR 网段内 |
| `403` | `pica_tenant_policy_locked` | 强合规租户强制锁定隐私脱敏开启，禁止关闭 |
| `503` | `pica_privacy_blocked` | Prompt 命中 `block` 脱敏规则，已在本地中止且 0 字节外发 |

---

## 五、CLI 命令全量参考

```bash
# 网关与环境诊断
pica start [--port=3425] [--lan]
pica doctor

# 本机 Agent 与供应商管理
pica ls
pica quota
pica provider add <id> <apiKey> [--base-url=<url>]
pica <agent> <provider/model|group/id>
pica restore <agent>
pica use <focus|budget|max|offline>
pica sync

# Pica v2 多租户 · 项目 · 多运行时 · 作用域令牌
pica tenant ls
pica project ls
pica runtime ls
pica token ls
pica token create <name> [--tenant=<id>] [--project=<id>] [--role=<role>] [--scopes=gateway:invoke,projects:read]
pica token revoke <tokenId>
```

---

## 六、本地目录与持久化文件结构 (`~/.pica`)

| 路径 | 权限 | 存储内容 |
| :-- | :-- | :-- |
| `~/.pica/config.json` | `0644` | 租户、项目、任务、HITL 审批、多运行时节点、远程策略、供应商/路由配置与 Token 脱敏元数据（**绝不含明文密钥或 Token 哈希**） |
| `~/.pica/secrets.json` | `0600` | 租户隔离的上游 API Key（`${tenantId}:${providerId}`）与 Scoped Token SHA-256 哈希（`__token_hash__:${tokenId}`） |
| `~/.pica/telemetry.json` | `0644` | 每日 Token/缓存/费用历史、近期会话、脱敏观测日志与零明文安全审计事件 (`securityAudit`) |
| `~/.pica/backups/` | `0755` | 首次改写各本机 Agent 配置文件前的完整原始快照，支持 `pica restore <agent>` 无损回滚 |
