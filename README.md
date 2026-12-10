# 灵鹊 Pica — 所有 AI 套餐，一池通用

> 参考 [Magpie](https://github.com/yetone/magpie) 打造的开源 AI Coding Agent 模型调度、本地协议网关与隐私脱敏控制平台。  
> **宣纸 · 墨羽** 浅色 / **夜羽** 深色双主题 · 零框架冗余 · 支持开箱即用的 GitHub Pages 静态交互控制台与本地 Node.js 协议网关。

[![Deploy to GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-Live%20Demo-0f6d72?style=flat-square)](https://lurui1997.github.io/pica/)
[![License: MIT](https://img.shields.io/badge/License-MIT-171715?style=flat-square)](./LICENSE)

---

## 核心能力

| 模块 | 能力亮点 |
| :-- | :-- |
| **Agent 控制中心 & 菜单栏** | 统一纳管 Claude Code、Codex CLI、Gemini CLI、OpenCode、Cursor CLI、Copilot CLI、Goose、Cline、Zed、Antigravity CLI 等 10+ 编程智能体；支持全局方案（专注 / 省钱 / 旗舰 / 离线）一键切换、推理强度调节、macOS 菜单栏快速切换面板，以及保留注释与缩进的**外科手术式配置 Diff 预览**。 |
| **套餐与供应商池** | 汇集 Claude Max、ChatGPT Pro、GitHub Copilot、Google Gemini 订阅套餐（含额度窗口进度与重置倒计时）以及 DeepSeek、Kimi、智谱 GLM、百炼 Qwen、火山方舟、Ollama 等 API / 本机节点；支持模拟 429 限流与余额耗尽及 `pica://` 深度链接一键导入。 |
| **智能路由实验室** | 完整实现 **按意图 (By Intent)**、**智能重置感知 (Reset-Aware)**、**按顺序故障转移 (Order)**、**轮询 (Round-Robin)** 与 **最少用量 (Least Used)** 五大策略；内置可视化 SVG 路由沙盒，实时演示意图分类、工具调用续轮锁定与首字节前 429 无感故障转移。 |
| **本地隐私脱敏引擎** | 真实浏览器端 + 网关端确定性脱敏与流式还原引擎，覆盖 API Keys、PEM 私钥、JWT、数据库连接串、邮箱（自动跳过 `example.com`）、Luhn 校验银行卡、中国大陆手机号与身份证号、自定义词典与 `Never Mask` 白名单；同一值恒定占位符，**零破坏提示词缓存与思考签名**，原值永不落盘。 |
| **协议网关与中间件** | 实时演示 `Anthropic Messages` ↔ `OpenAI Responses` ↔ `OpenAI Chat` ↔ `Google Gemini` 四大协议双向互转，并支持实时编辑与运行 `model-map`、`param-override`、`system-prompt`、`think-tags`、`word-guard` 网关中间件。 |
| **用量洞察与统一资料库** | 7 日 Token 与缓存命中趋势图、USD / CNY 计费切换、重置窗口余量提醒、会话上下文窗口占用成分分析；以及「只写一次，同步所有 Agent」的全局指令、MCP 服务器（自动注入 `DO_NOT_TRACK=1`）与技能库。 |
| **内置 CLI 终端 & `⌘K` 命令面板** | 支持 `pica ls`、`pica quota`、`pica codex deepseek/deepseek-v4-pro`、`pica use budget`、`pica mask test ...` 等命令，与图形界面状态实时双向同步。 |

---

## 本地运行

```bash
# 安装依赖
npm install

# 运行核心引擎单测（脱敏 / 路由 / 协议互转 / Diff / CLI）
npm run test:engine

# 启动前端控制平台（默认 http://localhost:5173）
npm run dev

# 可选：启动本地 Node.js 协议网关（127.0.0.1:3425）
npm run gateway
```

---

## 部署到 GitHub Pages

仓库已内置 [`.github/workflows/deploy-pages.yml`](./.github/workflows/deploy-pages.yml)：

1. 推送代码到 GitHub 仓库的 `main` 分支；
2. 在仓库 **Settings → Pages → Build and deployment** 中选择 **GitHub Actions**；
3. Action 将自动执行引擎测试、以 `GITHUB_PAGES=true` 构建生产包并发布到 `https://<your-username>.github.io/pica/`。

---

## 致谢

灵感源自开源项目 [yetone/magpie](https://github.com/yetone/magpie) 的架构理念与产品细节。本项目为独立设计与实现的开源 Web 控制平台与本地协议网关，遵循 MIT 许可证。
