# 灵鹊 Pica — 所有 AI 套餐，一池通用

> 参考 [Magpie](https://github.com/yetone/magpie) 打造的开源 AI Coding Agent 模型调度、本地协议网关与隐私脱敏控制平台。  
> **宣纸 · 墨羽** 浅色 / **夜羽** 深色双主题 · **双模架构**：既支持 GitHub Pages 在线体验，也可在本地一键接管真实 Agent 流量与配置文件。

[![Deploy to GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-Live%20Demo-0f6d72?style=flat-square)](https://lurui1997.github.io/pica/)
[![License: MIT](https://img.shields.io/badge/License-MIT-171715?style=flat-square)](./LICENSE)

---

## 两种运行模式

| 模式 | 适用场景 | 实际能力 |
| :-- | :-- | :-- |
| **本地生产模式 (`npm start`)** | **日常真实主力开发** | 在 `http://127.0.0.1:3425` 运行真实 HTTP/SSE 反向代理网关与控制台：双向互转四大协议、真实读写 `~/.pica/secrets.json` (`0600`)、原子修改并备份 `~/.claude/settings.json` / `~/.codex/config.toml`、按 `Retry-After` 故障转移与流式脱敏还原、统计真实 Token 与花费。 |
| **GitHub Pages 在线模式** | **免安装浏览与工具使用** | 零后端即可直接运行：浏览器端实时本地脱敏/还原工具、四协议载荷与中间件翻译器、智能路由沙盒、原生 Agent/MCP 配置生成与 CLI 演练。 |

---

## 一键安装并接管你的 Coding Agents

### 方式一：终端一键安装（macOS / Linux）

```sh
curl -fsSL https://raw.githubusercontent.com/lurui1997/pica/main/install.sh | sh
```

安装完成后即可在任意目录使用全局 `pica` 命令（支持 `--uninstall` 卸载）：

```bash
# 1. 添加你的真实模型密钥（加密级 0600 权限保存在 ~/.pica/secrets.json）
pica provider add deepseek sk-你的真实Key
pica provider add kimi sk-你的KimiKey

# 2. 启动本地协议网关与 Web 控制台（127.0.0.1:3425）
pica start

# 3. 在另一个终端切换任意 Agent 使用的模型
pica claude deepseek/deepseek-v4-pro
pica codex group/coding-intent
```

### 方式二：手动克隆源码运行

```bash
git clone https://github.com/lurui1997/pica.git && cd pica
npm install && npm run build && npm start
```

打开 **`http://127.0.0.1:3425`**，侧边栏将自动显示 **`本地网关已直连`**，之后你在页面或 CLI 里的每一次切换都会实时原子写入本机配置并自动备份原文件（随时可用 `pica restore claude` 无损还原）。

---

## CLI 常用命令

```bash
pica doctor                           # 检查网关、密钥库与本机已安装的 Agent
pica ls                               # 查看本机 Agent、配置文件与当前调度模型
pica provider add <id> <key>          # 配置供应商 API Key（支持多 Key 轮询）
pica claude deepseek/deepseek-v4-pro  # 为 Claude Code 切换第三方模型
pica use budget                       # 一键切换全局方案并同步写入本机磁盘
pica sync                             # 同步统一资料库指令与 MCP（自动注入 DO_NOT_TRACK=1）
pica restore claude                   # 从 ~/.pica/backups 无损恢复原配置
```

或者通过环境变量直接让任意客户端接入网关：

```bash
export OPENAI_BASE_URL=http://127.0.0.1:3425/v1  OPENAI_API_KEY=pica
export ANTHROPIC_BASE_URL=http://127.0.0.1:3425    ANTHROPIC_API_KEY=pica
```

---

## 核心能力与架构

- **真实协议网关与流式 SSE 互转**（[server/translator.ts](./server/translator.ts)、[server/proxy.ts](./server/proxy.ts)）：原生双向互转 `Anthropic Messages` ↔ `OpenAI Responses` ↔ `OpenAI Chat` ↔ `Google Gemini`，保留流式增量、工具调用与思维链。
- **确定性本地隐私脱敏 & 跨分片流式还原**（[src/engine/masking.ts](./src/engine/masking.ts)、[server/streamUnmask.ts](./server/streamUnmask.ts)）：请求出境前替换 API Key、私钥、JWT、含 `@` 密码的数据库连接串、邮箱、Luhn 校验银行卡、手机号与身份证号；响应流中即使占位符被 TCP 分包切碎也能无感还原，提示词缓存与思考签名零破坏。
- **首字节前无感故障转移 & 五大路由策略**（[server/router.ts](./server/router.ts)）：支持 **按意图**（含工具续轮锁定，零重复分类开销）、**智能重置感知**、**按顺序**、**轮询**、**最少用量优先**；遇到上游 `429 Retry-After`、`402` 或 `5xx` 时在首个字节到达客户端前自动切换候选上游。
- **原子配置文件改写与备份**（[server/agentConfig.ts](./server/agentConfig.ts)、[server/librarySync.ts](./server/librarySync.ts)）：首次改动前自动备份原文件至 `~/.pica/backups/`，使用临时文件 + `renameSync` 原子写入，不破坏原有注释与格式。

---

## 运行全部测试

```bash
npm test
npm run typecheck
```

- `tests/engine.test.ts`：核心脱敏、Luhn 校验、意图分类、工具锁定、协议转换与 CLI 单元测试。
- `tests/gateway.integration.test.ts`：真实启动本地 Mock 上游 + Pica 网关服务器的端到端集成测试（跨协议转发、跨分片 SSE 流式还原、429 首字节前自动转移、503 隐私拦截、磁盘原子配置读写与备份恢复、`secrets.json` 0600 权限与零明文泄漏校验）。

---

## 致谢

灵感源自开源项目 [yetone/magpie](https://github.com/yetone/magpie) 的架构理念与产品细节。本项目为独立设计与实现的开源本地协议网关与控制平台，遵循 MIT 许可证。
