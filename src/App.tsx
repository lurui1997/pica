import React, { useEffect, useState } from 'react';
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
import { MenuBarPopover } from './components/MenuBarPopover';
import { ModelPickerModal } from './components/ModelPickerModal';
import { Sidebar, sectionToStudio, type StudioId } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { StudioTabs } from './components/ui/StudioTabs';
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

const STUDIO_SHORTCUTS: Record<string, StudioId> = {
  '1': 'workspace',
  '2': 'agents',
  '3': 'providers',
  '4': 'masking',
  '5': 'remote',
  '6': 'insights',
};

export const App: React.FC = () => {
  const store = usePicaStore();
  const { state } = store;

  const [activeSection, setActiveSection] = useState<NavSection>('workspace');
  const [pickerAgentId, setPickerAgentId] = useState<string | null>(null);
  const [menuBarOpen, setMenuBarOpen] = useState(false);
  const [cliOpen, setCliOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Global ⌘K / Ctrl+K command palette + 1-6 studio shortcuts + Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
        return;
      }
      if (e.key === 'Escape') {
        setCmdOpen(false);
        setPickerAgentId(null);
        setMenuBarOpen(false);
        return;
      }
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (!isTyping && !e.metaKey && !e.ctrlKey && !e.altKey && STUDIO_SHORTCUTS[e.key]) {
        setActiveSection(STUDIO_SHORTCUTS[e.key]);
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

  const activeStudio = sectionToStudio(activeSection);
  const enabledProviders = state.providers.filter((p) => p.enabled).length;
  const enabledMiddlewares = state.middlewares.filter((m) => m.enabled).length;
  const activeMaskRules = state.maskRules.filter((r) => r.enabled).length;

  return (
    <div className="app-shell">
      <Sidebar
        active={activeSection}
        onSelect={setActiveSection}
        state={state}
        localGatewayLive={store.localGatewayLive}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        onSwitchTenant={store.switchTenant}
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
          onSetActiveRole={store.setActiveRole}
        />

        <main
          className="workspace-content"
          style={{ paddingBottom: cliOpen ? 340 : 64 }}
        >
          {/* Studio 1: Collaboration & Projects */}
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

          {/* Studio 2: Runtime Center (Agents + Multi-Runtime Mesh + Library Sync) */}
          {activeStudio === 'agents' && (
            <div className="view-stage">
              <StudioTabs
                activeId={activeSection === 'library' ? 'library' : 'agents'}
                onChange={(id) => setActiveSection(id)}
                tabs={[
                  {
                    id: 'agents',
                    label: '本机 Agents 与多运行时网格',
                    icon: <Cpu size={14} />,
                    badge: `${state.agents.length}+${state.runtimes.filter((r) => r.tenantId === state.activeTenantId).length}`,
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
                onChange={(id) => setActiveSection(id)}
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
                  onUpdateStrategy={store.updateGroupStrategy}
                  onUpdateIntentTarget={store.updateIntentRuleTarget}
                  onSetProviderHealth={store.setProviderHealth}
                />
              ) : activeSection === 'gateway' ? (
                <GatewayView
                  state={state}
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
                onChange={(id) => setActiveSection(id)}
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
              <InsightsView state={state} onCopyText={handleCopy} />
            </div>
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
          onSwitchTenant={store.switchTenant}
          onSetActiveRole={store.setActiveRole}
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
