import React, { useMemo, useState } from 'react';
import {
  Copy,
  Globe,
  KeyRound,
  Lock,
  Network,
  Plus,
  Shield,
  ShieldAlert,
  Terminal,
  Trash2,
} from 'lucide-react';
import { hasPermission } from '../../engine/rbac';
import type {
  PicaState,
  RemoteAccessConfig,
  RemoteExposureMode,
  ScopedAccessToken,
  TenantRole,
  TokenScope,
} from '../../types/pica';

interface RemoteAccessViewProps {
  state: PicaState;
  onUpdateRemoteAccess: (patch: Partial<RemoteAccessConfig>) => void;
  onIssueToken: (payload: {
    name: string;
    tenantId: string;
    projectId?: string;
    role: TenantRole;
    scopes: TokenScope[];
    dailyBudgetUsd: number;
    daysValid?: number;
  }) => Promise<{ token: ScopedAccessToken; plainToken: string } | null>;
  onRevokeToken: (tokenId: string) => void;
  onCopyText: (text: string, label: string) => void;
}

const EXPOSURE_MODES: {
  id: RemoteExposureMode;
  label: string;
  badge: string;
  desc: string;
}[] = [
  {
    id: 'local-only',
    label: '仅本机环回 (127.0.0.1)',
    badge: '默认最安全',
    desc: '只监听本机 Loopback，不接受来自局域网或隧道的远程连接。',
  },
  {
    id: 'lan-cidr',
    label: '受控局域网 (0.0.0.0 + CIDR)',
    badge: '团队内网',
    desc: '绑定局域网地址，并强制校验 CIDR 白名单与 Scoped Bearer Token。',
  },
  {
    id: 'tailscale',
    label: 'Tailscale Serve (Tailnet ACL)',
    badge: '推荐零信任',
    desc: '通过 Tailscale MagicDNS 与 mTLS 自动组网，免开路由器端口。',
  },
  {
    id: 'cloudflare-tunnel',
    label: 'Cloudflare Tunnel (Zero Trust)',
    badge: '公网零开端口',
    desc: '本机出向建立加密隧道，结合 Cloudflare Access 完成边界鉴权。',
  },
  {
    id: 'ssh-reverse',
    label: 'SSH 反向隧道 (Bastion)',
    badge: '跳板机直通',
    desc: '通过受控内网跳板机精确转发 3425 端口给指定远端机器。',
  },
];

const ALL_SCOPES: { id: TokenScope; label: string }[] = [
  { id: 'gateway:invoke', label: '调用模型网关' },
  { id: 'projects:read', label: '只读项目看板' },
  { id: 'projects:write', label: '管理项目与任务' },
  { id: 'approvals:decide', label: 'HITL 审批裁决' },
  { id: 'runtimes:manage', label: '调度多运行时' },
  { id: 'admin', label: '全权限 Admin' },
];

