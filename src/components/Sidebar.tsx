import React from 'react';
import {
  Activity,
  ArrowLeftRight,
  BookOpen,
  Cpu,
  GitBranch,
  Layers,
  Moon,
  RotateCcw,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import type { NavSection, PicaState } from '../types/pica';
import { PicaLogo } from './PicaLogo';

interface SidebarProps {
  active: NavSection;
  onSelect: (section: NavSection) => void;
  state: PicaState;
  localGatewayLive: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onToggleTheme: () => void;
  onToggleCurrency: () => void;
  onResetDemo: () => void;
  onConnectGateway: () => void;
  onRefreshGateway: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  active,
  onSelect,
  state,
  localGatewayLive,
  mobileOpen,
  onCloseMobile,
  onToggleTheme,
  onToggleCurrency,
  onResetDemo,
  onConnectGateway,
  onRefreshGateway,
}) => {
  const activeProviders = state.providers.filter((p) => p.enabled).length;
  const activeMasks = state.maskRules.filter((r) => r.enabled).length;

  const coreItems: { id: NavSection; label: string; icon: React.ReactNode; badge?: string }[] = [
    {
      id: 'agents',
      label: 'Agent 控制中心',
      icon: <Cpu size={15} />,
      badge: String(state.agents.length),
    },
    {
      id: 'providers',
      label: '套餐与供应商池',
      icon: <Layers size={15} />,
      badge: `${activeProviders}/${state.providers.length}`,
    },
    {
      id: 'routing',
      label: '智能路由实验室',
      icon: <GitBranch size={15} />,
      badge: String(state.groups.length),
    },
  ];

  const infraItems: { id: NavSection; label: string; icon: React.ReactNode; badge?: string }[] = [
    {
      id: 'masking',
      label: '隐私脱敏引擎',
      icon: <ShieldCheck size={15} />,
      badge: state.maskingEnabled ? `${activeMasks} 规则` : '已关',
    },
    {
      id: 'gateway',
      label: '协议网关与中间件',
      icon: <ArrowLeftRight size={15} />,
      badge: `${state.middlewares.filter((m) => m.enabled).length}`,
    },
    {
      id: 'insights',
      label: '用量与额度洞察',
      icon: <Activity size={15} />,
    },
    {
      id: 'library',
      label: '统一资料库同步',
      icon: <BookOpen size={15} />,
    },
  ];

  const handleNav = (id: NavSection) => {
    onSelect(id);
    onCloseMobile();
  };

  return (
    <aside className={`sidebar ${mobileOpen ? 'mobile-open' : ''}`} aria-label="主导航">
      <div>
        <div className="brand-row">
          <PicaLogo size={32} />
          <div className="brand-name">
            <span className="brand-title">
              灵鹊 <span className="brand-title-en">Pica</span>
            </span>
            <span className="brand-sub">所有套餐 · 一池通用</span>
          </div>
        </div>

        <div className="nav-group-label">调度核心</div>
        <nav className="nav-list">
          {coreItems.map((item) => (
            <button
              key={item.id}
              id={`nav-${item.id}`}
              className={`nav-item ${active === item.id ? 'active' : ''}`}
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

        <div className="nav-group-label">安全与运维</div>
        <nav className="nav-list">
          {infraItems.map((item) => (
            <button
              key={item.id}
              id={`nav-${item.id}`}
              className={`nav-item ${active === item.id ? 'active' : ''}`}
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
            <span className="tag tag-mono">v1.0</span>
          </div>
          <div className="gateway-addr" style={{ marginBottom: 8 }}>
            127.0.0.1:{state.gatewayPort} · 4 协议互通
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
              连接本地网关 127.0.0.1:{state.gatewayPort}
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
