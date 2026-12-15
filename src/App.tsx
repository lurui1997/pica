import React, { useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { CliDrawer } from './components/CliDrawer';
import { CommandPalette } from './components/CommandPalette';
import { MenuBarPopover } from './components/MenuBarPopover';
import { ModelPickerModal } from './components/ModelPickerModal';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { AgentsView } from './components/views/AgentsView';
import { GatewayView } from './components/views/GatewayView';
import { InsightsView } from './components/views/InsightsView';
import { LibraryView } from './components/views/LibraryView';
import { MaskingView } from './components/views/MaskingView';
import { ProvidersView } from './components/views/ProvidersView';
import { RemoteAccessView } from './components/views/RemoteAccessView';
import { RoutingView } from './components/views/RoutingView';
import { TenantsSecurityView } from './components/views/TenantsSecurityView';
import { WorkspaceView } from './components/views/WorkspaceView';
import { usePicaStore } from './store/usePicaStore';
import type { NavSection } from './types/pica';

export const App: React.FC = () => {
  const store = usePicaStore();
  const { state } = store;

  const [activeSection, setActiveSection] = useState<NavSection>('workspace');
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
        onSelect={setActiveSection}
        state={state}
        localGatewayLive={store.localGatewayLive}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        onToggleTheme={() => store.setTheme(state.theme === 'light' ? 'dark' : 'light')}
        onToggleCurrency={store.toggleCurrency}
        onResetDemo={store.resetDemoState}
        onConnectGateway={() => {
          void store.connectLocalGateway(false);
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
          className="workspace-content"
          style={{ paddingBottom: cliOpen ? 340 : 64 }}
        >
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
          onNavigate={setActiveSection}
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
