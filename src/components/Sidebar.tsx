import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  BookOpen,
  Building2,
  ChevronDown,
  Cpu,
  GitBranch,
  Globe,
  KanbanSquare,
  Layers,
  Moon,
  RotateCcw,
  ShieldCheck,
  Sun,
  TerminalSquare,
} from 'lucide-react';
import { isGovernanceSection } from '../lib/hashRoute';
import type { NavSection, PicaState } from '../types/pica';
import { PicaLogo } from './PicaLogo';

const GOV_KEY = 'pica.nav.governance';

interface SidebarProps {
  active: NavSection;
  onSelect: (section: NavSection) => void;
  state: PicaState;
  localGatewayLive: boolean;
  offerDirectConnect: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onToggleTheme: () => void;
  onToggleCurrency: () => void;
  onResetDemo: () => void;
  onConnectGateway: () => void;
  onRefreshGateway: () => void;
  onOpenWelcome: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  active,
  onSelect,
  state,
  localGatewayLive,
  offerDirectConnect,
  mobileOpen,
  onCloseMobile,
  onToggleTheme,
  onToggleCurrency,
  onResetDemo,
  onConnectGateway,
  onRefreshGateway,
  onOpenWelcome,
}) => {
  const [govOpen, setGovOpen] = useState(() => {
    if (isGovernanceSection(active)) return true;
    try {
      return localStorage.getItem(GOV_KEY) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (isGovernanceSection(active)) {
      setGovOpen(true);
      return;
    }
    try {
      setGovOpen(localStorage.getItem(GOV_KEY) === '1');
    } catch {
      setGovOpen(false);
    }
  }, [active]);

  const toggleGov = () => {
    setGovOpen((open) => {
      const next = !open;
      try {
        localStorage.setItem(GOV_KEY, next ? '1' : '0');
      } catch {
        // ignore private mode
      }
      return next;
    });
  };
  const activeProviders = state.providers.filter((p) => p.enabled).length;
  const activeMasks = state.maskRules.filter((r) => r.enabled).length;
  const pendingHitl = state.approvals.filter(
    (a) => a.tenantId === state.activeTenantId && a.status === 'pending'
  ).length;
  const tenantRuntimes = state.runtimes.filter(
    (r) => r.tenantId === state.activeTenantId
  ).length;
  const activeTokens = state.scopedTokens.filter(
    (t) => t.tenantId === state.activeTenantId && !t.revoked
  ).length;

  const coreItems: { id: NavSection; label: string; icon: React.ReactNode; badge?: string }[] = [
    {
      id: 'quickstart',
      label: '快速上手',
      icon: <TerminalSquare size={15} />,
    },
    {
      id: 'gateway',
      label: '协议翻译与网关',
      icon: <ArrowLeftRight size={15} />,
      badge: `${state.middlewares.filter((m) => m.enabled).length}`,
    },
    {
      id: 'routing',
      label: '模型路由与故障转移',
      icon: <GitBranch size={15} />,
      badge: String(state.groups.length),
    },
    {
      id: 'masking',
      label: '隐私脱敏',
      icon: <ShieldCheck size={15} />,
      badge: state.maskingEnabled ? `${activeMasks} 规则` : '已关',
    },
    {
      id: 'providers',
      label: '供应商与模型',
      icon: <Layers size={15} />,
      badge: `${activeProviders}/${state.providers.length}`,
    },
    {
      id: 'agents',
      label: 'Agent 接入',
      icon: <Cpu size={15} />,
      badge: `${state.agents.length}+${tenantRuntimes}`,
    },
  ];

  const govItems: { id: NavSection; label: string; icon: React.ReactNode; badge?: string }[] = [
    {
      id: 'workspace',
      label: '人机协作看板',
      icon: <KanbanSquare size={15} />,
      badge: pendingHitl > 0 ? `${pendingHitl} 待审` : undefined,
    },
    {
      id: 'tenants',
      label: '多租户与 RBAC',
      icon: <Building2 size={15} />,
      badge: state.activeRole,
    },
    {
      id: 'remote',
      label: '零信任远程访问',
      icon: <Globe size={15} />,
      badge: `${activeTokens} 令牌`,
    },
    {
      id: 'insights',
      label: '洞察与审计',
      icon: <Activity size={15} />,
    },
    {
      id: 'library',
      label: '资料库',
      icon: <BookOpen size={15} />,
    },
  ];

  const handleNav = (id: NavSection) => {
    onSelect(id);
    onCloseMobile();
  };

  const renderGroup = (
    items: { id: NavSection; label: string; icon: React.ReactNode; badge?: string }[]
  ) => (
    <nav className="nav-list">
      {items.map((item) => (
        <button
          key={item.id}
          id={`nav-${item.id}`}
          className={`nav-item ${active === item.id ? 'active' : ''}`}
          title={item.label}
          onClick={() => handleNav(item.id)}
        >
          <span className="nav-item-left">
            {item.icon}
            <span>{item.label}</span>
          </span>
          {item.badge && <span className="nav-badge tabular">{item.badge}</span>}
        </button>
      ))}
    </nav>
  );

  return (
    <aside className={`sidebar ${mobileOpen ? 'mobile-open' : ''}`} aria-label="主导航">
      <div className="sidebar-nav-scroll">
        <button
          type="button"
          className="brand-row brand-home"
          onClick={() => {
            onOpenWelcome();
            onCloseMobile();
          }}
          aria-label="返回产品入口"
          title="返回产品入口"
        >
          <PicaLogo size={32} />
          <div className="brand-name">
            <span className="brand-title">
              灵鹊 <span className="brand-title-en">Pica</span>
            </span>
            <span className="brand-sub">本机网关 · 安全控制面板</span>
          </div>
        </button>

        <div className="nav-group-label" id="nav-group-core">
          核心使用
        </div>
        {renderGroup(coreItems)}

        <button
          type="button"
          id="nav-group-governance"
          className="nav-group-toggle"
          aria-expanded={govOpen}
          aria-controls="nav-governance-list"
          onClick={toggleGov}
        >
          <span>团队与治理</span>
          <ChevronDown size={14} />
        </button>
        {govOpen && (
          <div id="nav-governance-list">
            {renderGroup(govItems)}
          </div>
        )}
      </div>

      <div className="sidebar-footer">
        <div className="gateway-status-card">
          <div className="gateway-status-top">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className={`status-dot ${localGatewayLive ? 'live' : 'warn'}`} />
              <span id="gateway-mode-label">
                {localGatewayLive ? '本地网关已直连' : '在线演练模式'}
              </span>
            </span>
            <span className="tag tag-mono">v2.0</span>
          </div>
          <div className="gateway-addr" style={{ marginBottom: 8 }}>
            {state.remoteAccess.bindHost}:{state.gatewayPort} · {state.remoteAccess.mode}
          </div>
          {localGatewayLive ? (
            <button
              id="btn-sync-gateway"
              className="btn btn-sm"
              style={{ width: '100%' }}
              onClick={onRefreshGateway}
            >
              同步本机最新状态
            </button>
          ) : (
            <button
              id="btn-connect-gateway"
              className="btn btn-sm"
              style={{ width: '100%' }}
              onClick={onConnectGateway}
            >
              {offerDirectConnect
                ? `连接本地网关 127.0.0.1:${state.gatewayPort}`
                : '查看本地运行指南'}
            </button>
          )}
        </div>

        <div className="sidebar-util-row">
          <button
            id="btn-theme-toggle"
            className="btn btn-sm"
            onClick={onToggleTheme}
            title="切换宣纸浅色 / 夜羽深色"
            style={{ flex: 1 }}
          >
            {state.theme === 'light' ? <Moon size={13} /> : <Sun size={13} />}
            <span>{state.theme === 'light' ? '夜羽' : '宣纸'}</span>
          </button>
          <button
            id="btn-currency-toggle"
            className="btn btn-sm"
            onClick={onToggleCurrency}
            title="切换计费货币"
          >
            {state.currency === 'CNY' ? '¥ CNY' : '$ USD'}
          </button>
          <button
            id="btn-reset-demo"
            className="btn btn-sm btn-icon"
            onClick={onResetDemo}
            title="重置示例数据"
          >
            <RotateCcw size={13} />
          </button>
        </div>
      </div>
    </aside>
  );
};
