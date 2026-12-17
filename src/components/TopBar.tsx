import React from 'react';
import { Command, Home, Menu, PanelTop, Terminal } from 'lucide-react';
import type { NavSection, PicaState, TenantRole } from '../types/pica';

const SECTION_META: Record<NavSection, { title: string; subtitle: string }> = {
  quickstart: {
    title: '快速上手',
    subtitle: '在本机启动网关，并把 Coding Agent 接进来',
  },
  workspace: {
    title: '人机协作看板',
    subtitle: '任务看板、人工审批和项目预算',
  },
  agents: {
    title: 'Agent 接入',
    subtitle: 'Claude Code、Codex、Cursor 等客户端如何接到网关',
  },
  providers: {
    title: '供应商与模型',
    subtitle: '订阅和 API 密钥按租户留在本机',
  },
  routing: {
    title: '模型路由与故障转移',
    subtitle: '按意图挑选模型，遇到 429 在首字节前换路',
  },
  remote: {
    title: '零信任远程访问',
    subtitle: 'Tailscale、Cloudflare、SSH 与作用域令牌',
  },
  tenants: {
    title: '多租户与 RBAC',
    subtitle: '租户隔离、角色权限和安全策略',
  },
  masking: {
    title: '隐私脱敏',
    subtitle: '敏感内容离开电脑前换成占位符，回来再还原',
  },
  gateway: {
    title: '协议翻译与网关',
    subtitle: 'Anthropic、OpenAI、Gemini 在本机互相翻译',
  },
  insights: {
    title: '洞察与审计',
    subtitle: '用量、费用和安全审计',
  },
  library: {
    title: '资料库',
    subtitle: '指令和 MCP 写一次，同步到各个 Agent',
  },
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
  onApplyProfile: (profileId: string) => void;
  onSwitchTenant: (tenantId: string) => void;
  onSetActiveRole: (role: TenantRole) => void;
  onOpenWelcome: () => void;
}

const ROLES: TenantRole[] = ['owner', 'admin', 'maintainer', 'developer', 'viewer'];

export const TopBar: React.FC<TopBarProps> = ({
  active,
  state,
  menuBarOpen,
  cliOpen,
  onToggleMenuBar,
  onToggleCli,
  onOpenCommandPalette,
  onOpenMobileSidebar,
  onApplyProfile,
  onSwitchTenant,
  onSetActiveRole,
  onOpenWelcome,
}) => {
  const meta = SECTION_META[active];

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
          <span className="topbar-title">{meta.title}</span>
          <span className="topbar-subtitle">
            {meta.subtitle}
          </span>
        </div>
      </div>

      <div className="topbar-right">
        <div className="topbar-context-group">
          <select
            id="topbar-tenant-select"
            className="topbar-select"
            aria-label="切换活跃租户"
            value={state.activeTenantId}
            onChange={(e) => onSwitchTenant(e.target.value)}
            title="切换活跃组织租户"
          >
            {state.tenants.map((t) => (
              <option key={t.id} value={t.id}>
                租户: {t.slug} {t.securityPolicy.enforcePrivacyMasking ? '(锁)' : ''}
              </option>
            ))}
          </select>

          <select
            id="topbar-role-select"
            className="topbar-select"
            aria-label="切换当前 RBAC 角色视角"
            value={state.activeRole}
            onChange={(e) => onSetActiveRole(e.target.value as TenantRole)}
            title="体验并校验 RBAC 权限角色"
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>
                角色: {r}
              </option>
            ))}
          </select>
        </div>

        <div className="segmented topbar-profiles" role="group" aria-label="快捷方案切换">
          {state.profiles.slice(0, 4).map((p) => (
            <button
              key={p.id}
              id={`topbar-profile-${p.id}`}
              className={`segmented-btn ${state.activeProfileId === p.id ? 'active' : ''}`}
              onClick={() => onApplyProfile(p.id)}
              title={p.description}
            >
              {p.name}
            </button>
          ))}
        </div>

        <button
          id="btn-topbar-welcome"
          className="btn btn-sm"
          onClick={onOpenWelcome}
          title="返回产品入口"
        >
          <Home size={14} />
          <span className="topbar-action-label">入口</span>
        </button>

        <button
          id="btn-menubar-popover"
          className={`btn btn-sm ${menuBarOpen ? 'btn-accent' : ''}`}
          onClick={onToggleMenuBar}
          title="预览 macOS 菜单栏快速切换面板"
        >
          <PanelTop size={14} />
          <span className="topbar-action-label">菜单栏</span>
        </button>

        <button
          id="btn-cli-drawer"
          className={`btn btn-sm ${cliOpen ? 'btn-primary' : ''}`}
          onClick={onToggleCli}
          title="打开内置 pica CLI 终端"
        >
          <Terminal size={14} />
          <span className="topbar-action-label">CLI</span>
        </button>

        <button
          id="btn-cmd-palette"
          className="btn btn-sm"
          onClick={onOpenCommandPalette}
          title="打开命令面板 (⌘K)"
        >
          <Command size={13} />
          <span className="kbd topbar-action-label">⌘K</span>
        </button>
      </div>
    </header>
  );
};
