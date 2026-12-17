import React from 'react';
import { Command, Menu, PanelTop, Terminal } from 'lucide-react';
import type { NavSection, PicaState, TenantRole } from '../types/pica';

const SECTION_META: Record<NavSection, { title: string; subtitle: string }> = {
  workspace: {
    title: '人机协作与项目管理',
    subtitle: 'Git Worktree 隔离任务、人类↔AI 时间线、高风险 HITL 审批门与项目预算熔断',
  },
  agents: {
    title: '多运行时与 Agent 中心',
    subtitle: '本机 Coding CLI 原子改写 + ACP / Docker 沙盒 / Ollama / 远程节点实时探活',
  },
  providers: {
    title: '供应商池',
    subtitle: '订阅与 API 密钥按租户隔离，只向本机运行时供能',
  },
  routing: {
    title: '智能调度',
    subtitle: '按任务意图调度运行时与模型，重置窗口感知与首字节前故障转移',
  },
  remote: {
    title: '零信任远程访问与隧道',
    subtitle: 'Tailscale · Cloudflare · SSH Tunnel + CIDR 白名单与 Scoped Bearer Token',
  },
  tenants: {
    title: '多租户隔离与安全治理',
    subtitle: '租户命名空间、强制隐私脱敏锁定、5 级 RBAC 权限矩阵与防篡改审计日志',
  },
  masking: {
    title: '隐私脱敏引擎',
    subtitle: '出境前本地替换为确定性占位符，流式回复与工具参数原样还原',
  },
  gateway: {
    title: '协议网关与中间件',
    subtitle: 'Anthropic Messages · OpenAI Responses · Chat · Gemini 双向无损互转',
  },
  insights: {
    title: '用量与额度洞察',
    subtitle: '按项目与运行时核算 Token、缓存命中与预算占用',
  },
  library: {
    title: '统一资料库同步',
    subtitle: '指令、MCP 服务器与技能只写一次，按原生格式同步至各 Agent',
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
