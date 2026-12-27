import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Building2,
  Check,
  ChevronsUpDown,
  Compass,
  Cpu,
  Globe,
  KanbanSquare,
  Layers,
  Lock,
  Moon,
  RotateCcw,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import type { NavSection, PicaState } from '../types/pica';
import { PicaLogo } from './PicaLogo';

export type StudioId =
  | 'quickstart'
  | 'workspace'
  | 'agents'
  | 'providers'
  | 'masking'
  | 'remote'
  | 'insights';

export function sectionToStudio(section: NavSection): StudioId {
  if (section === 'library') return 'agents';
  if (section === 'routing' || section === 'gateway') return 'providers';
  if (section === 'tenants') return 'masking';
  return section;
}

interface SidebarProps {
  active: NavSection;
  onSelect: (section: NavSection) => void;
  onOpenWelcome: () => void;
  state: PicaState;
  localGatewayLive: boolean;
  offerDirectConnect: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSwitchTenant: (tenantId: string) => void;
  onToggleTheme: () => void;
  onToggleCurrency: () => void;
  onResetDemo: () => void;
  onConnectGateway: () => void;
  onRefreshGateway: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  active,
  onSelect,
  onOpenWelcome,
  state,
  localGatewayLive,
  offerDirectConnect,
  mobileOpen,
  onCloseMobile,
  onSwitchTenant,
  onToggleTheme,
  onToggleCurrency,
  onResetDemo,
  onConnectGateway,
  onRefreshGateway,
}) => {
  const [tenantMenuOpen, setTenantMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!tenantMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setTenantMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [tenantMenuOpen]);

  const activeStudio = sectionToStudio(active);
  const activeTenant =
    state.tenants.find((t) => t.id === state.activeTenantId) ?? state.tenants[0];
  const pendingHitl = state.approvals.filter(
    (a) => a.tenantId === state.activeTenantId && a.status === 'pending'
  ).length;
  const tenantRuntimes = state.runtimes.filter(
    (r) => r.tenantId === state.activeTenantId
  ).length;
  const activeProviders = state.providers.filter((p) => p.enabled).length;
  const activeTokens = state.scopedTokens.filter(
    (t) => t.tenantId === state.activeTenantId && !t.revoked
  ).length;

  const primaryStudios: {
    id: StudioId;
    label: string;
    icon: React.ReactNode;
    badge?: string;
    keyHint: string;
  }[] = [
    {
      id: 'workspace',
      label: '协作工作台',
      icon: <KanbanSquare size={15} />,
      badge: pendingHitl > 0 ? `${pendingHitl} 待审` : undefined,
      keyHint: '1',
    },
    {
      id: 'agents',
      label: '运行时中心',
      icon: <Cpu size={15} />,
      badge: `${state.agents.length + tenantRuntimes}`,
      keyHint: '2',
    },
    {
      id: 'providers',
      label: '模型与网关',
      icon: <Layers size={15} />,
      badge: `${activeProviders}/${state.providers.length}`,
      keyHint: '3',
    },
  ];

  const governStudios: {
    id: StudioId;
    label: string;
    icon: React.ReactNode;
    badge?: string;
    keyHint: string;
  }[] = [
    {
      id: 'masking',
      label: '安全与脱敏',
      icon: <ShieldCheck size={15} />,
      badge: activeTenant?.securityPolicy.enforcePrivacyMasking
        ? '已锁'
        : state.maskingEnabled
          ? '开启'
          : '已关',
      keyHint: '4',
    },
    {
      id: 'remote',
      label: '远程接入',
      icon: <Globe size={15} />,
      badge: `${activeTokens} 令牌`,
      keyHint: '5',
    },
    {
      id: 'insights',
      label: '用量洞察',
      icon: <Activity size={15} />,
      keyHint: '6',
    },
  ];

  const handleNav = (id: NavSection) => {
    onSelect(id);
    onCloseMobile();
  };

  const renderGroup = (items: typeof primaryStudios) => (
    <nav className="nav-list">
      {items.map((item) => (
        <button
          key={item.id}
          id={`nav-${item.id}`}
          className={`nav-item ${activeStudio === item.id ? 'active' : ''}`}
          onClick={() => handleNav(item.id)}
          title={`${item.label} (快捷键 ${item.keyHint})`}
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
      <div>
        <button
          type="button"
          className="brand-row"
          style={{
            paddingBottom: 14,
            width: '100%',
            textAlign: 'left',
            cursor: 'pointer',
          }}
          onClick={() => {
            onOpenWelcome();
            onCloseMobile();
          }}
          title="返回灵鹊 Pica 产品入口"
        >
          <PicaLogo size={31} />
          <div className="brand-name">
            <span className="brand-title">
              灵鹊 <span className="brand-title-en">Pica</span>
            </span>
            <span className="brand-sub">人机协作 · 多运行时网关</span>
          </div>
        </button>

        {/* Bespoke Tenant Context Switcher (pinned above scroll area so popover never clips) */}
        <div className="tenant-switcher-wrap" ref={menuRef}>
          <button
            id="sidebar-tenant-switcher"
            className="tenant-switcher-btn"
            onClick={() => setTenantMenuOpen((v) => !v)}
            aria-expanded={tenantMenuOpen}
            aria-haspopup="listbox"
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <Building2
                size={15}
                color={
                  activeTenant?.tier === 'regulated' ? 'var(--ochre)' : 'var(--accent)'
                }
                style={{ flexShrink: 0 }}
              />
              <div className="tenant-switcher-meta">
                <span className="tenant-switcher-name">
                  {activeTenant?.name.split('·')[0].trim() ?? '默认租户'}
                </span>
                <span className="tenant-switcher-tier">
                  {activeTenant?.tier === 'regulated' ? (
                    <>
                      <Lock size={10} /> 合规锁域 · {activeTenant.slug}
                    </>
                  ) : (
                    <>研发域 · {activeTenant?.slug}</>
                  )}
                </span>
              </div>
            </div>
            <ChevronsUpDown size={14} color="var(--ink-muted)" style={{ flexShrink: 0 }} />
          </button>

          {tenantMenuOpen && (
            <div className="tactile-menu" role="listbox" aria-label="切换组织租户">
              <div
                style={{
                  fontSize: 10.5,
                  fontWeight: 600,
                  color: 'var(--ink-muted)',
                  padding: '4px 8px 6px',
                  letterSpacing: '0.04em',
                }}
              >
                切换隔离租户域
              </div>
              {state.tenants.map((t) => {
                const selected = t.id === state.activeTenantId;
                return (
                  <button
                    key={t.id}
                    id={`tenant-option-${t.id}`}
                    className={`tactile-menu-item ${selected ? 'active' : ''}`}
                    onClick={() => {
                      onSwitchTenant(t.id);
                      setTenantMenuOpen(false);
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-primary)' }}>
                        {t.name.split('·')[0].trim()}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                        {t.tier === 'regulated' ? '强制脱敏锁 + 独立密钥' : '灵活研发共享池'} ·{' '}
                        {t.slug}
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
              <div
                style={{
                  borderTop: '1px solid var(--border-subtle)',
                  marginTop: 4,
                  paddingTop: 4,
                }}
              >
                <button
                  className="tactile-menu-item"
                  onClick={() => {
                    setTenantMenuOpen(false);
                    handleNav('tenants');
                  }}
                >
                  <span style={{ fontSize: 12, color: 'var(--accent)', fontWeight: 500 }}>
                    管理多租户、RBAC 与审计 →
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="sidebar-nav-scroll">
        <div className="nav-group-label" style={{ paddingTop: 6 }}>
          协同与执行
        </div>
        {renderGroup(primaryStudios)}

        <div className="nav-group-label">安全与可观测</div>
        {renderGroup(governStudios)}

        {!localGatewayLive && (
          <div style={{ marginTop: 10 }}>
            <button
              id="nav-quickstart"
              className={`nav-item ${activeStudio === 'quickstart' ? 'active' : ''}`}
              onClick={() => handleNav('quickstart')}
              title="3 步接入本机网关"
            >
              <span className="nav-item-left">
                <Compass size={15} />
                <span>快速接入指南</span>
              </span>
            </button>
          </div>
        )}
      </div>

      <div className="sidebar-footer">
        <div className="gateway-status-card">
          <div className="gateway-status-top">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 600 }}>
              <span className={`status-dot ${localGatewayLive ? 'live' : 'warn'}`} />
              {localGatewayLive ? '本地网关已直连' : '在线体验模式'}
            </span>
            <span className="tag tag-mono" style={{ padding: '1px 6px' }}>
              v2.1
            </span>
          </div>
          <div className="gateway-status-sub tabular">
            {localGatewayLive
              ? `127.0.0.1:${state.gatewayPort} · ${state.remoteAccess.mode}`
              : '浏览器沙盒 · 未连接本机'}
          </div>
          {localGatewayLive ? (
            <button
              id="btn-refresh-gateway"
              className="btn btn-sm"
              style={{ width: '100%' }}
              onClick={onRefreshGateway}
            >
              同步本机最新状态
            </button>
          ) : (
            <button
              id="btn-connect-gateway"
              className="btn btn-sm btn-accent"
              style={{ width: '100%' }}
              onClick={onConnectGateway}
            >
              {offerDirectConnect ? '连接本机网关 (:3425)' : '3 步部署本机网关'}
            </button>
          )}
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          <button
            id="btn-theme-toggle"
            className="btn btn-sm"
            style={{ flex: 1 }}
            onClick={onToggleTheme}
            title="切换宣纸浅色 / 夜羽深色"
          >
            {state.theme === 'light' ? <Moon size={13} /> : <Sun size={13} />}
            <span>{state.theme === 'light' ? '夜羽' : '宣纸'}</span>
          </button>
          <button
            id="btn-currency-toggle"
            className="btn btn-sm"
            onClick={onToggleCurrency}
            title="切换计费展示币种"
          >
            {state.currency === 'CNY' ? '¥ CNY' : '$ USD'}
          </button>
          <button
            id="btn-reset-demo"
            className="btn btn-sm btn-icon"
            onClick={onResetDemo}
            title="重置为初始默认状态"
            aria-label="重置"
          >
            <RotateCcw size={13} />
          </button>
        </div>
      </div>
    </aside>
  );
};