export const RemoteAccessView: React.FC<RemoteAccessViewProps> = ({
  state,
  onUpdateRemoteAccess,
  onIssueToken,
  onRevokeToken,
  onCopyText,
}) => {
  const { remoteAccess } = state;
  const canManageRemote = hasPermission(state.activeRole, 'remote:manage');

  const [newCidr, setNewCidr] = useState('');
  const [issuedSecret, setIssuedSecret] = useState<{
    name: string;
    plainToken: string;
  } | null>(null);

  // Issue token form state
  const [showIssueModal, setShowIssueModal] = useState(false);
  const [tokName, setTokName] = useState('');
  const [tokTenantId, setTokTenantId] = useState(state.activeTenantId);
  const [tokProjectId, setTokProjectId] = useState<string>('');
  const [tokRole, setTokRole] = useState<TenantRole>('developer');
  const [tokScopes, setTokScopes] = useState<TokenScope[]>([
    'gateway:invoke',
    'projects:read',
  ]);
  const [tokBudget, setTokBudget] = useState(15);

  const tunnelCommand = useMemo(() => {
    const port = state.gatewayPort;
    if (remoteAccess.mode === 'tailscale') {
      return `tailscale serve --bg https+insecure://127.0.0.1:${port}\n# 访问地址：https://${remoteAccess.tailscaleHostname}`;
    }
    if (remoteAccess.mode === 'cloudflare-tunnel') {
      return `cloudflared tunnel --url http://127.0.0.1:${port} run ${remoteAccess.cloudflareTunnelName}`;
    }
    if (remoteAccess.mode === 'ssh-reverse') {
      return `ssh -N -R 127.0.0.1:${port}:127.0.0.1:${port} ${remoteAccess.sshBastionHost}`;
    }
    if (remoteAccess.mode === 'lan-cidr') {
      return `PICA_LAN=1 pica start --port=${port} --lan`;
    }
    return `pica start --port=${port}  # 仅监听 127.0.0.1`;
  }, [remoteAccess, state.gatewayPort]);

  const handleAddCidr = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCidr.trim();
    if (!clean) return;
    if (!remoteAccess.allowedCidrs.includes(clean)) {
      onUpdateRemoteAccess({ allowedCidrs: [...remoteAccess.allowedCidrs, clean] });
    }
    setNewCidr('');
  };

  const toggleScope = (scope: TokenScope) => {
    setTokScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  };

  const handleIssueSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokName.trim() || tokScopes.length === 0) return;
    const res = await onIssueToken({
      name: tokName,
      tenantId: tokTenantId,
      projectId: tokProjectId || undefined,
      role: tokRole,
      scopes: tokScopes,
      dailyBudgetUsd: tokBudget,
    });
    if (res) {
      setIssuedSecret({ name: res.token.name, plainToken: res.plainToken });
      setTokName('');
      setShowIssueModal(false);
    }
  };

  const visibleTokens = useMemo(
    () => state.scopedTokens.filter((t) => t.tenantId === state.activeTenantId),
    [state.scopedTokens, state.activeTenantId]
  );

  return (
    <div>
      <div className="page-hero">
        <div>
          <h1 className="page-hero-title">零信任远程访问与隧道</h1>
          <p className="page-hero-desc">
            拒绝把本地模型网关直接裸露在公网：选择 Tailscale / Cloudflare / SSH 反向隧道与可控 CIDR 白名单，为每个远端成员或 CI Runner 签发绑定租户与预算上限的 Scoped Token。
          </p>
        </div>
        <div className="page-hero-actions">
          <button
            id="btn-open-issue-token"
            className="btn btn-primary"
            onClick={() => {
              setTokTenantId(state.activeTenantId);
              setShowIssueModal(true);
            }}
          >
            <Plus size={14} />
            <span>签发 Scoped Token</span>
          </button>
        </div>
      </div>

      {issuedSecret && (
        <div className="secret-once-banner" role="status">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <strong style={{ fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
              <KeyRound size={15} />
              <span>已签发「{issuedSecret.name}」— 请立即复制明文（关闭后将只保留 SHA-256 哈希）：</span>
            </strong>
            <button
              className="btn btn-sm btn-accent"
              onClick={() => onCopyText(issuedSecret.plainToken, '已复制 Scoped Token 明文')}
            >
              <Copy size={13} />
              <span>复制 Token</span>
            </button>
          </div>
          <code style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5, wordBreak: 'break-all' }}>
            {issuedSecret.plainToken}
          </code>
          <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
            调用示例：<code>curl -H "Authorization: Bearer {issuedSecret.plainToken}" http://127.0.0.1:{state.gatewayPort}/v1/models</code>
          </div>
        </div>
      )}

      <div className="grid-2" style={{ alignItems: 'start' }}>
        {/* Exposure Mode + Tunnel Generator */}
        <div className="surface-card">
          <div className="surface-card-header">
            <div>
              <h2 className="surface-card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <Globe size={16} />
                <span>网关暴露模式与零信任隧道</span>
              </h2>
              <div className="surface-card-sub">
                仅当显式开启「反代可信边界」且 TCP 对端为 127.0.0.1 时，网关才会读取 X-Forwarded-For，防范伪造请求头绕过。
              </div>
            </div>
            <span className={`tag ${remoteAccess.mode === 'local-only' ? 'tag-jade' : 'tag-accent'}`}>
              {remoteAccess.mode}
            </span>
          </div>

          <div className="surface-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {EXPOSURE_MODES.map((m) => {
              const active = remoteAccess.mode === m.id;
              return (
                <button
                  key={m.id}
                  id={`btn-remote-mode-${m.id}`}
                  className={`task-card ${active ? 'selected' : ''}`}
                  onClick={() =>
                    onUpdateRemoteAccess({
                      mode: m.id,
                      bindHost: m.id === 'lan-cidr' ? '0.0.0.0' : '127.0.0.1',
                      tlsTerminatedByProxy:
                        m.id === 'tailscale' || m.id === 'cloudflare-tunnel',
                    })
                  }
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                    <strong style={{ fontSize: 13 }}>{m.label}</strong>
                    <span className={`tag ${active ? 'tag-accent' : ''}`}>{m.badge}</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>{m.desc}</div>
                </button>
              );
            })}

            <div style={{ marginTop: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Terminal size={13} /> 一键启动命令 / 反代配置
                </span>
                <button
                  className="btn btn-sm"
                  onClick={() => onCopyText(tunnelCommand, '已复制远程隧道启动命令')}
                >
                  <Copy size={12} /> 复制命令
                </button>
              </div>
              <pre className="diff-mini-preview" style={{ margin: 0 }}>{tunnelCommand}</pre>
            </div>
          </div>
        </div>

        {/* Zero-Trust Hardening Controls + CIDR Allowlist */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="surface-card">
            <div className="surface-card-header">
              <div>
                <h2 className="surface-card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <Shield size={16} />
                  <span>接入纵深防御边界</span>
                </h2>
                <div className="surface-card-sub">非环回访问的安全校验链</div>
              </div>
            </div>

            <div className="surface-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>强制非环回来源携带 Bearer Scoped Token</div>
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                    任何非 127.0.0.1 请求未提供有效 pica_tok_ 凭证时直接返回 HTTP 401
                  </div>
                </div>
                <button
                  className={`switch ${remoteAccess.requireBearerForRemote ? 'on' : ''}`}
                  onClick={() =>
                    onUpdateRemoteAccess({
                      requireBearerForRemote: !remoteAccess.requireBearerForRemote,
                    })
                  }
                  aria-label="切换远程 Bearer 强制认证"
                >
                  <span className="switch-knob" />
                </button>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>反代 TLS 边界校验（仅信环回 X-Forwarded-For）</div>
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                    配合 Tailscale Serve / Cloudflare Tunnel 使用；物理对端非环回时绝不信任代理头
                  </div>
                </div>
                <button
                  id="switch-proxy-xff"
                  className={`switch ${remoteAccess.tlsTerminatedByProxy ? 'on' : ''}`}
                  onClick={() =>
                    onUpdateRemoteAccess({
                      tlsTerminatedByProxy: !remoteAccess.tlsTerminatedByProxy,
                    })
                  }
                  aria-label="切换反代真实客户端 IP 解析"
                >
                  <span className="switch-knob" />
                </button>
              </div>

              <div>
                <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 5 }}>
                  <Network size={13} /> 允许访问的 IPv4 / CIDR 白名单 ({remoteAccess.allowedCidrs.length})
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                  {remoteAccess.allowedCidrs.map((cidr) => (
                    <span key={cidr} className="tag tag-mono">
                      {cidr}
                      {cidr !== '127.0.0.1/32' && (
                        <button
                          onClick={() =>
                            onUpdateRemoteAccess({
                              allowedCidrs: remoteAccess.allowedCidrs.filter((c) => c !== cidr),
                            })
                          }
                          style={{ marginLeft: 4, color: 'var(--ink-muted)' }}
                          title="移除网段"
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                </div>
                <form onSubmit={handleAddCidr} style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="input"
                    placeholder="添加授权网段，例如 10.24.0.0/16"
                    value={newCidr}
                    onChange={(e) => setNewCidr(e.target.value)}
                    disabled={!canManageRemote}
                  />
                  <button type="submit" className="btn" disabled={!canManageRemote}>
                    添加 CIDR
                  </button>
                </form>
              </div>
            </div>
          </div>

          <div className="surface-card">
            <div className="surface-card-header">
              <div>
                <h2 className="surface-card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <Lock size={16} />
                  <span>当前租户 Scoped Access Tokens ({visibleTokens.length})</span>
                </h2>
                <div className="surface-card-sub">
                  绑定租户与项目的细粒度令牌，支持一键秒级吊销
                </div>
              </div>
            </div>

            <div className="surface-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {visibleTokens.map((tok) => (
                <div
                  key={tok.id}
                  id={`token-row-${tok.id}`}
                  className="approval-card"
                  style={{ opacity: tok.revoked ? 0.62 : 1 }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 13 }}>{tok.name}</strong>
                      <span className="tag tag-mono">{tok.prefix}</span>
                      <span className={`tag ${tok.revoked ? 'tag-cinnabar' : 'tag-jade'}`}>
                        {tok.revoked ? '已吊销' : '生效中'}
                      </span>
                    </div>
                    {!tok.revoked && (
                      <button
                        id={`btn-revoke-${tok.id}`}
                        className="btn btn-sm"
                        onClick={() => onRevokeToken(tok.id)}
                      >
                        <Trash2 size={12} /> 吊销
                      </button>
                    )}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    <span className="tag tag-accent">角色: {tok.role}</span>
                    {tok.projectId && <span className="tag">限定项目: {tok.projectId}</span>}
                    {tok.scopes.map((sc) => (
                      <span key={sc} className="tag tag-mono">
                        {sc}
                      </span>
                    ))}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                    日消耗 ${tok.spendTodayUsd.toFixed(2)} / ${tok.dailyBudgetUsd} · 过期日期 {tok.expiresAt} · 最近使用 {tok.lastUsedAt ?? '暂未使用'}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Issue Token Modal */}
      {showIssueModal && (
        <div className="modal-backdrop" onClick={() => setShowIssueModal(false)}>
          <div
            className="modal-panel"
            role="dialog"
            aria-modal="true"
            aria-label="签发零信任 Scoped Token"
            style={{ maxWidth: 480, padding: 20 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ margin: '0 0 12px', fontSize: 16 }}>签发零信任 Scoped Token</h3>
            <form onSubmit={handleIssueSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
              <input
                id="input-token-name"
                className="input"
                placeholder="令牌用途名称（如：MacBook Pro 远程 Claude Code）"
                value={tokName}
                onChange={(e) => setTokName(e.target.value)}
                required
              />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <label style={{ fontSize: 12 }}>
                  绑定租户
                  <select
                    className="select"
                    value={tokTenantId}
                    onChange={(e) => setTokTenantId(e.target.value)}
                  >
                    {state.tenants.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.slug}
                      </option>
                    ))}
                  </select>
                </label>
                <label style={{ fontSize: 12 }}>
                  RBAC 角色权限
                  <select
                    className="select"
                    value={tokRole}
                    onChange={(e) => setTokRole(e.target.value as TenantRole)}
                  >
                    <option value="developer">developer</option>
                    <option value="maintainer">maintainer</option>
                    <option value="admin">admin</option>
                    <option value="viewer">viewer</option>
                  </select>
                </label>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <label style={{ fontSize: 12 }}>
                  限定项目（可选）
                  <select
                    className="select"
                    value={tokProjectId}
                    onChange={(e) => setTokProjectId(e.target.value)}
                  >
                    <option value="">租户内全部项目</option>
                    {state.projects
                      .filter((p) => p.tenantId === tokTenantId)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label style={{ fontSize: 12 }}>
                  日消费预算上限 (USD)
                  <input
                    className="input"
                    type="number"
                    min={1}
                    value={tokBudget}
                    onChange={(e) => setTokBudget(Number(e.target.value))}
                  />
                </label>
              </div>
              <div>
                <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                  允许作用域 (Scopes)
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {ALL_SCOPES.map((sc) => {
                    const checked = tokScopes.includes(sc.id);
                    return (
                      <button
                        key={sc.id}
                        type="button"
                        className={`btn btn-sm ${checked ? 'btn-accent' : ''}`}
                        onClick={() => toggleScope(sc.id)}
                      >
                        {sc.label} ({sc.id})
                      </button>
                    );
                  })}
                </div>
              </div>
              {!canManageRemote && (
                <div style={{ fontSize: 12, color: 'var(--ochre)', display: 'flex', alignItems: 'center', gap: 5 }}>
                  <ShieldAlert size={13} />
                  <span>当前角色 ({state.activeRole}) 缺少 remote:manage，提交将被权限拦阻。</span>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                <button type="button" className="btn" onClick={() => setShowIssueModal(false)}>
                  取消
                </button>
                <button id="btn-submit-issue-token" type="submit" className="btn btn-primary">
                  生成一次性 Token
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
