import React, { useMemo, useState } from 'react';
import { ArrowRight, Search, X } from 'lucide-react';
import type { NavSection, PicaState, TenantRole } from '../types/pica';

interface CommandPaletteProps {
  state: PicaState;
  onNavigate: (section: NavSection) => void;
  onApplyProfile: (profileId: string) => void;
  onSwitchTenant: (tenantId: string) => void;
  onSetActiveRole: (role: TenantRole) => void;
  onToggleTheme: () => void;
  onToggleCli: () => void;
  onPickAgent: (agentId: string) => void;
  onOpenWelcome: () => void;
  onClose: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  state,
  onNavigate,
  onApplyProfile,
  onSwitchTenant,
  onSetActiveRole,
  onToggleTheme,
  onToggleCli,
  onPickAgent,
  onOpenWelcome,
  onClose,
}) => {
  const [query, setQuery] = useState('');

  const items = useMemo(() => {
    const base = [
      { id: 'nav-welcome', group: '工作台', label: '前往 · 产品入口与全景介绍', run: onOpenWelcome },
      { id: 'nav-quickstart', group: '工作台', label: '前往 · 快速接入指南（3 步接入本机网关）', run: () => onNavigate('quickstart') },
      { id: 'nav-workspace', group: '工作台', label: '前往 · 协作工作台（项目看板与 HITL 审批）', run: () => onNavigate('workspace') },
      { id: 'nav-agents', group: '工作台', label: '前往 · 运行时中心（本机 Coding Agents 与多运行时网格）', run: () => onNavigate('agents') },
      { id: 'nav-library', group: '工作台', label: '前往 · 运行时中心 / 统一资料库与 MCP 同步', run: () => onNavigate('library') },
      { id: 'nav-providers', group: '工作台', label: '前往 · 模型与网关 / 套餐与供应商池', run: () => onNavigate('providers') },
      { id: 'nav-routing', group: '工作台', label: '前往 · 模型与网关 / 智能路由实验室', run: () => onNavigate('routing') },
      { id: 'nav-gateway', group: '工作台', label: '前往 · 模型与网关 / 协议转换与中间件', run: () => onNavigate('gateway') },
      { id: 'nav-masking', group: '工作台', label: '前往 · 安全与脱敏 / 隐私脱敏引擎', run: () => onNavigate('masking') },
      { id: 'nav-tenants', group: '工作台', label: '前往 · 安全与脱敏 / 多租户、RBAC 与审计日志', run: () => onNavigate('tenants') },
      { id: 'nav-remote', group: '工作台', label: '前往 · 远程接入（隧道、CIDR 与 Scoped Token）', run: () => onNavigate('remote') },
      { id: 'nav-insights', group: '工作台', label: '前往 · 用量洞察（Token、缓存与费用核算）', run: () => onNavigate('insights') },
      ...state.tenants.map((t) => ({
        id: `tenant-${t.id}`,
        group: '切换租户',
        label: `切换至租户「${t.name}」(${t.tier})`,
        run: () => onSwitchTenant(t.id),
      })),
      ...(['owner', 'admin', 'maintainer', 'developer', 'viewer'] as TenantRole[]).map((r) => ({
        id: `role-${r}`,
        group: 'RBAC 角色',
        label: `切换 RBAC 视角为 ${r.toUpperCase()}`,
        run: () => onSetActiveRole(r),
      })),
      ...state.profiles.map((p) => ({
        id: `prof-${p.id}`,
        group: '切换方案',
        label: `应用全局方案「${p.name}」— ${p.description}`,
        run: () => onApplyProfile(p.id),
      })),
      ...state.agents.map((a) => ({
        id: `agent-${a.id}`,
        group: '更换模型',
        label: `为 ${a.name} 更换模型（当前 ${a.currentModel}）`,
        run: () => onPickAgent(a.id),
      })),
      {
        id: 'act-theme',
        group: '快捷操作',
        label: `切换外观主题（当前：${state.theme === 'light' ? '宣纸浅色' : '夜羽深色'}）`,
        run: onToggleTheme,
      },
      {
        id: 'act-cli',
        group: '快捷操作',
        label: '打开 / 折叠内置 pica CLI 终端',
        run: onToggleCli,
      },
    ];
    const q = query.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (it) =>
        it.label.toLowerCase().includes(q) ||
        it.group.toLowerCase().includes(q) ||
        it.id.toLowerCase().includes(q)
    );
  }, [
    query,
    state,
    onNavigate,
    onApplyProfile,
    onSwitchTenant,
    onSetActiveRole,
    onPickAgent,
    onOpenWelcome,
    onToggleTheme,
    onToggleCli,
  ]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="命令面板">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '13px 16px',
            borderBottom: '1px solid var(--border-subtle)',
          }}
        >
          <Search size={16} color="var(--ink-muted)" />
          <input
            autoFocus
            style={{ flex: 1, border: 'none', outline: 'none', background: 'transparent', fontSize: 14 }}
            placeholder="输入工作台、租户、RBAC 角色、方案或 Agent 名称…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && items[0]) {
                items[0].run();
                onClose();
              }
              if (e.key === 'Escape') onClose();
            }}
          />
          <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="关闭命令面板">
            <X size={15} />
          </button>
        </div>

        <div style={{ overflowY: 'auto', padding: '8px 10px', maxHeight: 420 }}>
          {items.map((item) => (
            <button
              key={item.id}
              onClick={() => {
                item.run();
                onClose();
              }}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '9px 11px',
                borderRadius: 'var(--radius-sm)',
                textAlign: 'left',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--bg-surface-subtle)')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                <span className="tag">{item.group}</span>
                <span
                  style={{
                    fontSize: 13,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {item.label}
                </span>
              </div>
              <ArrowRight size={13} color="var(--ink-muted)" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
