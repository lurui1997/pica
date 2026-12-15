import React, { useMemo, useState } from 'react';
import {
  Building2,
  Check,
  Lock,
  Plus,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  hasPermission,
  PERMISSION_META,
  ROLE_META,
} from '../../engine/rbac';
import type {
  PicaState,
  TenantRole,
  TenantSecurityPolicy,
} from '../../types/pica';

interface TenantsSecurityViewProps {
  state: PicaState;
  onSwitchTenant: (tenantId: string) => void;
  onSetActiveRole: (role: TenantRole) => void;
  onCreateTenant: (payload: {
    name: string;
    slug?: string;
    description?: string;
    tier: 'standard' | 'regulated';
    monthlyBudgetUsd: number;
    securityPolicy?: Partial<TenantSecurityPolicy>;
  }) => void;
  onUpdateTenantPolicy: (
    tenantId: string,
    policyPatch: Partial<TenantSecurityPolicy>
  ) => void;
}

const ROLES: TenantRole[] = ['owner', 'admin', 'maintainer', 'developer', 'viewer'];

export const TenantsSecurityView: React.FC<TenantsSecurityViewProps> = ({
  state,
  onSwitchTenant,
  onSetActiveRole,
  onCreateTenant,
  onUpdateTenantPolicy,
}) => {
  const activeTenant = useMemo(
    () => state.tenants.find((t) => t.id === state.activeTenantId) ?? state.tenants[0],
    [state.tenants, state.activeTenantId]
  );

  const [auditFilter, setAuditFilter] = useState<'all' | 'deny' | 'allow'>('all');
  const [showAllTenantsAudit, setShowAllTenantsAudit] = useState(true);
  const [showNewTenant, setShowNewTenant] = useState(false);
  const [tName, setTName] = useState('');
  const [tSlug, setTSlug] = useState('');
  const [tTier, setTTier] = useState<'standard' | 'regulated'>('regulated');
  const [tBudget, setTBudget] = useState(800);

  const canManageSec = hasPermission(state.activeRole, 'security:manage');

  const filteredAudit = useMemo(
    () =>
      state.securityAudit.filter((ev) => {
        if (!showAllTenantsAudit && ev.tenantId !== state.activeTenantId) return false;
        if (auditFilter !== 'all' && ev.outcome !== auditFilter) return false;
        return true;
      }),
    [state.securityAudit, showAllTenantsAudit, state.activeTenantId, auditFilter]
  );

  const handleCreateTenant = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tName.trim()) return;
    onCreateTenant({
      name: tName,
      slug: tSlug || undefined,
      tier: tTier,
      monthlyBudgetUsd: tBudget,
    });
    setTName('');
    setTSlug('');
    setShowNewTenant(false);
  };

  return (
    <div>
      <div className="page-hero">
        <div>
          <h1 className="page-hero-title">多租户隔离与安全治理</h1>
          <p className="page-hero-desc">
            按组织域（Standard 研发域 / Regulated 强合规域）实施密钥命名空间隔离、强制隐私脱敏锁定、5 级 RBAC 权限校验与零明文安全审计。
          </p>
        </div>
        <div className="page-hero-actions">
          <button
            id="btn-new-tenant"
            className="btn btn-primary"
            onClick={() => setShowNewTenant(true)}
          >
            <Plus size={14} />
            <span>新建隔离租户</span>
          </button>
        </div>
      </div>

      {/* Tenants Grid */}
      <div className="grid-2" style={{ marginBottom: 20 }}>
        {state.tenants.map((t) => {
          const isActive = t.id === state.activeTenantId;
          const pct = Math.min(100, Math.round((t.spendMonthUsd / Math.max(1, t.monthlyBudgetUsd)) * 100));
          return (
            <div
              key={t.id}
              id={`tenant-card-${t.id}`}
              className="surface-card"
              style={{
                borderColor: isActive ? 'var(--accent)' : undefined,
                boxShadow: isActive ? '0 0 0 1px var(--accent-soft), var(--shadow-sm)' : undefined,
              }}
            >
              <div className="surface-card-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                  <Building2 size={16} color={isActive ? 'var(--accent)' : 'var(--ink-secondary)'} />
                  <div>
                    <h2 className="surface-card-title">{t.name}</h2>
                    <div className="surface-card-sub">
                      命名空间 <span className="tag-mono">{t.id}</span> · 成员 {t.members.length} 人
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <span className={`tag ${t.tier === 'regulated' ? 'tag-ochre' : 'tag-cerulean'}`}>
                    {t.tier === 'regulated' ? 'Regulated 合规级' : 'Standard 研发级'}
                  </span>
                  {isActive ? (
                    <span className="tag tag-jade">当前活跃</span>
                  ) : (
                    <button
                      id={`btn-switch-tenant-${t.id}`}
                      className="btn btn-sm btn-accent"
                      onClick={() => onSwitchTenant(t.id)}
                    >
                      切换入此租户
                    </button>
                  )}
                </div>
              </div>

              <div className="surface-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>{t.description}</div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 5 }}>
                    <span>月度消耗配额</span>
                    <span className="tabular">
                      ${t.spendMonthUsd.toFixed(2)} / ${t.monthlyBudgetUsd} ({pct}%)
                    </span>
                  </div>
                  <div className="budget-bar-track">
                    <div
                      className={`budget-bar-fill ${pct > 85 ? 'warn' : ''}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                {/* Security Policy Switches */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 9, paddingTop: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 12.5 }}>
                      <strong>强制隐私脱敏锁定</strong>（禁止网关/成员关闭脱敏）
                    </span>
                    <button
                      id={`policy-lock-mask-${t.id}`}
                      className={`switch ${t.securityPolicy.enforcePrivacyMasking ? 'on' : ''}`}
                      onClick={() =>
                        onUpdateTenantPolicy(t.id, {
                          enforcePrivacyMasking: !t.securityPolicy.enforcePrivacyMasking,
                        })
                      }
                    >
                      <span className="switch-knob" />
                    </button>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 12.5 }}>
                      <strong>独立密钥命名空间隔离</strong>（严格禁用跨租户默认密钥回退）
                    </span>
                    <button
                      id={`policy-isolate-keys-${t.id}`}
                      className={`switch ${t.securityPolicy.isolateProviderSecrets ? 'on' : ''}`}
                      onClick={() =>
                        onUpdateTenantPolicy(t.id, {
                          isolateProviderSecrets: !t.securityPolicy.isolateProviderSecrets,
                        })
                      }
                    >
                      <span className="switch-knob" />
                    </button>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 12.5 }}>
                      <strong>高风险任务自动挂起 HITL 门禁</strong>
                    </span>
                    <button
                      className={`switch ${t.securityPolicy.requireApprovalForHighRisk ? 'on' : ''}`}
                      onClick={() =>
                        onUpdateTenantPolicy(t.id, {
                          requireApprovalForHighRisk: !t.securityPolicy.requireApprovalForHighRisk,
                        })
                      }
                    >
                      <span className="switch-knob" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* RBAC Matrix + Role Simulator */}
      <div className="rbac-members-grid" style={{ marginBottom: 20 }}>
        <div className="surface-card">
          <div className="surface-card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h2 className="surface-card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <ShieldCheck size={16} />
                <span>RBAC 角色权限矩阵与实时演练切换</span>
              </h2>
              <div className="surface-card-sub">
                点击角色按钮即可从该角色视角测试界面与真实后端 API（如切换至 Viewer 验证 403 拦截）。
              </div>
            </div>
            <div className="segmented" style={{ flexWrap: 'wrap' }}>
              {ROLES.map((r) => (
                <button
                  key={r}
                  id={`btn-sim-role-${r}`}
                  className={`segmented-btn ${state.activeRole === r ? 'active' : ''}`}
                  onClick={() => onSetActiveRole(r)}
                  title={ROLE_META[r].desc}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <div className="surface-card-body" style={{ overflowX: 'auto' }}>
            <table className="rbac-table">
              <thead>
                <tr>
                  <th>控制面 / 数据面权限</th>
                  {ROLES.map((r) => (
                    <th key={r} className={state.activeRole === r ? 'rbac-col-active' : ''}>
                      {r}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {PERMISSION_META.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <div style={{ fontWeight: 500 }}>{p.label}</div>
                      <div className="tag-mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                        {p.id}
                      </div>
                    </td>
                    {ROLES.map((r) => {
                      const allowed = hasPermission(r, p.id);
                      return (
                        <td key={r} className={state.activeRole === r ? 'rbac-col-active' : ''}>
                          {allowed ? (
                            <Check size={14} color="var(--jade)" />
                          ) : (
                            <X size={14} color="var(--ink-muted)" />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Active Tenant Members */}
        <div className="surface-card">
          <div className="surface-card-header">
            <div>
              <h2 className="surface-card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <Users size={16} />
                <span>租户成员列表 ({activeTenant?.slug})</span>
              </h2>
              <div className="surface-card-sub">成员绑定角色与最近活跃轨迹</div>
            </div>
            <span className="policy-lock-pill">
              <Lock size={12} /> {ROLE_META[state.activeRole].label}
            </span>
          </div>
          <div className="surface-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {activeTenant?.members.map((m) => (
              <div key={m.id} className="approval-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 600, fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <UserCheck size={14} /> {m.name}
                  </span>
                  <span className={`tag ${m.role === 'owner' ? 'tag-accent' : 'tag-mono'}`}>
                    {m.role}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  {m.title} · <span className="tag-mono">{m.email}</span>
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                  活跃状态：{m.lastActive}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Tamper-Evident Security Audit Log */}
      <div className="surface-card">
        <div className="surface-card-header">
          <div>
            <h2 className="surface-card-title">安全审计日志（零明文凭据防篡改记录）</h2>
            <div className="surface-card-sub">
              记录每一次 HITL 裁决、RBAC 拒绝、CIDR 拦截、脱敏锁定及令牌签发/吊销事件
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              className={`btn btn-sm ${!showAllTenantsAudit ? 'btn-accent' : ''}`}
              onClick={() => setShowAllTenantsAudit((v) => !v)}
            >
              {showAllTenantsAudit ? '当前：显示全部租户' : `仅看 ${activeTenant?.slug}`}
            </button>
            <div className="segmented">
              <button
                className={`segmented-btn ${auditFilter === 'all' ? 'active' : ''}`}
                onClick={() => setAuditFilter('all')}
              >
                全部
              </button>
              <button
                className={`segmented-btn ${auditFilter === 'deny' ? 'active' : ''}`}
                onClick={() => setAuditFilter('deny')}
              >
                仅拦截 (Deny)
              </button>
              <button
                className={`segmented-btn ${auditFilter === 'allow' ? 'active' : ''}`}
                onClick={() => setAuditFilter('allow')}
              >
                仅放行 (Allow)
              </button>
            </div>
          </div>
        </div>
        <div className="surface-card-body" style={{ overflowX: 'auto' }}>
          <table className="audit-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>结果</th>
                <th>租户</th>
                <th>主体 / 角色</th>
                <th>动作与目标</th>
                <th>源 IP</th>
                <th>审计明细</th>
              </tr>
            </thead>
            <tbody>
              {filteredAudit.map((ev) => (
                <tr key={ev.id}>
                  <td className="tag-mono">{ev.timestamp}</td>
                  <td>
                    <span className={`tag ${ev.outcome === 'deny' ? 'tag-cinnabar' : 'tag-jade'}`}>
                      {ev.outcome.toUpperCase()}
                    </span>
                  </td>
                  <td className="tag-mono">{ev.tenantId}</td>
                  <td>
                    <div>{ev.actor}</div>
                    <div className="tag-mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                      {ev.actorRole}
                    </div>
                  </td>
                  <td>
                    <div className="tag-mono">{ev.action}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>{ev.target}</div>
                  </td>
                  <td className="tag-mono">{ev.sourceIp}</td>
                  <td style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>{ev.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Tenant Modal */}
      {showNewTenant && (
        <div className="modal-backdrop" onClick={() => setShowNewTenant(false)}>
          <div
            className="modal-panel"
            style={{ maxWidth: 460, padding: 20 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ margin: '0 0 12px', fontSize: 16 }}>新建多租户安全域</h3>
            <form onSubmit={handleCreateTenant} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input
                className="input"
                placeholder="租户名称（如：研发安全沙盒域 · SecLab）"
                value={tName}
                onChange={(e) => setTName(e.target.value)}
                required
              />
              <input
                className="input"
                placeholder="Slug 标识（如 seclab）"
                value={tSlug}
                onChange={(e) => setTSlug(e.target.value)}
              />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <label style={{ fontSize: 12 }}>
                  安全级别
                  <select
                    className="select"
                    value={tTier}
                    onChange={(e) => setTTier(e.target.value as 'standard' | 'regulated')}
                  >
                    <option value="regulated">Regulated (强制锁脱敏 + 密钥隔离)</option>
                    <option value="standard">Standard (灵活研发域)</option>
                  </select>
                </label>
                <label style={{ fontSize: 12 }}>
                  月度预算限额 (USD)
                  <input
                    className="input"
                    type="number"
                    min={50}
                    value={tBudget}
                    onChange={(e) => setTBudget(Number(e.target.value))}
                  />
                </label>
              </div>
              {!canManageSec && (
                <div style={{ fontSize: 12, color: 'var(--ochre)' }}>
                  仅 Owner 具备 security:manage 权限创建租户。
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn" onClick={() => setShowNewTenant(false)}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary">
                  创建租户
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
