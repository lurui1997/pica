# Pica (灵鹊)

**A local-first protocol gateway and human-in-the-loop console for AI coding agents: four-protocol translation, on-device privacy masking, scoped access tokens, and an approval board, all running on your own machine.**

[中文](./README.md) · [Live demo](https://lurui1997.github.io/pica/) · [Architecture overview](https://lurui1997.github.io/pica/overview/) · [Changelog](./CHANGELOG.md)

[![Version](https://img.shields.io/badge/Version-2.0.1-1e7a52?style=flat-square)](./CHANGELOG.md)
[![Live Demo](https://img.shields.io/badge/GitHub%20Pages-Live%20Demo-0f6d72?style=flat-square)](https://lurui1997.github.io/pica/)
[![License: MIT](https://img.shields.io/badge/License-MIT-171715?style=flat-square)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-3c873a?style=flat-square)](./install.sh)
[![TypeScript](https://img.shields.io/badge/TypeScript-React%2019-3178c6?style=flat-square)](./package.json)

Claude Code speaks Anthropic Messages, Codex speaks OpenAI Responses, and Gemini CLI uses its own format. Pica starts one local gateway on `127.0.0.1:3425`. Each client connects with its native protocol, and the gateway translates the request into whatever protocol the upstream provider expects. Before a request leaves the machine, Pica applies deterministic privacy masking. Provider keys stay in `~/.pica/secrets.json` (`0600`). The same process serves a web console with a project board, a HITL approval queue, multi-tenant RBAC, and remote-access token management.

## Screenshots

Light ("宣纸") and dark ("夜羽") themes of the same console. Both screenshots show the GitHub Pages demo mode, where data stays in the browser.

| Light | Dark |
| :-- | :-- |
| ![Pica light console](./docs/preview-light.png) | ![Pica dark console](./docs/preview-dark.png) |

## Quick start

Requires Node.js 18+ and git.

Install on macOS / Linux (clones into `~/.pica/app`, builds, and links `pica` into `~/.local/bin`):

```sh
curl -fsSL https://raw.githubusercontent.com/lurui1997/pica/main/install.sh | sh
pica start
```

Or run from source:

```bash
git clone https://github.com/lurui1997/pica.git && cd pica
npm install && npm run build && npm start
```

Open **`http://127.0.0.1:3425`**. Then point a client at the local gateway:

```bash
# Claude Code (Anthropic Messages entry point, without /v1)
export ANTHROPIC_BASE_URL=http://127.0.0.1:3425
export ANTHROPIC_API_KEY=pica

# OpenAI-compatible clients
export OPENAI_BASE_URL=http://127.0.0.1:3425/v1
export OPENAI_API_KEY=pica

curl -sS http://127.0.0.1:3425/api/health
curl -sS http://127.0.0.1:3425/v1/models
```

Store real upstream keys once with `pica provider add <id> <key>`. Clients do not need the provider key.

To look around first, open [lurui1997.github.io/pica](https://lurui1997.github.io/pica/). The hosted demo runs the board, masking, and protocol translation in your browser.

## Architecture

```mermaid
flowchart LR
    subgraph Clients["Coding agents / clients"]
        CC["Claude Code<br/>Anthropic Messages"]
        CX["Codex CLI<br/>OpenAI Responses"]
        OA["OpenAI-compatible client<br/>Chat Completions"]
        GM["Gemini CLI<br/>generateContent"]
    end

    subgraph Pica["Pica local process · 127.0.0.1:3425"]
        UI["React console + pica CLI<br/>board · HITL approvals · tenants · tokens"]
        SEC["Access checks<br/>CIDR · scoped token · RBAC · cross-site Origin denied"]
        MASK["Privacy masking<br/>placeholders · cross-chunk response unmasking"]
        ROUTE["Routing and failover<br/>intent / smart / order / round-robin / least-used<br/>429 · 402 · 5xx before first byte"]
        TRANS["Protocol translation"]
        BUDGET["Project / tenant / token budgets<br/>402 when exceeded"]
        STORE[("~/.pica<br/>config.json · secrets.json (0600)")]
    end

    subgraph Up["Upstreams"]
        CLOUD["Cloud providers"]
        LOCAL["Local inference, e.g. Ollama"]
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

## Features

| Feature | What it actually does | Source |
| :-- | :-- | :-- |
| Four-protocol translation | Entry points `/v1/messages`, `/v1/responses`, `/v1/chat/completions`, and `/v1beta/models/:model:generateContent`. JSON and SSE streams can be translated to a different upstream protocol. | `server/translator.ts` |
| Routing and failover | Five strategies: intent, smart, order, round-robin, least-used. Upstream `429`, `402`, and `5xx` responses move to the next candidate before the first byte is sent to the client. | `server/router.ts` |
| Local privacy masking | Rules for API keys, PEM private keys, JWTs, database URLs with passwords, emails, Luhn-valid bank cards, phone and ID numbers, and more. A `block` rule stops the request locally with `503`. `StreamUnmasker` restores placeholders in streamed responses across chunks. | `src/engine/masking.ts`, `server/streamUnmask.ts` |
| Agent config rewriting | Scans config files of 10 coding agents (JSON / TOML / YAML), backs them up to `~/.pica/backups/`, and rewrites the model atomically. `pica restore <agent>` rolls back. | `server/agentConfig.ts` |
| Budget cutoff | Project daily/monthly budgets, tenant monthly budgets, and token daily budgets are checked before forwarding. Over budget returns `402`. | `server/proxy.ts` |
| Zero-trust remote access | Listens on `127.0.0.1` by default. Five exposure modes: local-only, lan-cidr, tailscale, cloudflare-tunnel, ssh-reverse. CIDR allowlists. `pica_tok_` tokens are shown once and stored as SHA-256 hashes. | `server/security.ts` |
| Control-plane hardening | `/api/*` rejects cross-site Origins, non-JSON writes, and loopback requests whose Host header is not local. | `server/security.ts` |
| Multi-tenant RBAC | Standard and regulated tenants. A regulated tenant can lock masking on. Five roles (`owner / admin / maintainer / developer / viewer`) are enforced on the server. | `src/engine/rbac.ts` |
| Collaboration board and HITL | Projects, a task board, and an approval queue. When a tenant enables `requireApprovalForHighRisk`, a new high-risk task starts in `awaiting_approval`, and a human can approve, reject, or take it over. | `src/engine/collaboration.ts` |
| Runtime registry and probes | Registers six runtime kinds (`local-cli`, `acp`, `docker-sandbox`, `local-llm`, `remote-node`, `mcp-host`) and probes them. HTTP(S) endpoints are actually requested; other endpoints only refresh the recorded status. | `server/index.ts` |

Scope notes: the board and HITL approvals manage tasks and approval records inside Pica. The model proxy (`/v1/*`) does not hold requests because an approval is pending. The runtime mesh registers, assigns, and probes runtimes; it does not start Docker containers or agent processes for you.

## Two ways to run it

| Mode | When | What you get |
| :-- | :-- | :-- |
| **Local (`npm start` / `pica start`)** | Daily use | Real proxying, key store, config rewriting, RBAC, budgets, and probes on `http://127.0.0.1:3425` |
| **GitHub Pages** | A first look | Board, approvals, masking, and protocol translation in the browser, without touching your local ports |

## Use cases

- **One key store, many clients.** Point Claude Code, Codex, and OpenAI-compatible tools at `127.0.0.1:3425`, and configure each upstream key once.
- **Use one vendor's client with another vendor's model.** The client sends its native protocol; the gateway translates it for the upstream.
- **Keep sensitive strings on the machine.** Secrets and personal data are replaced with placeholders before forwarding and restored in the response.
- **Give a teammate or another device a controlled entry point.** Expose through Tailscale, Cloudflare Tunnel, or an SSH tunnel, with CIDR checks and revocable scoped tokens.
- **Cap spend.** Set budgets per project, tenant, or token; the gateway returns `402` when a budget is exhausted.

## How it compares

Summarized from [the ecosystem research notes](./docs/OSS_RESEARCH.md). This is a positioning comparison, not a benchmark.

|  | **Pica** | LiteLLM | Bifrost | CC Switch | Vibe Kanban |
| :-- | :-- | :-- | :-- | :-- | :-- |
| Collaboration board and HITL approvals | Projects, task board, approval queue | No | No | No | Board and worktrees are the core |
| Runtime registry (CLI / ACP / Docker / local inference / remote / MCP) | Six kinds, with probes | Inference endpoints | Inference endpoints | Switches provider config of local CLIs | Local CLIs + worktrees |
| Four-protocol translation and 429 failover | Built in | Mostly OpenAI-compatible | High-performance unified entry | No protocol translation | Left to each CLI |
| Local deterministic masking, lockable per regulated tenant | Built in | External guardrails | External guardrails | No | No |
| Scoped tokens, CIDR, tunnels | Five exposure modes, revocable | Virtual keys / budgets | Virtual keys / budgets | No | No |
| Delivery | Node 18+ local process + GitHub Pages demo | Python and a database | Go service | Desktop config switcher | Rust binary |

## Remote access example

```bash
pica token create remote-dev --tenant=tenant-finsec --scopes=gateway:invoke,projects:read
tailscale serve --bg https+insecure://127.0.0.1:3425
export OPENAI_BASE_URL=https://pica-gw.tailnet.ts.net/v1
export OPENAI_API_KEY=pica_tok_your_scoped_token
```

The control plane (`/api/*`) rejects browser requests from other sites and loopback connections whose Host header pretends to be a public domain. The model proxy (`/v1/*`) stays available to compatible clients, and remote calls must carry a scoped token. See the operations guide for details.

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

## Configuration

Pica does not read `.env` files. It recognizes a few environment variables:

| Variable | Default | Purpose |
| :-- | :-- | :-- |
| `PICA_PORT` | `3425` | Listen port |
| `PICA_LAN` | unset | Set to `1` to listen on `0.0.0.0` |
| `PICA_HOME` | `~/.pica` | Config, secret store, and backups |
| `PICA_USER_HOME` | OS home directory | Home directory used when scanning and rewriting agent configs |

## Documentation

| Document | Contents |
| :-- | :-- |
| [中文 README](./README.md) | Chinese README |
| [Ecosystem research (`docs/OSS_RESEARCH.md`)](./docs/OSS_RESEARCH.md) | Comparison of boards, runtimes, gateways, and zero-trust access (Chinese) |
| [Design (`docs/COLLABORATION_DESIGN.md`)](./docs/COLLABORATION_DESIGN.md) | Five-layer architecture, HITL sequence, RBAC, threat model (Chinese) |
| [Operations and API (`docs/OPERATIONS_AND_API.md`)](./docs/OPERATIONS_AND_API.md) | Tunnel setup, REST API, error codes, CLI (Chinese) |
| [Interactive overview](https://lurui1997.github.io/pica/overview/) | Switchable workflow and architecture diagrams |
| [Changelog](./CHANGELOG.md) | Release notes |

## Development

```bash
npm test
npm run typecheck
npm run build
```

`tests/gateway.integration.test.ts` covers protocol translation, 429 failover, on-disk rewrites, RBAC, token revocation, tenant isolation, and rejection of cross-site Origins, `text/plain` simple requests, and spoofed Host headers.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md). Report security issues privately as described in [SECURITY.md](./SECURITY.md).

## Acknowledgements

Inspired by [yetone/magpie](https://github.com/yetone/magpie), [BloopAI/vibe-kanban](https://github.com/BloopAI/vibe-kanban), [OpenHands](https://github.com/OpenHands/openhands), [ACP](https://github.com/agentclientprotocol/agent-client-protocol), [LiteLLM](https://github.com/BerriAI/litellm), and [Bifrost](https://github.com/maximhq/bifrost). This repository is an independent implementation, MIT licensed.
