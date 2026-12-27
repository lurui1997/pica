# 灵鹊 Pica v2 — 人机协作、多运行时调度与零信任协议网关平台

> 参考 [Magpie](https://github.com/yetone/magpie)、[Vibe Kanban](https://github.com/BloopAI/vibe-kanban)、[OpenHands](https://github.com/OpenHands/openhands)、[ACP](https://github.com/agentclientprotocol/agent-client-protocol) 与 [Bifrost](https://github.com/maximhq/bifrost) 架构理念打造的开源人机协作与多租户 AI 基础设施平台。  
> **宣纸 · 墨羽** 浅色 / **夜羽** 深色双主题 · **双模架构**：既支持 GitHub Pages 在线体验，也可在本地一键接管真实 Agent 流量、多运行时节点与安全审计。

[![Version](https://img.shields.io/badge/Version-2.0.0-1e7a52?style=flat-square)](./CHANGELOG.md)
[![Deploy to GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-Live%20Demo-0f6d72?style=flat-square)](https://lurui1997.github.io/pica/)
[![License: MIT](https://img.shields.io/badge/License-MIT-171715?style=flat-square)](./LICENSE)

---

## 文档导航

| 文档 | 内容摘要 | 适用读者 |
| :-- | :-- | :-- |
| **[开源生态调研报告 (`docs/OSS_RESEARCH.md`)](./docs/OSS_RESEARCH.md)** | 对比 Vibe Kanban、OpenHands、ACP、Coder、Magpie、LiteLLM/Bifrost、Portkey 与 Agent Router 的 7 维度能力矩阵与安全教训 | 架构师、技术选型 |
| **[技术设计方案 (`docs/COLLABORATION_DESIGN.md`)](./docs/COLLABORATION_DESIGN.md)** | 五层双模架构图、HITL 审批时序图、多运行时网格、5 级 RBAC 矩阵、数据隔离模型与威胁模型（含 Mermaid 图） | 核心研发、安全评审 |
| **[运维指南与 API / CLI 手册 (`docs/OPERATIONS_AND_API.md`)](./docs/OPERATIONS_AND_API.md)** | Tailscale / Cloudflare / SSH 零信任远程部署、多租户基线策略、全量 REST API v2 契约、错误码速查与 CLI 参考 | 运维、平台集成、开发者 |
| **[交互式全景架构页 (`docs/pica-overview.html`)](./docs/pica-overview.html)** | 可本地浏览器打开的交互式 SVG 业务流程图（4 场景切换）与五层技术架构图 | 汇报展示、快速上手 |
| **[版本更新日志 (`CHANGELOG.md`)](./CHANGELOG.md)** | Pica v1.0.0 → v2.0.0 功能演进与安全强化记录 | 所有用户 |

---

## 平台五大能力支柱

1. **人机协作看板与 HITL 审批门 (`协作与项目`)**
   - 以 **Tenant → Project → CollabTask（Worktree / 分支绑定）→ HITL Approval Gate** 为核心研发工作流。
   - 支持高风险动作（`git push`、生产库迁移、高危 Shell、密钥访问、预算放行）自动挂起审批、Diff 审阅、人类 **批准放行 / 打回修改 / 人工接管** 以及 Human ↔ AI 双主体任务时间线。
2. **多运行时统一网格 (`多运行时与 Agent`)**
   - 统管 **6 类运行时**：本机 Coding CLI（Claude Code / Codex / Gemini CLI / OpenCode 等，保持无损原子配置改写）、ACP 标准服务器、Docker Worktree 沙盒、本机推理引擎（Ollama / LM Studio）、远程 SSH/Tunnel GPU 节点与 MCP Tool Host。
   - 支持实时端到端延迟探测（Probe）与并发槽位监控。
3. **项目级预算熔断与路由绑定 (`项目管理`)**
   - 每个项目绑定代码仓库、默认分支、默认路由组、规范资料库与日/月 USD 预算上限；超额时在网关层面直接触发 `HTTP 402 pica_budget_exceeded` 熔断止损。
4. **零信任远程访问与作用域令牌 (`远程访问与隧道`)**
   - 内置 5 种暴露模式：`仅本机 127.0.0.1`、`受控局域网 CIDR`、`Tailscale Serve`、`Cloudflare Tunnel`、`SSH 反向隧道`。
   - 签发绑定租户/项目、细粒度 Scopes、RBAC 角色与日预算上限的 `pica_tok_...` **作用域令牌**（创建时单次展示明文，服务端以 SHA-256 哈希存于 `0600` 权限 `~/.pica/secrets.json`，使用 `crypto.timingSafeEqual` 校验，支持秒级吊销）。
5. **多租户隔离与 RBAC 安全治理 (`多租户与安全`)**
   - 支持 `Standard` 研发域与 `Regulated` 强合规域切换与创建：跨租户密钥严格隔离（`${tenantId}:${providerId}`）、**强合规租户可强制锁定隐私脱敏防关闭（`403 pica_tenant_policy_locked`）**、5 级 RBAC 矩阵（`owner` / `admin` / `maintainer` / `developer` / `viewer`）与零明文安全审计日志。

---

## 两种运行模式

| 模式 | 适用场景 | 实际能力 |
| :-- | :-- | :-- |
| **本地生产模式 (`npm start`)** | **日常真实研发与团队网关** | 在 `http://127.0.0.1:3425` 运行真实 HTTP/SSE 反向代理网关与控制台：双向互转四大协议、租户隔离存储 `~/.pica/secrets.json` (`0600`)、原子改写并备份 CLI 配置、执行 RBAC / CIDR / Scoped Token / 预算熔断 / HITL 审批与实时运行时探测。 |
| **GitHub Pages 在线模式** | **免安装浏览与交互演练** | 零后端即可直接运行：交互式人机协作看板与 HITL 审批、RBAC 角色视角切换体验、多运行时网格管理、作用域令牌生成、浏览器端实时隐私脱敏与四协议翻译器。 |

---

## 快速安装与使用

### 方式一：终端一键安装（macOS / Linux）

```sh
curl -fsSL https://raw.githubusercontent.com/lurui1997/pica/main/install.sh | sh
```

### 方式二：手动克隆源码运行

```bash
git clone https://github.com/lurui1997/pica.git && cd pica
npm install && npm run build && npm start
```

打开 **`http://127.0.0.1:3425`** 即可接入控制台（侧边栏显示 **`本地网关已直连 · v2.0`**）。

### 零信任远程访问快速示例（Tailscale + Scoped Token）

```bash
# 1. 为 CI 或远程开发机签发绑定租户与预算的作用域令牌（明文仅输出一次）
pica token create remote-dev --tenant=tenant-finsec --scopes=gateway:invoke,projects:read

# 2. 通过 Tailscale Serve 安全暴露本机网关（无需开放公网端口）
tailscale serve --bg https+insecure://127.0.0.1:3425

# 3. 在远端机器上使用 Scoped Token 调用任意兼容 OpenAI / Anthropic 的客户端
export OPENAI_BASE_URL=https://pica-gw.tailnet.ts.net/v1
export OPENAI_API_KEY=pica_tok_你的作用域令牌
```

> 更多零信任暴露方案（Cloudflare Tunnel / SSH 反向隧道 / CIDR 白名单）与全量接口契约请查阅 **[运维指南与 API / CLI 手册](./docs/OPERATIONS_AND_API.md)**。

---

## 项目目录结构

```text
pica/
├── docs/                           # 技术调研、架构设计、运维 API 手册与交互全景页
│   ├── OSS_RESEARCH.md             # 2025–2026 开源生态调研报告
│   ├── COLLABORATION_DESIGN.md     # Pica v2 架构、时序图、RBAC 与威胁模型设计
│   ├── OPERATIONS_AND_API.md       # 零信任运维指南、REST API v2 与 CLI 全量参考
│   └── pica-overview.html          # 可离线交互的业务流程图与技术架构图总览页
├── server/                         # 纯 Node.js 22 零外部依赖服务端与 CLI
│   ├── httpRouter.ts               # 零依赖强类型 MicroRouter（声明式鉴权、4MB 请求体保护、安全响应头与错误边界）
│   ├── security.ts                 # CIDR、反代边界、SHA-256 Scoped Token、滑动窗口 RPM 限流 (429) 与 RBAC 鉴权
│   ├── routes/                     # 领域解耦路由模块（gatewayRoutes / workspaceRoutes / agentRoutes / securityRoutes）
│   ├── index.ts                    # 轻量组合根（路由注册 + 静态托管）
│   ├── proxy.ts                    # 预算熔断、合规脱敏锁、中间件与 429 首字节前转移
│   ├── translator.ts               # Anthropic / Responses / Chat / Gemini 双向互转
│   ├── router.ts                   # 5 策略智能路由与工具轮次锁定
│   ├── streamUnmask.ts             # 深层递归脱敏与跨 TCP 分片 SSE 还原
│   ├── storage.ts                  # 租户隔离密钥库 (0600)、遥测与安全审计落盘
│   ├── agentConfig.ts              # 原子改写本机 CLI 配置与首次自动备份
│   ├── librarySync.ts              # 统一指令与 MCP 托管块同步 (DO_NOT_TRACK=1)
│   └── cli.ts                      # 全局 pica CLI 命令入口
├── src/                            # React 19 + TypeScript + Vanilla CSS 双模控制台（6-Studio Atelier 体系）
│   ├── engine/                     # 前后端同构纯引擎（rbac / collaboration / masking / routing / protocol）
│   ├── components/ui/              # 可复用基础原语（Modal / StudioTabs / DiffCodeBlock）
│   ├── components/views/           # 6 大工作室聚合视图（协作工作台 / 运行时中心 / 模型与网关 / 安全与脱敏 / 远程接入 / 用量洞察）
│   ├── store/usePicaStore.ts       # 本地网关直连 / 离线演练双模状态管理
│   └── services/api.ts             # 带租户/项目/角色上下文头的 REST API 客户端
├── tests/                          # 单元测试与端到端真实 HTTP 网关集成测试
│   ├── engine.test.ts
│   └── gateway.integration.test.ts
├── bin/pica.mjs & install.sh       # 全局可执行入口与一键安装/卸载脚本
└── CHANGELOG.md                    # 版本演进日志
```

---

## CLI 常用命令

```bash
pica doctor                           # 检查网关、密钥库与本机已安装 Agent
pica ls                               # 查看本机 Agent、配置文件与当前调度模型
pica provider add <id> <key>          # 配置供应商 API Key（0600 安全存储）
pica claude deepseek/deepseek-v4-pro  # 为 Claude Code 切换第三方模型
pica use budget                       # 一键切换全局方案并同步写入本机磁盘
pica sync                             # 同步统一资料库指令与 MCP（DO_NOT_TRACK=1）
pica restore claude                   # 从 ~/.pica/backups 无损恢复原配置

# Pica v2 多租户 · 项目 · 运行时 · 远程令牌管理
pica tenant ls                        # 查看全部租户与安全基线策略
pica project ls                       # 查看所有项目与日/月预算消耗
pica runtime ls                       # 查看六类多运行时网格节点与延迟
pica token ls                         # 查看 Scoped Token 列表与状态
pica token create ci-bot --tenant=tenant-finsec --scopes=gateway:invoke,projects:read
pica token revoke <tokenId>           # 立即吊销远程访问令牌
```

---

## 运行自动化测试

```bash
npm test
npm run typecheck
npm run build
```

- `tests/engine.test.ts`：脱敏引擎、Luhn 校验、意图分类、协议互转、5 级 RBAC 矩阵、IPv4 CIDR 掩码匹配、预算熔断及 HITL 审批状态机单测。
- `tests/gateway.integration.test.ts`：真实启动本地 Mock 上游 + Pica 网关服务器的端到端集成测试（跨协议流式还原、429 转移、503 拦截、磁盘原子改写、**RBAC `403` 拦阻、Scoped Token 签发/鉴权/吊销 `401`、跨租户密钥隔离与合规脱敏锁定 `403`、反代 CIDR 防护、项目预算 `402` 熔断与 HITL 审批审计**）。

---

## 致谢

灵感源自开源项目 [yetone/magpie](https://github.com/yetone/magpie)、[BloopAI/vibe-kanban](https://github.com/BloopAI/vibe-kanban)、[OpenHands](https://github.com/OpenHands/openhands)、[ACP](https://github.com/agentclientprotocol/agent-client-protocol) 与 [Bifrost](https://github.com/maximhq/bifrost)。本项目为独立设计与实现的开源平台，遵循 MIT 许可证。
