# 更新日志 (Changelog)

本项目遵循语义化版本规范，记录 **灵鹊 Pica** 从本地多协议模型网关演进为人机协作、多运行时与零信任多租户平台的关键里程碑。

---

## [2.2.0] - 2026-12-29

### 网关可观测与协议保真
- 新增统一请求轨迹 `GET /api/traces`，记录路由转移链、协议保真账本、缓存亲和、实测/估算用量与脱敏次数。
- 协议互转保留 thinking.signature、Gemini thoughtSignature、cache_control、prompt_cache_key、reasoning_effort=xhigh/max 与 Responses encrypted_content；跨协议 SSE 以状态机翻译流式工具调用。
- 默认按稳定键序归一化工具 schema，避免 MCP 键序抖动打穿 Prompt Cache；工具续轮在全部路由策略下锁定原模型。
- 同协议流式响应提取真实 usage，显式 `0` 缓存单价视为免费；上下文超长即使被上游包成 502 也返回 400 且不盲目转移。
- 控制台协议实验室、用量洞察与路由实验室接入同一套纯引擎模块，GitHub Pages 以交互演练方式运行真实代码。

## [2.1.0] - 2026-12-27

### 架构匠心重构（零外部依赖服务端模块化）
- **自研强类型 `MicroRouter` (`server/httpRouter.ts`)**：将原本 1,628 行的单体 `server/index.ts` 拆解为约 150 行清晰组合根 + 4 个领域路由模块（`server/routes/gatewayRoutes.ts`、`workspaceRoutes.ts`、`agentRoutes.ts`、`securityRoutes.ts`）。
- **声明式鉴权、请求边界与真实滑动窗口限流**：
  - 统一处理 4 MB 请求体上限保护（`HTTP 413`）、畸形 JSON 结构化报错（`HTTP 400`）、安全响应头（`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`）及顶层 `500` 异常边界。
  - 在 `server/security.ts` 中实现真实滑动窗口 RPM 限流器，针对 Scoped Token 强制执行 `remoteAccess.rateLimitRpm` 并返回标准 `HTTP 429 pica_rate_limited` + `Retry-After` 响应头。

### 审美与交互重构（Swiss-Japanese Atelier 6-Studio 体验）
- **6 大工作室信息架构 + 墨线 `StudioTabs`**：将碎片化导航聚合为 6 个静谧清晰的工作室（`协作工作台`、`运行时中心`、`模型与网关`、`安全与脱敏`、`远程接入`、`用量洞察`），保留产品入口与 3 步快速接入向导，支持 `1`–`6` 全局快捷键直达与 `⌘K` 深层子标签跳转。
- **减负 56px 顶栏与定制悬浮控件**：彻底移除原生 `<select>` 与拥挤按钮，将租户切换升级为侧边栏置顶定制浮层，顶栏精简为上下文面包屑 + RBAC 角色药丸浮层 + 菜单栏 + CLI + `⌘K` 搜索条。
- **人机协作工作台全面重构 (`WorkspaceView`)**：
  - 以带内联日/月预算进度条的 **项目丝带（Project Ribbon）** 取代冗余 KPI 墙；
  - 引入 Linear 风格的 **协作任务账本（Task Ledger）**（默认高密度列表 + 可横向呼吸滚动的看板视图切换）；
  - 新增右侧 **滑出式任务检视抽屉（Slide-Over Task Inspector）** 承载独立 Git Worktree 路径、状态切换与 Human ↔ AI 对话线程；
  - 在 **HITL 高风险审批门** 引入自动换行的语法着色 `DiffCodeBlock` 与全站统一的无障碍 `Modal` 原语。
- **构建优化**：通过 Vite `manualChunks` 拆分 `vendor-react` 与 `vendor-icons`，配合路由懒加载实现零体积告警构建。

---

## [2.0.1] - 2026-12-17

### 安全
- 收紧本地控制面 `/api/*`：去掉通配 CORS，环回连接只接受 `127.0.0.1` / `localhost` 的 Host，写操作强制 `Content-Type: application/json`，并拒绝跨站 Origin。`/v1/*` 模型代理仍对兼容客户端开放。

### 体验
- 1280–1600px 下把 HITL 面板放到看板下方，并给看板列设置最小宽度。
- 390px 视口消除横向溢出：顶栏动作收成图标，代码块与拓扑图在内部滚动。
- 在线演练模式增加可关闭的提示条与三步引导；非本机环境改为「本地运行指南」，不再直接请求 `127.0.0.1`。
- 十个视图同步到 URL hash，刷新、分享与浏览器前进后退保持当前视图。
- 视图标题统一到 v2「人机协作、多运行时调度与零信任协议网关」叙事；视图按需懒加载，字体只保留必要字重。

