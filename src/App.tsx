import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { CliDrawer } from './components/CliDrawer';
import { CommandPalette } from './components/CommandPalette';
import { DemoModeNotice } from './components/DemoModeNotice';
import { MenuBarPopover } from './components/MenuBarPopover';
import { ModelPickerModal } from './components/ModelPickerModal';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { QuickstartView } from './components/views/QuickstartView';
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
  import('./components/views/TenantsSecurityView').then((m) => ({ default: m.TenantsSecurityView }))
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

  // Global ⌘K / Ctrl+K command palette shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
      if (e.key === 'Escape') {
        setCmdOpen(false);
        setPickerAgentId(null);
        setMenuBarOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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
  const toggleTheme = () => store.setTheme(state.theme === 'light' ? 'dark' : 'light');

  const commandPalette = cmdOpen ? (
    <CommandPalette
      state={state}
      onNavigate={openConsole}
      onApplyProfile={store.applyProfile}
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
          style={{ zIndex: 18 }}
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
          onApplyProfile={store.applyProfile}
          onSwitchTenant={store.switchTenant}
          onSetActiveRole={store.setActiveRole}
          onOpenWelcome={openLanding}
        />

        <main
          className={`workspace-content ${activeSection === 'workspace' ? 'workspace-wide' : ''}`}
          style={{ paddingBottom: cliOpen ? 340 : 64 }}
        >
          {!store.localGatewayLive && activeSection !== 'quickstart' && (
            <DemoModeNotice onNavigate={openConsole} />
          )}
          <Suspense fallback={<div className="view-fallback">正在展开这一页…</div>}>
          {activeSection === 'quickstart' && (
            <QuickstartView
              port={state.gatewayPort}
              canProbe={directConnect}
              onCopy={handleCopy}
            />
          )}

          {activeSection === 'workspace' && (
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

          {activeSection === 'agents' && (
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

          {activeSection === 'providers' && (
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

          {activeSection === 'routing' && (
            <RoutingView
              state={state}
              onUpdateStrategy={store.updateGroupStrategy}
              onUpdateIntentTarget={store.updateIntentRuleTarget}
              onSetProviderHealth={store.setProviderHealth}
            />
          )}

          {activeSection === 'remote' && (
            <RemoteAccessView
              state={state}
              onUpdateRemoteAccess={store.updateRemoteAccess}
              onIssueToken={store.issueScopedToken}
              onRevokeToken={store.revokeScopedToken}
              onCopyText={handleCopy}
            />
          )}

          {activeSection === 'tenants' && (
            <TenantsSecurityView
              state={state}
              onSwitchTenant={store.switchTenant}
              onSetActiveRole={store.setActiveRole}
              onCreateTenant={store.createTenant}
              onUpdateTenantPolicy={store.updateTenantPolicy}
            />
          )}

          {activeSection === 'masking' && (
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

          {activeSection === 'gateway' && (
            <GatewayView
              state={state}
              onToggleMiddleware={store.toggleMiddleware}
              onUpdateMiddlewareConfig={store.updateMiddlewareConfig}
              onToggleLanShare={store.toggleLanShare}
              onCopyText={handleCopy}
            />
          )}

          {activeSection === 'insights' && (
            <InsightsView state={state} onCopyText={handleCopy} />
          )}

          {activeSection === 'library' && (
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
