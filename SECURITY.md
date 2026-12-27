# 安全策略 / Security Policy

## 支持的版本

| 版本 | 是否支持 |
| :-- | :-- |
| 2.0.x | 是 |
| 1.x | 否 |

## 报告漏洞

请不要在公开 Issue、PR 或讨论里披露漏洞细节、API Key 或 `pica_tok_` 令牌。

请通过仓库所有者 [@lurui1997](https://github.com/lurui1997) 的 GitHub 主页上公开的联系方式私下联系，并附上：

- 受影响的版本或提交
- 复现步骤
- 影响范围（例如是否能绕过远程鉴权、CIDR、RBAC 或跨站防护）

## 部署时的安全默认值

以下行为以当前源码为准：

- 默认只监听 `127.0.0.1:3425`。`--lan` 或 `PICA_LAN=1` 会改为监听 `0.0.0.0`，请同时收紧 CIDR 白名单并要求作用域令牌。
- 上游密钥和 Scoped Token 的 SHA-256 哈希保存在 `~/.pica/secrets.json`，权限为 `0600`。
- `pica_tok_` 令牌明文只在签发时显示一次，可以随时用 `pica token revoke <tokenId>` 吊销。
- 控制面 `/api/*` 会拒绝跨站 Origin、非 JSON 写请求，以及 Host 不是本机地址的环回连接。
- 不要把网关端口直接暴露到公网。远程访问建议走 Tailscale、Cloudflare Tunnel 或 SSH 隧道，参见 [运维与 API 手册](./docs/OPERATIONS_AND_API.md)。

## English summary

Please do not disclose vulnerabilities, API keys, or `pica_tok_` tokens in public issues. Contact the maintainer privately via the contact details on the [@lurui1997](https://github.com/lurui1997) GitHub profile. By default Pica listens only on `127.0.0.1`; do not expose the port directly to the public internet.
