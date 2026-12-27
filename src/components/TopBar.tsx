import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Menu,
  PanelTop,
  Search,
  Terminal,
} from 'lucide-react';
import { ROLE_META } from '../engine/rbac';
import type { NavSection, PicaState, TenantRole } from '../types/pica';

const STUDIO_META: Record<NavSection, { studio: string; context: string }> = {
  quickstart: { studio: '快速接入', context: '3 步接入本机网关与 Coding Agents' },
  workspace: { studio: '协作工作台', context: '项目、任务与 HITL 审批门' },
  agents: { studio: '运行时中心', context: '本机 Coding Agents · 多运行时网格' },
  library: { studio: '运行时中心', context: '统一资料库与 MCP 同步' },
  providers: { studio: '模型与网关', context: '套餐与供应商池' },
  routing: { studio: '模型与网关', context: '智能路由实验室' },
  gateway: { studio: '模型与网关', context: '四协议互转与中间件' },
  masking: { studio: '安全与脱敏', context: '确定性本地隐私脱敏引擎' },
  tenants: { studio: '安全与脱敏', context: '多租户隔离、RBAC 与审计' },
  remote: { studio: '远程接入', context: '零信任隧道、CIDR 与 Scoped Token' },
  insights: { studio: '用量洞察', context: 'Token、缓存与费用核算' },
};

const ROLES: TenantRole[] = ['owner', 'admin', 'maintainer', 'developer', 'viewer'];

const ROLE_DOT_COLOR: Record<TenantRole, string> = {
  owner: 'var(--accent)',
  admin: 'var(--cerulean)',
  maintainer: 'var(--jade)',
  developer: 'var(--ochre)',
  viewer: 'var(--ink-muted)',
};

interface TopBarProps {
  active: NavSection;
  state: PicaState;
  menuBarOpen: boolean;
  cliOpen: boolean;
  onToggleMenuBar: () => void;
  onToggleCli: () => void;
  onOpenCommandPalette: () => void;
  onOpenMobileSidebar: () => void;
  onSetActiveRole: (role: TenantRole) => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  active,
  state,
  menuBarOpen,
  cliOpen,
  onToggleMenuBar,
  onToggleCli,
  onOpenCommandPalette,
  onOpenMobileSidebar,
  onSetActiveRole,
}) => {
  const [roleOpen, setRoleOpen] = useState(false);
  const roleRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!roleOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (roleRef.current && !roleRef.current.contains(e.target as Node)) {
        setRoleOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [roleOpen]);

  const meta = STUDIO_META[active];
  const activeProject = state.projects.find(
    (p) => p.id === state.activeProjectId && p.tenantId === state.activeTenantId
  );

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          className="btn btn-icon mobile-menu-btn"
          onClick={onOpenMobileSidebar}
          aria-label="打开导航菜单"
        >
          <Menu size={16} />
        </button>
        <div className="topbar-breadcrumb">
          <span className="topbar-title">{meta.studio}</span>
          <span style={{ color: 'var(--border-strong)', fontSize: 13 }}>/</span>
          <span
            style={{
              fontSize: 12.5,
              color: 'var(--ink-muted)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {active === 'workspace' && activeProject ? activeProject.name : meta.context}
          </span>
        </div>
      </div>

      <div className="topbar-right">
        {/* Custom Bespoke RBAC Role Pill Popover */}
        <div className="role-pill-wrap" ref={roleRef}>
          <button
            id="topbar-role-pill"
            className="role-pill-btn"
            onClick={() => setRoleOpen((v) => !v)}
            aria-expanded={roleOpen}
            aria-haspopup="listbox"
            title="切换 RBAC 角色视角体验权限控制"
          >
            <span
              className="status-dot"
              style={{ background: ROLE_DOT_COLOR[state.activeRole] }}
            />
            <span className="mono" style={{ fontSize: 11.5 }}>
              {state.activeRole}
            </span>
            <ChevronDown size={12} color="var(--ink-muted)" />
          </button>

          {roleOpen && (
            <div className="tactile-menu align-right" role="listbox" aria-label="切换 RBAC 角色">
              <div
                style={{
                  fontSize: 10.5,
                  fontWeight: 600,
                  color: 'var(--ink-muted)',
                  padding: '4px 8px 6px',
                  letterSpacing: '0.04em',
                }}
              >
                RBAC 操作角色视角（前后端同步鉴权）
              </div>
              {ROLES.map((r) => {
                const selected = r === state.activeRole;
                return (
                  <button
                    key={r}
                    id={`role-option-${r}`}
                    className={`tactile-menu-item ${selected ? 'active' : ''}`}
                    onClick={() => {
                      onSetActiveRole(r);
                      setRoleOpen(false);
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 12.5,
                          fontWeight: 600,
                          color: 'var(--ink-primary)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        <span
                          className="status-dot"
                          style={{ background: ROLE_DOT_COLOR[r] }}
                        />
                        <span>{ROLE_META[r].label}</span>
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 2 }}>
                        {ROLE_META[r].desc}
                      </div>
                    </div>
                    {selected && (
                      <Check
                        size={14}
                        color="var(--accent)"
                        style={{ marginTop: 2, flexShrink: 0 }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <button
          id="btn-menubar-popover"
          className={`btn btn-sm ${menuBarOpen ? 'btn-accent' : ''}`}
          onClick={onToggleMenuBar}
          title="预览菜单栏快速切换面板"
        >
          <PanelTop size={14} />
          <span>菜单栏</span>
        </button>

        <button
          id="btn-cli-drawer"
          className={`btn btn-sm ${cliOpen ? 'btn-primary' : ''}`}
          onClick={onToggleCli}
          title="打开内置 pica CLI 终端"
        >
          <Terminal size={14} />
          <span>CLI</span>
        </button>

        <button
          id="btn-cmd-palette"
          className="cmd-search-btn"
          onClick={onOpenCommandPalette}
          title="打开全局命令面板 (⌘K)"
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Search size={13} />
            <span className="cmd-search-text">搜索指令、Agent、租户…</span>
          </span>
          <span className="kbd">⌘K</span>
        </button>
      </div>
    </header>
  );
};