### 发布
- README 增加英文简介、同类项目对比与界面预览。补齐 Open Graph / Twitter 卡片。
- GitHub Pages 产物不再包含 `dist/server.mjs` 与 `dist/cli.mjs`，并发布 `/overview/`。

---

## [2.0.0] - 2026-12-15

### 新增核心能力
- **人机协作与项目管理 (`WorkspaceView` / `src/engine/collaboration.ts`)**：
  - 引入项目空间（`ProjectItem`），绑定代码仓库、默认分支、Worktree 路径、默认路由池与日/月 USD 预算上限，超额自动触发网关 `HTTP 402` 预算熔断。
  - 提供四列协作看板（Backlog / Running / HITL Gate / Done）、Human ↔ AI 双主体任务评论时间线，以及高风险任务自动挂起的 **HITL 审批门**（批准放行 / 打回修改 / 人工接管）。
- **多运行时统一网格 (`AgentsView` Runtime Mesh / `/api/runtimes/*`)**：
  - 扩展支持 **6 类运行时**：`local-cli`、`acp`、`docker-sandbox`、`local-llm`、`remote-node`、`mcp-host`。
  - 支持按类型筛选、注册新节点与服务端实时健康/延迟探活（`POST /api/runtimes/:id/probe`），同时完整保留本机 Coding CLI 原子改写与无损恢复。
- **零信任远程访问与 Scoped Token (`RemoteAccessView` / `server/security.ts`)**：
  - 支持 5 种暴露模式：`local-only`、`lan-cidr`、`tailscale`、`cloudflare-tunnel`、`ssh-reverse` 及一键启动命令生成。
  - 实现代理边界保护（仅在 `tlsTerminatedByProxy` 开启且物理对端为环回时信任首跳 `X-Forwarded-For`）+ IPv4/CIDR 白名单校验。
  - 实现 `pica_tok_...` 一次性明文签发、SHA-256 哈希落盘（`0600` `secrets.json`）、`crypto.timingSafeEqual` 校验与秒级吊销。
- **多租户隔离与 5 级 RBAC 安全治理 (`TenantsSecurityView` / `src/engine/rbac.ts`)**：
  - 支持 `Standard` 研发域与 `Regulated` 强合规域租户切换与创建，提供 `${tenantId}:${providerId}` 独立密钥命名空间隔离与强制隐私脱敏锁定（`HTTP 403 pica_tenant_policy_locked`）。
  - 实现 `owner / admin / maintainer / developer / viewer` 5 级权限矩阵，在前端演练与服务端 REST/网关接口双端强制校验，并记录零明文安全审计日志。
- **CLI v2 与技术文档体系**：
  - 新增 `pica tenant ls`、`pica project ls`、`pica runtime ls`、`pica token ls/create/revoke` 命令。
  - 新增开源生态调研报告 (`docs/OSS_RESEARCH.md`)、技术设计方案 (`docs/COLLABORATION_DESIGN.md`)、运维与 API 手册 (`docs/OPERATIONS_AND_API.md`) 并升级交互全景介绍页 (`docs/pica-overview.html`)。

### 质量保障
- 扩展单元测试（`tests/engine.test.ts`）与真实 HTTP 集成测试（`tests/gateway.integration.test.ts`），全面覆盖 RBAC `403`、Scoped Token 生命周期与 `401` 吊销、跨租户密钥隔离与强制脱敏锁、反代 CIDR 防护、项目预算 `402` 熔断及 HITL 审批审计。

---

## [1.0.0] - 2026-12-11

### 初始发布（Magpie 启发式本地协议网关与控制平台）
- **四协议双向无损互转**：原生支持 `Anthropic Messages` ↔ `OpenAI Responses` ↔ `OpenAI Chat` ↔ `Google Gemini` 的 JSON 与 SSE 流式互转。
- **本地确定性隐私脱敏与跨分片还原**：覆盖 API Key、PEM 私钥、JWT、含 `@` 密码的数据库 URL、邮箱、Luhn 银行卡与手机号/证件号，`StreamUnmasker` 支持跨 TCP 分片还原。
- **五大智能路由与容灾策略**：按意图（含同轮工具调用锁定）、智能重置感知、顺序故障转移、轮询与最少用量优先，支持上游 `429 Retry-After` / `402` / `5xx` 首字节前自动转移。
- **原子配置文件改写与统一资料库同步**：无损修改 JSON / TOML / YAML 配置文件并自动备份至 `~/.pica/backups/`，统一同步指令与 `mcpServers`（自动注入 `DO_NOT_TRACK=1`）。
- **双模交付**：提供纯 Node.js 22 零外部依赖单文件 CLI (`dist/cli.mjs`)、一键安装脚本 (`install.sh`) 与 GitHub Pages 在线演练站。
