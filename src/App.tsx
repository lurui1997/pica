import React, { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Building2,
  CheckCircle2,
  Cpu,
  GitBranch,
  Layers,
  ShieldCheck,
} from 'lucide-react';
import { CliDrawer } from './components/CliDrawer';
import { CommandPalette } from './components/CommandPalette';
import { DemoModeNotice } from './components/DemoModeNotice';
import { MenuBarPopover } from './components/MenuBarPopover';
import { ModelPickerModal } from './components/ModelPickerModal';
import { sectionToStudio, Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { StudioTabs } from './components/ui/StudioTabs';
import { WelcomeView } from './components/views/WelcomeView';
import {
  hashForSection,
  hashToken,
  resolveSurface,
  sectionFromToken,
  type AppSurface,
} from './lib/hashRoute';
import { canProbeLocalGateway, wantsLocalConsole } from './lib/runtimeEnv';
import { usePicaStore } from './store/usePicaStore';
import type { NavSection } from './types/pica';

const QuickstartView = lazy(() =>
  import('./components/views/QuickstartView').then((m) => ({ default: m.QuickstartView }))
);
const WorkspaceView = lazy(() =>
  import('./components/views/WorkspaceView').then((m) => ({ default: m.WorkspaceView }))
);
const AgentsView = lazy(() =>
  import('./components/views/AgentsView').then((m) => ({ default: m.AgentsView }))
);
const ProvidersView = lazy(() =>
  import('./components/views/ProvidersView').then((m) => ({ default: m.ProvidersView }))
);
const RoutingView = lazy(() =>
  import('./components/views/RoutingView').then((m) => ({ default: m.RoutingView }))
);
const RemoteAccessView = lazy(() =>
  import('./components/views/RemoteAccessView').then((m) => ({ default: m.RemoteAccessView }))
);
const TenantsSecurityView = lazy(() =>
  import('./components/views/TenantsSecurityView').then((m) => ({
    default: m.TenantsSecurityView,
  }))
);
const MaskingView = lazy(() =>
  import('./components/views/MaskingView').then((m) => ({ default: m.MaskingView }))
);
const GatewayView = lazy(() =>
  import('./components/views/GatewayView').then((m) => ({ default: m.GatewayView }))
);
const InsightsView = lazy(() =>
  import('./components/views/InsightsView').then((m) => ({ default: m.InsightsView }))
);
const LibraryView = lazy(() =>
  import('./components/views/LibraryView').then((m) => ({ default: m.LibraryView }))
);

const STUDIO_SHORTCUTS: NavSection[] = [
  'workspace',
  'agents',
  'providers',
  'masking',
  'remote',
  'insights',
];

export const App: React.FC = () => {
  const store = usePicaStore();
  const { state } = store;

  const [surface, setSurface] = useState<AppSurface>(() =>
    typeof window === 'undefined'
      ? { kind: 'console', section: 'workspace' }
      : resolveSurface({
          hostname: window.location.hostname,
          search: window.location.search,
          hash: window.location.hash,
        })
  );
  const directConnect = canProbeLocalGateway();
  const [pickerAgentId, setPickerAgentId] = useState<string | null>(null);
  const [menuBarOpen, setMenuBarOpen] = useState(false);
  const [cliOpen, setCliOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const readSurface = useCallback(
    () =>
      resolveSurface({
        hostname: window.location.hostname,
        search: window.location.search,
        hash: window.location.hash,
      }),
    []
  );

  const syncSurface = useCallback(() => {
    const next = readSurface();
    setSurface(next);
    if (next.kind !== 'console') return;
    const token = hashToken(window.location.hash);
    const canonical = hashForSection(next.section);
    const unknown = token !== '' && token !== 'welcome' && sectionFromToken(token) === null;
    const shouldRewrite = token === '' || token === 'setup' || unknown;
    const local = wantsLocalConsole(window.location.hostname, window.location.search);
    if (shouldRewrite && (token === 'setup' || local) && window.location.hash !== canonical) {
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${window.location.search}${canonical}`
      );
    }
  }, [readSurface]);

  const openConsole = useCallback((section: NavSection) => {
    const next = hashForSection(section);
    if (window.location.hash !== next) {
      window.location.hash = next;
    } else {
      setSurface({ kind: 'console', section });
    }
  }, []);

  const openLanding = useCallback(() => {
    const next = '#/welcome';
    if (window.location.hash !== next) {
      window.location.hash = next;
    } else {
      setSurface({ kind: 'landing' });
    }
  }, []);

  useEffect(() => {
    syncSurface();
    window.addEventListener('hashchange', syncSurface);
    return () => window.removeEventListener('hashchange', syncSurface);
  }, [syncSurface]);

  useEffect(() => {
    document.title =
      surface.kind === 'landing'
        ? '灵鹊 Pica — 跑在你本机的 AI Agent 网关'
        : '灵鹊 Pica 控制台';
  }, [surface.kind]);

  // Global keyboard shortcuts: ⌘K / Ctrl+K, 1–6 Studio switch, Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
        return;
      }
      if (e.key === 'Escape') {
        setCmdOpen(false);
        setMenuBarOpen(false);
        setPickerAgentId(null);
        return;
      }
      if (surface.kind !== 'console') return;
      const target = e.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (!isEditing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const idx = Number(e.key) - 1;
        if (idx >= 0 && idx < STUDIO_SHORTCUTS.length) {
          openConsole(STUDIO_SHORTCUTS[idx]);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [surface.kind, openConsole]);

  const handleCopy = (text: string, label: string) => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    store.notify(label);
  };

  const pickerAgent = pickerAgentId
    ? state.agents.find((a) => a.id === pickerAgentId) ?? null
    : null;

  const activeSection: NavSection = surface.kind === 'console' ? surface.section : 'quickstart';
  const activeStudio = sectionToStudio(activeSection);
  const toggleTheme = () => store.setTheme(state.theme === 'light' ? 'dark' : 'light');

  const tenantRuntimeCount = state.runtimes.filter(
    (r) => r.tenantId === state.activeTenantId
  ).length;
  const enabledProviders = state.providers.filter((p) => p.enabled).length;
  const enabledMiddlewares = state.middlewares.filter((m) => m.enabled).length;
  const activeMaskRules = state.maskRules.filter((r) => r.enabled).length;

  const commandPalette = cmdOpen ? (
    <CommandPalette
      state={state}
      onNavigate={openConsole}
      onApplyProfile={store.applyProfile}
      onSwitchTenant={store.switchTenant}
      onSetActiveRole={store.setActiveRole}
      onToggleTheme={toggleTheme}
      onToggleCli={() => setCliOpen((v) => !v)}
      onPickAgent={(id) => setPickerAgentId(id)}
      onOpenWelcome={openLanding}
      onClose={() => setCmdOpen(false)}
    />
  ) : null;

  const toast = store.toast ? (
    <div className="toast" role="status" aria-live="polite">
      <CheckCircle2 size={15} color="var(--jade)" />
      <span>{store.toast}</span>
    </div>
  ) : null;

  if (surface.kind === 'landing') {
    return (
      <>
        <WelcomeView
          theme={state.theme}
          showLocalShortcut={directConnect}
          onToggleTheme={toggleTheme}
          onOpenQuickstart={() => openConsole('quickstart')}
          onOpenDemo={() => openConsole('gateway')}
          onOpenConsole={() => openConsole('workspace')}
        />
        {commandPalette}
        {toast}
      </>
    );
  }

  return (
    <div className="app-shell">
      <Sidebar
        active={activeSection}
        onSelect={openConsole}
        onOpenWelcome={openLanding}
        state={state}
        localGatewayLive={store.localGatewayLive}
        offerDirectConnect={directConnect}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        onSwitchTenant={store.switchTenant}
        onToggleTheme={toggleTheme}
        onToggleCurrency={store.toggleCurrency}
        onResetDemo={store.resetDemoState}
        onConnectGateway={() => {
          if (directConnect) void store.connectLocalGateway(false);
          else openConsole('quickstart');
        }}
        onRefreshGateway={() => {
          void store.refreshFromGateway();
        }}
      />

      {mobileNavOpen && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 15 }}
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      <div className="main-column">
        <TopBar
          active={activeSection}
          state={state}
          menuBarOpen={menuBarOpen}
          cliOpen={cliOpen}
          onToggleMenuBar={() => setMenuBarOpen((v) => !v)}
          onToggleCli={() => setCliOpen((v) => !v)}
          onOpenCommandPalette={() => setCmdOpen(true)}
          onOpenMobileSidebar={() => setMobileNavOpen(true)}
          onSetActiveRole={store.setActiveRole}
        />

        <main
          className={`workspace-content ${activeStudio === 'workspace' ? 'workspace-wide' : ''}`}
          style={{ paddingBottom: cliOpen ? 340 : 64 }}
        >
          {!store.localGatewayLive && activeSection !== 'quickstart' && (
            <DemoModeNotice onNavigate={openConsole} />
          )}

          <Suspense fallback={<div className="view-fallback">正在展开这一页…</div>}>
            {activeStudio === 'quickstart' && (
              <div className="view-stage">
                <QuickstartView
                  port={state.gatewayPort}
                  canProbe={directConnect}
                  onCopy={handleCopy}
                />
              </div>
            )}

            {/* Studio 1: Human-AI Collaboration Workspace */}
            {activeStudio === 'workspace' && (
              <WorkspaceView
                state={state}
                onSelectProject={store.selectProject}
                onCreateProject={store.createProject}
                onUpdateProject={store.updateProject}
                onCreateTask={store.createTask}
                onMoveTaskStatus={store.moveTaskStatus}
                onAddTaskComment={store.addTaskComment}
                onDecideApproval={store.decideApproval}
                onCopyText={handleCopy}
              />
            )}

            {/* Studio 2: Runtime Center (Agents + Runtime Mesh + Unified Library) */}
            {activeStudio === 'agents' && (
              <div className="view-stage">
                <StudioTabs
                  activeId={activeSection === 'library' ? 'library' : 'agents'}
                  onChange={(id) => openConsole(id)}
                  tabs={[
                    {
                      id: 'agents',
                      label: '本机 Agents 与多运行时网格',
                      icon: <Cpu size={14} />,
                      badge: state.agents.length + tenantRuntimeCount,
                    },
                    {
                      id: 'library',
                      label: '统一资料库与 MCP 同步',
                      icon: <BookOpen size={14} />,
                      badge: state.mcpServers.filter((m) => m.enabled).length,
                    },
                  ]}
                />

                {activeSection === 'library' ? (
                  <LibraryView
                    state={state}
                    localGatewayLive={store.localGatewayLive}
                    onToggleTarget={store.toggleLibraryTarget}
                    onToggleEnabled={store.toggleLibraryEnabled}
                    onSyncDisk={() => {
                      void store.syncLibraryNow();
                    }}
                    onCopyText={handleCopy}
                  />
                ) : (
                  <AgentsView
                    state={state}
                    localGatewayLive={store.localGatewayLive}
                    onOpenPicker={(id) => setPickerAgentId(id)}
                    onRestoreNative={store.restoreAgentNative}
                    onSetEffort={store.setAgentEffort}
                    onApplyProfile={store.applyProfile}
                    onSaveProfile={store.saveCurrentAsProfile}
                    onScanAgents={() => {
                      void store.scanLocalAgents();
                    }}
                    onFetchRealDiff={store.fetchRealAgentDiff}
                    onCopyText={handleCopy}
                    onAddRuntime={store.addRuntime}
                    onProbeRuntime={(id) => {
                      void store.probeRuntime(id);
                    }}
                  />
                )}
              </div>
            )}

            {/* Studio 3: Models & Gateway (Providers + Routing Lab + Protocol Gateway) */}
            {activeStudio === 'providers' && (
              <div className="view-stage">
                <StudioTabs
                  activeId={
                    activeSection === 'routing'
                      ? 'routing'
                      : activeSection === 'gateway'
                        ? 'gateway'
                        : 'providers'
                  }
                  onChange={(id) => openConsole(id)}
                  tabs={[
                    {
                      id: 'providers',
                      label: '套餐与供应商池',
                      icon: <Layers size={14} />,
                      badge: `${enabledProviders}/${state.providers.length}`,
                    },
                    {
                      id: 'routing',
                      label: '智能路由实验室',
                      icon: <GitBranch size={14} />,
                      badge: state.groups.length,
                    },
                    {
                      id: 'gateway',
                      label: '协议转换与中间件',
                      icon: <ArrowLeftRight size={14} />,
                      badge: enabledMiddlewares,
                    },
                  ]}
                />

                {activeSection === 'routing' ? (
                  <RoutingView
                    state={state}
                    interactiveDrill={!store.localGatewayLive}
                    onUpdateStrategy={store.updateGroupStrategy}
                    onUpdateIntentTarget={store.updateIntentRuleTarget}
                    onSetProviderHealth={store.setProviderHealth}
                  />
                ) : activeSection === 'gateway' ? (
                  <GatewayView
                    state={state}
                    interactiveDrill={!store.localGatewayLive}
                    onToggleMiddleware={store.toggleMiddleware}
                    onUpdateMiddlewareConfig={store.updateMiddlewareConfig}
                    onToggleLanShare={store.toggleLanShare}
                    onCopyText={handleCopy}
                  />
                ) : (
                  <ProvidersView
                    state={state}
                    localGatewayLive={store.localGatewayLive}
                    onToggleProvider={store.toggleProvider}
                    onSetHealth={store.setProviderHealth}
                    onAddProvider={store.addProvider}
                    onUpdateKey={(id, key) => {
                      void store.updateProviderKey(id, key);
                    }}
                    onTestConnection={(id) => {
                      void store.testProviderConnection(id);
                    }}
                    onNotify={store.notify}
                  />
                )}
              </div>
            )}

            {/* Studio 4: Security & Governance (Privacy Masking + Multi-Tenant RBAC & Audit) */}
            {activeStudio === 'masking' && (
              <div className="view-stage">
                <StudioTabs
                  activeId={activeSection === 'tenants' ? 'tenants' : 'masking'}
                  onChange={(id) => openConsole(id)}
                  tabs={[
                    {
                      id: 'masking',
                      label: '隐私脱敏引擎',
                      icon: <ShieldCheck size={14} />,
                      badge: `${activeMaskRules} 规则`,
                    },
                    {
                      id: 'tenants',
                      label: '多租户、RBAC 与审计日志',
                      icon: <Building2 size={14} />,
                      badge: `${state.tenants.length} 租户`,
                    },
                  ]}
                />

                {activeSection === 'tenants' ? (
                  <TenantsSecurityView
                    state={state}
                    onSwitchTenant={store.switchTenant}
                    onSetActiveRole={store.setActiveRole}
                    onCreateTenant={store.createTenant}
                    onUpdateTenantPolicy={store.updateTenantPolicy}
                  />
                ) : (
                  <MaskingView
                    state={state}
                    onToggleEnabled={store.toggleMaskingEnabled}
                    onToggleLocalNer={store.toggleLocalNer}
                    onUpdateRule={store.updateMaskRule}
                    onAddCustomWord={store.addCustomMaskWord}
                    onRemoveCustomWord={store.removeCustomMaskWord}
                    onAddNeverMask={store.addNeverMaskItem}
                    onRemoveNeverMask={store.removeNeverMaskItem}
                    onPushAudit={store.pushMaskAudit}
                    onNotify={store.notify}
                  />
                )}
              </div>
            )}

            {/* Studio 5: Zero-Trust Remote Access & Scoped Tokens */}
            {activeStudio === 'remote' && (
              <div className="view-stage">
                <RemoteAccessView
                  state={state}
                  onUpdateRemoteAccess={store.updateRemoteAccess}
                  onIssueToken={store.issueScopedToken}
                  onRevokeToken={store.revokeScopedToken}
                  onCopyText={handleCopy}
                />
              </div>
            )}

            {/* Studio 6: Usage & Cost Insights */}
            {activeStudio === 'insights' && (
              <div className="view-stage">
                <InsightsView
                  state={state}
                  interactiveDrill={!store.localGatewayLive}
                  localGatewayLive={store.localGatewayLive}
                  gatewayBaseUrl={store.gatewayBaseUrl}
                  onCopyText={handleCopy}
                />
              </div>
            )}
          </Suspense>
        </main>
      </div>

      {menuBarOpen && (
        <MenuBarPopover
          state={state}
          onClose={() => setMenuBarOpen(false)}
          onPickAgentModel={(id) => {
            setMenuBarOpen(false);
            setPickerAgentId(id);
          }}
          onApplyProfile={store.applyProfile}
          onToggleMasking={store.toggleMaskingEnabled}
        />
      )}

      {pickerAgent && (
        <ModelPickerModal
          agent={pickerAgent}
          state={state}
          onSelect={(slug) => store.setAgentModel(pickerAgent.id, slug)}
          onRestoreNative={() => store.restoreAgentNative(pickerAgent.id)}
          onClose={() => setPickerAgentId(null)}
        />
      )}

      {commandPalette}

      {cliOpen && (
        <CliDrawer
          state={state}
          onClose={() => setCliOpen(false)}
          onSetAgentModel={store.setAgentModel}
          onApplyProfile={store.applyProfile}
          onSetTheme={store.setTheme}
        />
      )}

      {toast}
    </div>
  );
};

export default App;
