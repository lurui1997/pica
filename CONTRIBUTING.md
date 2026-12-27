# 参与贡献 / Contributing

感谢你愿意改进灵鹊 Pica。下面的步骤都来自仓库现有脚本，可以直接运行。

## 本地开发

需要 Node.js 18+ 与 git。

```bash
git clone https://github.com/lurui1997/pica.git
cd pica
npm ci
npm run build
npm start          # http://127.0.0.1:3425
```

开发前端时可以另开一个终端运行 `npm run dev`（Vite）。

如果本机已经有 Pica 在使用 `~/.pica`，可以换一个临时目录和端口，避免改到真实配置：

```bash
PICA_HOME=/tmp/pica-dev PICA_PORT=4000 npm start
```

## 提交前检查

```bash
npm run typecheck
npm test
npm run build
```

`npm test` 依次运行 `tests/engine.test.ts`、`tests/surface.test.ts` 和 `tests/gateway.integration.test.ts`。集成测试会启动真实的本地 HTTP 服务。

## 提交约定

1. 从 `main` 新建分支，一个 PR 只做一件事。
2. 修复缺陷或新增行为时，请在 `tests/` 里补上对应断言。
3. 提交信息使用 `git commit -s`，附上 `Signed-off-by`。
4. 不要提交 `~/.pica/secrets.json`、API Key、`pica_tok_` 令牌或任何真实凭证。
5. PR 描述里写清楚改了什么、怎么验证的。

## English summary

- Requires Node.js 18+. Run `npm ci`, then `npm run build && npm start`.
- Before opening a PR, run `npm run typecheck`, `npm test`, and `npm run build`.
- Keep each PR focused, add tests for behavior changes, and sign commits with `git commit -s`.
- Never commit secrets or scoped tokens.
