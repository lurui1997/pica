import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { CliDrawer } from './components/CliDrawer';
import { CommandPalette } from './components/CommandPalette';
import { DemoModeNotice } from './components/DemoModeNotice';
import { LocalRunGuide } from './components/LocalRunGuide';
import { MenuBarPopover } from './components/MenuBarPopover';
import { ModelPickerModal } from './components/ModelPickerModal';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { hashForSection, isKnownSectionHash, sectionFromHash } from './lib/hashRoute';
import { canProbeLocalGateway } from './lib/runtimeEnv';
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

  const [activeSection, setActiveSection] = useState<NavSection>(() =>
    typeof window === 'undefined' ? 'workspace' : sectionFromHash(window.location.hash)
  );
  const [guideOpen, setGuideOpen] = useState(false);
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

  const navigateTo = useCallback((section: NavSection) => {
    setActiveSection(section);
    const next = hashForSection(section);
    if (window.location.hash !== next) {
      window.location.hash = next;
    }
  }, []);

  useEffect(() => {
    if (!isKnownSectionHash(window.location.hash)) {
      const next = hashForSection(sectionFromHash(window.location.hash));
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${window.location.search}${next}`
      );
    }
    const onHash = () => setActiveSection(sectionFromHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const handleCopy = (text: string, label: string) => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    store.notify(label);
  };

  const pickerAgent = pickerAgentId
    ? state.agents.find((a) => a.id === pickerAgentId) ?? null
    : null;

  return (
    <div className="app-shell">
      <Sidebar
        active={activeSection}
        onSelect={navigateTo}
        state={state}
        localGatewayLive={store.localGatewayLive}
        offerDirectConnect={directConnect}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        onToggleTheme={() => store.setTheme(state.theme === 'light' ? 'dark' : 'light')}
        onToggleCurrency={store.toggleCurrency}
        onResetDemo={store.resetDemoState}
        onConnectGateway={() => {
          if (directConnect) void store.connectLocalGateway(false);
          else setGuideOpen(true);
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
        />

        <main
          className={`workspace-content ${activeSection === 'workspace' ? 'workspace-wide' : ''}`}
          style={{ paddingBottom: cliOpen ? 340 : 64 }}
        >
          {!store.localGatewayLive && <DemoModeNotice onNavigate={navigateTo} />}
          <Suspense fallback={<div className="view-fallback">正在展开这一页…</div>}>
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

      {cmdOpen && (
        <CommandPalette
          state={state}
          onNavigate={navigateTo}
          onApplyProfile={store.applyProfile}
          onToggleTheme={() => store.setTheme(state.theme === 'light' ? 'dark' : 'light')}
          onToggleCli={() => setCliOpen((v) => !v)}
          onPickAgent={(id) => setPickerAgentId(id)}
          onClose={() => setCmdOpen(false)}
        />
      )}

      {cliOpen && (
        <CliDrawer
          state={state}
          onClose={() => setCliOpen(false)}
          onSetAgentModel={store.setAgentModel}
          onApplyProfile={store.applyProfile}
          onSetTheme={store.setTheme}
        />
      )}

      {guideOpen && (
        <LocalRunGuide
          port={state.gatewayPort}
          onClose={() => setGuideOpen(false)}
          onCopy={handleCopy}
        />
      )}

      {store.toast && (
        <div className="toast" role="status" aria-live="polite">
          <CheckCircle2 size={15} color="var(--jade)" />
          <span>{store.toast}</span>
        </div>
      )}
    </div>
  );
};

export default App;
