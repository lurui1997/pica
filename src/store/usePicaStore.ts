import { useCallback, useEffect, useState } from 'react';
import { INITIAL_STATE } from '../data/seed';
import {
  addTaskCommentInState,
  createProjectInState,
  createTaskInState,
  decideApprovalInState,
  moveTaskStatusInState,
  type CreateProjectInput,
  type CreateTaskInput,
} from '../engine/collaboration';
import type { DiffLine } from '../engine/configDiff';
import { hasPermission } from '../engine/rbac';
import { picaApi, type ApiContextHeaders } from '../services/api';
import type {
  MaskAction,
  MaskAuditEntry,
  PicaState,
  ProjectItem,
  ProviderHealth,
  ProviderItem,
  RbacPermission,
  ReasoningEffort,
  RemoteAccessConfig,
  RoutingStrategy,
  RuntimeKind,
  RuntimeNode,
  ScopedAccessToken,
  SecurityAuditEvent,
  TaskStatus,
  TenantItem,
  TenantRole,
  TenantSecurityPolicy,
  TokenScope,
} from '../types/pica';

const STORAGE_KEY = 'pica_control_plane_state_v2';

function loadInitialState(): PicaState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return INITIAL_STATE;
    const parsed = JSON.parse(raw) as Partial<PicaState>;
    return {
      ...INITIAL_STATE,
      ...parsed,
      tenants: parsed.tenants?.length ? parsed.tenants : INITIAL_STATE.tenants,
      projects: parsed.projects?.length ? parsed.projects : INITIAL_STATE.projects,
      tasks: parsed.tasks?.length ? parsed.tasks : INITIAL_STATE.tasks,
      approvals: parsed.approvals?.length ? parsed.approvals : INITIAL_STATE.approvals,
      runtimes: parsed.runtimes?.length ? parsed.runtimes : INITIAL_STATE.runtimes,
      remoteAccess: parsed.remoteAccess
        ? { ...INITIAL_STATE.remoteAccess, ...parsed.remoteAccess }
        : INITIAL_STATE.remoteAccess,
      scopedTokens: parsed.scopedTokens?.length
        ? parsed.scopedTokens
        : INITIAL_STATE.scopedTokens,
      securityAudit: parsed.securityAudit?.length
        ? parsed.securityAudit
        : INITIAL_STATE.securityAudit,
    };
  } catch {
    return INITIAL_STATE;
  }
}

export function usePicaStore() {
  const [state, setState] = useState<PicaState>(loadInitialState);
  const [toast, setToast] = useState<string | null>(null);
  const [localGatewayLive, setLocalGatewayLive] = useState(false);
  const [gatewayBaseUrl, setGatewayBaseUrl] = useState<string>(() => {
    if (typeof window !== 'undefined' && window.location.port === '3425') {
      return window.location.origin;
    }
    return 'http://127.0.0.1:3425';
  });

  const notify = useCallback((message: string) => {
    setToast(message);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!localGatewayLive) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      } catch {
        // ignore quota errors
      }
    }
    document.documentElement.setAttribute('data-theme', state.theme);
  }, [state, localGatewayLive]);

  const apiCtx = useCallback(
    (): ApiContextHeaders => ({
      tenantId: state.activeTenantId,
      projectId: state.activeProjectId,
      role: state.activeRole,
    }),
    [state.activeTenantId, state.activeProjectId, state.activeRole]
  );

  const checkRoleOrDeny = useCallback(
    (perm: RbacPermission, actionLabel: string, target: string): boolean => {
      if (hasPermission(state.activeRole, perm)) return true;
      const denyEv: SecurityAuditEvent = {
        id: `aud-${Date.now().toString(36)}`,
        timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        tenantId: state.activeTenantId,
        actor: `Role Simulator (${state.activeRole})`,
        actorRole: state.activeRole,
        action: `rbac:denied`,
        target,
        sourceIp: '127.0.0.1',
        outcome: 'deny',
        detail: `角色「${state.activeRole}」缺少 ${perm} 权限，拒绝执行「${actionLabel}」。`,
      };
      if (!localGatewayLive) {
        setState((s) => ({
          ...s,
          securityAudit: [denyEv, ...s.securityAudit].slice(0, 80),
        }));
      }
      notify(`权限拒绝 (${state.activeRole})：无权执行「${actionLabel}」(需 ${perm})`);
      return false;
    },
    [localGatewayLive, notify, state.activeRole, state.activeTenantId]
  );

  const connectLocalGateway = useCallback(
    async (silent = false) => {
      const targetUrl =
        typeof window !== 'undefined' && window.location.port === String(state.gatewayPort)
          ? window.location.origin
          : `http://127.0.0.1:${state.gatewayPort}`;
      try {
        const health = await picaApi.health(targetUrl);
        if (!health.ok) throw new Error('Gateway unhealthy');
        const liveState = await picaApi.getState(targetUrl);
        setGatewayBaseUrl(targetUrl);
        setLocalGatewayLive(true);
        setState(liveState);
        if (!silent) notify(`已直连本地网关 (${targetUrl})`);
        return true;
      } catch {
        setLocalGatewayLive(false);
        if (!silent) notify(`未能连接 127.0.0.1:${state.gatewayPort}，请先在本机运行 npm start`);
        return false;
      }
    },
    [notify, state.gatewayPort]
  );

  const disconnectLocalGateway = useCallback(() => {
    setLocalGatewayLive(false);
    setState(loadInitialState());
    notify('已切换回浏览器离线演练模式');
  }, [notify]);

  const refreshFromGateway = useCallback(async () => {
    if (!localGatewayLive) return;
    try {
      const liveState = await picaApi.getState(gatewayBaseUrl, apiCtx());
      setState(liveState);
      notify('已从本机网关同步最新状态');
    } catch {
      notify('同步本机状态失败');
    }
  }, [apiCtx, gatewayBaseUrl, localGatewayLive, notify]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const sameGatewayOrigin = window.location.port === String(state.gatewayPort);
    if (sameGatewayOrigin || params.get('local') === '1') {
      void connectLocalGateway(true);
    }
  }, [connectLocalGateway, state.gatewayPort]);

  const setTheme = useCallback(
    (theme: 'light' | 'dark') => {
      setState((s) => ({ ...s, theme }));
      if (localGatewayLive) {
        picaApi.patchSettings(gatewayBaseUrl, { theme }, apiCtx()).catch(() => {});
      }
    },
    [apiCtx, gatewayBaseUrl, localGatewayLive]
  );

  const toggleCurrency = useCallback(() => {
    setState((s) => {
      const currency = s.currency === 'CNY' ? 'USD' : 'CNY';
      if (localGatewayLive) {
        picaApi.patchSettings(gatewayBaseUrl, { currency }, apiCtx()).catch(() => {});
      }
      return { ...s, currency };
    });
  }, [apiCtx, gatewayBaseUrl, localGatewayLive]);

  const scanLocalAgents = useCallback(async () => {
    if (!checkRoleOrDeny('runtimes:manage', '扫描本机 Agent', '/api/agents/scan')) return;
    if (!localGatewayLive) {
      notify('请先运行 npm start 并直连本地网关以扫描本机 CLI');
      return;
    }
    try {
      const next = await picaApi.scanAgents(gatewayBaseUrl, apiCtx());
      setState(next);
      const count = next.agents.filter((a) => a.installed).length;
      notify(`本机扫描完成：共检测到 ${count} 个已安装 Agent`);
    } catch (err) {
      notify(`扫描失败：${String(err)}`);
    }
  }, [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]);

  const fetchRealAgentDiff = useCallback(
    async (agentId: string): Promise<{ onDisk: boolean; lines: DiffLine[] } | null> => {
      if (!localGatewayLive) return null;
      try {
        return await picaApi.getAgentDiff(gatewayBaseUrl, agentId);
      } catch {
        return null;
      }
    },
    [gatewayBaseUrl, localGatewayLive]
  );

  const setAgentModel = useCallback(
    (agentId: string, model: string) => {
      if (!checkRoleOrDeny('runtimes:manage', '改写 Agent 模型', `agent:${agentId}`)) return;
      setState((s) => ({
        ...s,
        agents: s.agents.map((a) => (a.id === agentId ? { ...a, currentModel: model } : a)),
      }));
      if (localGatewayLive) {
        picaApi
          .setAgentModel(gatewayBaseUrl, agentId, model, apiCtx())
          .then((res) => {
            setState(res.state);
            notify(`已原子写入 ${res.filePath} → ${model}`);
          })
          .catch((err) => notify(`写入失败：${String(err)}`));
      } else {
        notify(`已更新配置预览并切换至 ${model}`);
      }
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]
  );

  const restoreAgentNative = useCallback(
    (agentId: string) => {
      if (!checkRoleOrDeny('runtimes:manage', '恢复 Agent 原生配置', `agent:${agentId}`)) return;
      setState((s) => ({
        ...s,
        agents: s.agents.map((a) =>
          a.id === agentId ? { ...a, currentModel: a.nativeModel } : a
        ),
      }));
      if (localGatewayLive) {
        picaApi
          .restoreAgent(gatewayBaseUrl, agentId, apiCtx())
          .then((res) => {
            setState(res.state);
            notify(`已从备份恢复原生配置：${res.filePath}`);
          })
          .catch((err) => notify(`恢复失败：${String(err)}`));
      } else {
        notify('已恢复原生模型配置，灵鹊覆写段已清除');
      }
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]
  );

  const setAgentEffort = useCallback(
    (agentId: string, reasoningEffort: ReasoningEffort) => {
      if (!checkRoleOrDeny('runtimes:manage', '调整推理深度', `agent:${agentId}`)) return;
      setState((s) => ({
        ...s,
        agents: s.agents.map((a) => (a.id === agentId ? { ...a, reasoningEffort } : a)),
      }));
      if (localGatewayLive) {
        picaApi
          .setAgentEffort(gatewayBaseUrl, agentId, reasoningEffort, apiCtx())
          .then(setState)
          .catch((err) => notify(`设置失败：${String(err)}`));
      }
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]
  );

  const applyProfile = useCallback(
    (profileId: string) => {
      if (!checkRoleOrDeny('runtimes:manage', '切换全局方案', `profile:${profileId}`)) return;
      setState((s) => {
        const profile = s.profiles.find((p) => p.id === profileId);
        if (!profile) return s;
        return {
          ...s,
          activeProfileId: profileId,
          agents: s.agents.map((a) => ({
            ...a,
            currentModel: profile.assignments[a.id] ?? a.currentModel,
          })),
        };
      });
      const target = state.profiles.find((p) => p.id === profileId);
      if (localGatewayLive) {
        picaApi
          .applyProfile(gatewayBaseUrl, profileId, apiCtx())
          .then((next) => {
            setState(next);
            if (target) notify(`已切换并同步写入方案「${target.name}」`);
          })
          .catch((err) => notify(`切换方案失败：${String(err)}`));
      } else if (target) {
        notify(`已切换全局方案「${target.name}」`);
      }
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify, state.profiles]
  );

  const saveCurrentAsProfile = useCallback(
    (name: string, description: string) => {
      if (!checkRoleOrDeny('runtimes:manage', '保存新方案', name)) return;
      if (localGatewayLive) {
        picaApi
          .saveProfile(gatewayBaseUrl, name, description, apiCtx())
          .then((next) => {
            setState(next);
            notify(`已保存新方案「${name.trim() || '自定义方案'}」`);
          })
          .catch((err) => notify(`保存方案失败：${String(err)}`));
        return;
      }
      const id = `custom-${Date.now().toString(36)}`;
      setState((s) => {
        const assignments: Record<string, string> = {};
        for (const a of s.agents) assignments[a.id] = a.currentModel;
        return {
          ...s,
          activeProfileId: id,
          profiles: [
            ...s.profiles,
            {
              id,
              name: name.trim() || '自定义方案',
              tag: '自定义',
              description: description.trim() || '从当前 Agent 模型组合保存',
              assignments,
            },
          ],
        };
      });
      notify(`已保存新方案「${name.trim() || '自定义方案'}」`);
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]
  );

  const toggleProvider = useCallback(
    (providerId: string) => {
      if (!checkRoleOrDeny('providers:manage', '启停供应商', providerId)) return;
      setState((s) => {
        const target = s.providers.find((p) => p.id === providerId);
        const nextEnabled = target ? !target.enabled : true;
        if (localGatewayLive) {
          picaApi
            .patchProvider(gatewayBaseUrl, providerId, { enabled: nextEnabled }, apiCtx())
            .then(setState)
            .catch((err) => notify(`操作失败：${String(err)}`));
        }
        return {
          ...s,
          providers: s.providers.map((p) =>
            p.id === providerId ? { ...p, enabled: nextEnabled } : p
          ),
        };
      });
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]
  );

  const setProviderHealth = useCallback(
    (providerId: string, health: ProviderHealth) => {
      if (!checkRoleOrDeny('providers:manage', '变更供应商健康状态', providerId)) return;
      setState((s) => ({
        ...s,
        providers: s.providers.map((p) =>
          p.id === providerId
            ? { ...p, health, retryAfterSec: health === 'rate_limited' ? 45 : undefined }
            : p
        ),
      }));
      if (localGatewayLive) {
        picaApi
          .patchProvider(gatewayBaseUrl, providerId, { health }, apiCtx())
          .then(setState)
          .catch((err) => notify(`操作失败：${String(err)}`));
      }
      const labels: Record<ProviderHealth, string> = {
        healthy: '恢复健康',
        rate_limited: '模拟 429 限流',
        out_of_credit: '模拟余额耗尽',
        cooldown: '模拟 5xx 故障退避',
      };
      notify(`供应商状态已更新：${labels[health]}`);
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]
  );

  const addProvider = useCallback(
    (provider: ProviderItem, apiKey?: string) => {
      if (!checkRoleOrDeny('providers:manage', '接入新供应商', provider.name)) return;
      if (localGatewayLive) {
        picaApi
          .upsertProvider(gatewayBaseUrl, provider, apiKey, apiCtx())
          .then((next) => {
            setState(next);
            notify(`已接入供应商「${provider.name}」并安全存储于当前租户命名空间`);
          })
          .catch((err) => notify(`接入失败：${String(err)}`));
        return;
      }
      setState((s) => {
        const exists = s.providers.some((p) => p.id === provider.id);
        return {
          ...s,
          providers: exists
            ? s.providers.map((p) => (p.id === provider.id ? provider : p))
            : [...s.providers, provider],
        };
      });
      notify(`已接入供应商「${provider.name}」，所有 Agent 选择器已刷新`);
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]
  );

  const updateProviderKey = useCallback(
    async (providerId: string, apiKey: string) => {
      if (!checkRoleOrDeny('providers:manage', '更新供应商密钥', providerId)) return;
      const clean = apiKey.trim();
      if (!clean) return;
      if (localGatewayLive) {
        try {
          const next = await picaApi.patchProvider(
            gatewayBaseUrl,
            providerId,
            { apiKey: clean, enabled: true },
            apiCtx()
          );
          setState(next);
          notify(`API Key 已安全存储于租户隔离密钥空间 (${state.activeTenantId})`);
        } catch (err) {
          notify(`保存 Key 失败：${String(err)}`);
        }
      } else {
        const preview =
          clean.length <= 8
            ? `${clean.slice(0, 2)}••••`
            : `${clean.slice(0, 6)}••••••••${clean.slice(-4)}`;
        setState((s) => ({
          ...s,
          providers: s.providers.map((p) =>
            p.id === providerId
              ? { ...p, keyPreview: preview, keyCount: Math.max(1, p.keyCount), enabled: true }
              : p
          ),
        }));
        notify('演练模式已记录密钥掩码；连接本地网关后可按租户隔离写入 0600 密钥库');
      }
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify, state.activeTenantId]
  );

  const testProviderConnection = useCallback(
    async (providerId: string) => {
      if (!localGatewayLive) {
        notify('连通性实测需要直连本地网关（运行 npm start 后点击左侧「连接本地网关」）');
        return;
      }
      try {
        const res = await picaApi.testProvider(gatewayBaseUrl, providerId, apiCtx());
        notify(res.message);
        const next = await picaApi.getState(gatewayBaseUrl, apiCtx());
        setState(next);
      } catch (err) {
        notify(`测试失败：${String(err)}`);
      }
    },
    [apiCtx, gatewayBaseUrl, localGatewayLive, notify]
  );

  const updateGroupStrategy = useCallback(
    (groupId: string, strategy: RoutingStrategy) => {
      if (!checkRoleOrDeny('runtimes:manage', '修改路由策略', groupId)) return;
      setState((s) => ({
        ...s,
        groups: s.groups.map((g) => (g.id === groupId ? { ...g, strategy } : g)),
      }));
      if (localGatewayLive) {
        picaApi.patchGroup(gatewayBaseUrl, groupId, { strategy }, apiCtx()).catch(() => {});
      }
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive]
  );

  const updateIntentRuleTarget = useCallback(
    (groupId: string, ruleId: string, targetModel: string) => {
      if (!checkRoleOrDeny('runtimes:manage', '修改意图路由映射', groupId)) return;
      setState((s) => ({
        ...s,
        groups: s.groups.map((g) =>
          g.id === groupId
            ? {
                ...g,
                intentRules: g.intentRules.map((r) =>
                  r.id === ruleId ? { ...r, targetModel } : r
                ),
              }
            : g
        ),
      }));
      if (localGatewayLive) {
        picaApi
          .patchGroup(
            gatewayBaseUrl,
            groupId,
            { intentRuleUpdate: { ruleId, targetModel } },
            apiCtx()
          )
          .catch(() => {});
      }
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive]
  );

  const toggleMaskingEnabled = useCallback(() => {
    if (!checkRoleOrDeny('security:manage', '切换隐私脱敏开关', '/api/masking')) return;
    const activeTenant = state.tenants.find((t) => t.id === state.activeTenantId);
    const nextVal = !state.maskingEnabled;
    if (!nextVal && activeTenant?.securityPolicy.enforcePrivacyMasking) {
      const denyEv: SecurityAuditEvent = {
        id: `aud-${Date.now().toString(36)}`,
        timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        tenantId: activeTenant.id,
        actor: `Operator (${state.activeRole})`,
        actorRole: state.activeRole,
        action: 'masking_lock:blocked',
        target: activeTenant.name,
        sourceIp: '127.0.0.1',
        outcome: 'deny',
        detail: '合规租户强制启用隐私脱敏基线，拒绝关闭全局脱敏引擎。',
      };
      setState((s) => ({ ...s, securityAudit: [denyEv, ...s.securityAudit].slice(0, 80) }));
      notify(`租户「${activeTenant.name}」已开启强制隐私脱敏锁定，禁止关闭！`);
      return;
    }

    setState((s) => ({ ...s, maskingEnabled: nextVal }));
    if (localGatewayLive) {
      picaApi
        .patchMasking(gatewayBaseUrl, { maskingEnabled: nextVal }, apiCtx())
        .then(setState)
        .catch((err) => {
          notify(String(err));
          void refreshFromGateway();
        });
    }
  }, [
    apiCtx,
    checkRoleOrDeny,
    gatewayBaseUrl,
    localGatewayLive,
    notify,
    refreshFromGateway,
    state.activeRole,
    state.activeTenantId,
    state.maskingEnabled,
    state.tenants,
  ]);

  const toggleLocalNer = useCallback(() => {
    if (!checkRoleOrDeny('security:manage', '切换本地 NER 开关', '/api/masking')) return;
    setState((s) => {
      const nextVal = !s.localNerEnabled;
      if (localGatewayLive) {
        picaApi
          .patchMasking(gatewayBaseUrl, { localNerEnabled: nextVal }, apiCtx())
          .catch(() => {});
      }
      return { ...s, localNerEnabled: nextVal };
    });
  }, [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive]);

  const updateMaskRule = useCallback(
    (ruleId: string, patch: { enabled?: boolean; action?: MaskAction }) => {
      if (!checkRoleOrDeny('security:manage', '编辑脱敏规则', ruleId)) return;
      setState((s) => ({
        ...s,
        maskRules: s.maskRules.map((r) => (r.id === ruleId ? { ...r, ...patch } : r)),
      }));
      if (localGatewayLive) {
        picaApi
          .patchMasking(gatewayBaseUrl, { rulePatch: { ruleId, ...patch } }, apiCtx())
          .catch(() => {});
      }
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive]
  );

  const addCustomMaskWord = useCallback(
    (word: string) => {
      if (!checkRoleOrDeny('security:manage', '添加敏感词', word)) return;
      const clean = word.trim();
      if (!clean) return;
      setState((s) => {
        const nextList = s.customMaskWords.includes(clean)
          ? s.customMaskWords
          : [...s.customMaskWords, clean];
        if (localGatewayLive) {
          picaApi
            .patchMasking(gatewayBaseUrl, { customMaskWords: nextList }, apiCtx())
            .catch(() => {});
        }
        return { ...s, customMaskWords: nextList };
      });
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive]
  );

  const removeCustomMaskWord = useCallback(
    (word: string) => {
      if (!checkRoleOrDeny('security:manage', '移除敏感词', word)) return;
      setState((s) => {
        const nextList = s.customMaskWords.filter((w) => w !== word);
        if (localGatewayLive) {
          picaApi
            .patchMasking(gatewayBaseUrl, { customMaskWords: nextList }, apiCtx())
            .catch(() => {});
        }
        return { ...s, customMaskWords: nextList };
      });
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive]
  );

  const addNeverMaskItem = useCallback(
    (word: string) => {
      if (!checkRoleOrDeny('security:manage', '添加白名单豁免项', word)) return;
      const clean = word.trim();
      if (!clean) return;
      setState((s) => {
        const nextList = s.neverMaskList.includes(clean)
          ? s.neverMaskList
          : [...s.neverMaskList, clean];
        if (localGatewayLive) {
          picaApi
            .patchMasking(gatewayBaseUrl, { neverMaskList: nextList }, apiCtx())
            .catch(() => {});
        }
        return { ...s, neverMaskList: nextList };
      });
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive]
  );

  const removeNeverMaskItem = useCallback(
    (word: string) => {
      if (!checkRoleOrDeny('security:manage', '移除白名单豁免项', word)) return;
      setState((s) => {
        const nextList = s.neverMaskList.filter((w) => w !== word);
        if (localGatewayLive) {
          picaApi
            .patchMasking(gatewayBaseUrl, { neverMaskList: nextList }, apiCtx())
            .catch(() => {});
        }
        return { ...s, neverMaskList: nextList };
      });
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive]
  );

  const pushMaskAudit = useCallback((entry: MaskAuditEntry) => {
    setState((s) => ({
      ...s,
      maskAudit: [entry, ...s.maskAudit].slice(0, 12),
    }));
  }, []);

  const toggleMiddleware = useCallback(
    (id: string) => {
      if (!checkRoleOrDeny('runtimes:manage', '启停网关中间件', id)) return;
      setState((s) => {
        const target = s.middlewares.find((m) => m.id === id);
        const nextEnabled = target ? !target.enabled : true;
        if (localGatewayLive) {
          picaApi
            .patchMiddleware(gatewayBaseUrl, id, { enabled: nextEnabled }, apiCtx())
            .catch(() => {});
        }
        return {
          ...s,
          middlewares: s.middlewares.map((m) =>
            m.id === id ? { ...m, enabled: nextEnabled } : m
          ),
        };
      });
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive]
  );

  const updateMiddlewareConfig = useCallback(
    (id: string, configJson: string) => {
      if (!checkRoleOrDeny('runtimes:manage', '更新中间件配置', id)) return;
      setState((s) => ({
        ...s,
        middlewares: s.middlewares.map((m) =>
          m.id === id ? { ...m, configJson } : m
        ),
      }));
      if (localGatewayLive) {
        picaApi
          .patchMiddleware(gatewayBaseUrl, id, { configJson }, apiCtx())
          .catch(() => {});
      }
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive]
  );

  const toggleLibraryTarget = useCallback(
    (kind: 'instructions' | 'mcpServers' | 'skills', itemId: string, agentId: string) => {
      if (!checkRoleOrDeny('runtimes:manage', '分配资料库目标 Agent', itemId)) return;
      setState((s) => ({
        ...s,
        [kind]: s[kind].map((item) => {
          if (item.id !== itemId) return item;
          const exists = item.targets.includes(agentId);
          return {
            ...item,
            targets: exists
              ? item.targets.filter((t) => t !== agentId)
              : [...item.targets, agentId],
          };
        }),
      }));
      if (localGatewayLive) {
        picaApi
          .patchLibrary(gatewayBaseUrl, { kind, itemId, agentId }, apiCtx())
          .catch(() => {});
      }
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive]
  );

  const toggleLibraryEnabled = useCallback(
    (kind: 'instructions' | 'mcpServers' | 'skills', itemId: string) => {
      if (!checkRoleOrDeny('runtimes:manage', '启停资料库项', itemId)) return;
      setState((s) => ({
        ...s,
        [kind]: s[kind].map((item) =>
          item.id === itemId ? { ...item, enabled: !item.enabled } : item
        ),
      }));
      if (localGatewayLive) {
        picaApi
          .patchLibrary(gatewayBaseUrl, { kind, itemId, toggleEnabled: true }, apiCtx())
          .catch(() => {});
      }
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive]
  );

  const syncLibraryNow = useCallback(async () => {
    if (!checkRoleOrDeny('runtimes:manage', '同步资料库到磁盘', '/api/library/sync')) return;
    if (!localGatewayLive) {
      notify('请先直连本地网关再写入磁盘；或直接复制右侧生成的原生配置');
      return;
    }
    try {
      const res = await picaApi.syncLibrary(gatewayBaseUrl, apiCtx());
      notify(`已原子同步写入 ${res.updatedFiles.length} 个本机配置文件`);
    } catch (err) {
      notify(`同步失败：${String(err)}`);
    }
  }, [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]);

  const toggleLanShare = useCallback(() => {
    if (!checkRoleOrDeny('remote:manage', '切换局域网共享', '/api/remote')) return;
    setState((s) => {
      const nextVal = !s.lanShareEnabled;
      if (localGatewayLive) {
        picaApi
          .patchSettings(gatewayBaseUrl, { lanShareEnabled: nextVal }, apiCtx())
          .catch(() => {});
      }
      return {
        ...s,
        lanShareEnabled: nextVal,
        remoteAccess: {
          ...s.remoteAccess,
          mode: nextVal
            ? s.remoteAccess.mode === 'local-only'
              ? 'lan-cidr'
              : s.remoteAccess.mode
            : 'local-only',
        },
      };
    });
  }, [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive]);

  // ------------------------------------------------------------------
  // Pica v2 Actions: Tenants, Projects, Collab Tasks, HITL, Runtimes, Remote & Tokens
  // ------------------------------------------------------------------
  const switchTenant = useCallback(
    (tenantId: string) => {
      if (localGatewayLive) {
        picaApi
          .switchTenant(gatewayBaseUrl, { tenantId })
          .then((next) => {
            setState(next);
            const t = next.tenants.find((it) => it.id === tenantId);
            notify(`已切换至租户「${t?.name || tenantId}」`);
          })
          .catch((err) => notify(`切换租户失败：${String(err)}`));
        return;
      }
      setState((s) => {
        const tenant = s.tenants.find((t) => t.id === tenantId);
        if (!tenant) return s;
        const firstProject = s.projects.find((p) => p.tenantId === tenantId);
        return {
          ...s,
          activeTenantId: tenantId,
          activeProjectId: firstProject?.id ?? s.activeProjectId,
          maskingEnabled: tenant.securityPolicy.enforcePrivacyMasking
            ? true
            : s.maskingEnabled,
        };
      });
      const target = state.tenants.find((t) => t.id === tenantId);
      notify(`已切换至租户「${target?.name || tenantId}」`);
    },
    [gatewayBaseUrl, localGatewayLive, notify, state.tenants]
  );

  const setActiveRole = useCallback(
    (role: TenantRole) => {
      setState((s) => ({ ...s, activeRole: role }));
      if (localGatewayLive) {
        picaApi
          .switchTenant(gatewayBaseUrl, { role })
          .then(setState)
          .catch(() => {});
      }
      notify(`当前 RBAC 操作视角已切换为 ${role.toUpperCase()}`);
    },
    [gatewayBaseUrl, localGatewayLive, notify]
  );

  const selectProject = useCallback(
    (projectId: string) => {
      setState((s) => ({ ...s, activeProjectId: projectId }));
      if (localGatewayLive) {
        picaApi
          .patchSettings(gatewayBaseUrl, { activeProjectId: projectId }, apiCtx())
          .catch(() => {});
      }
    },
    [apiCtx, gatewayBaseUrl, localGatewayLive]
  );

  const createTenant = useCallback(
    (payload: {
      name: string;
      slug?: string;
      description?: string;
      tier: 'standard' | 'regulated';
      monthlyBudgetUsd: number;
      securityPolicy?: Partial<TenantSecurityPolicy>;
    }) => {
      if (!checkRoleOrDeny('security:manage', '创建新租户', payload.name)) return;
      if (localGatewayLive) {
        picaApi
          .createTenant(gatewayBaseUrl, payload, apiCtx())
          .then((next) => {
            setState(next);
            notify(`已创建并切换至租户「${payload.name}」`);
          })
          .catch((err) => notify(`创建租户失败：${String(err)}`));
        return;
      }
      const slug =
        (payload.slug || payload.name)
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, '-')
          .replace(/^-|-$/g, '') || `t-${Date.now().toString(36)}`;
      const newTenant: TenantItem = {
        id: `tenant-${slug}-${Date.now().toString(36).slice(-4)}`,
        name: payload.name,
        slug,
        description: payload.description || '隔离的多租户工作空间',
        tier: payload.tier,
        monthlyBudgetUsd: payload.monthlyBudgetUsd,
        spendMonthUsd: 0,
        securityPolicy: {
          enforcePrivacyMasking:
            payload.securityPolicy?.enforcePrivacyMasking ?? payload.tier === 'regulated',
          blockUnmaskedSecrets: true,
          isolateProviderSecrets:
            payload.securityPolicy?.isolateProviderSecrets ?? payload.tier === 'regulated',
          requireApprovalForHighRisk:
            payload.securityPolicy?.requireApprovalForHighRisk ?? true,
          maxMonthlyBudgetUsd: Math.max(payload.monthlyBudgetUsd, 800),
          allowedCidrs: ['127.0.0.1/32', '100.64.0.0/10'],
          sessionTimeoutMin: 240,
        },
        members: [
          {
            id: `mem-${Date.now().toString(36)}`,
            name: 'Lin Chen',
            email: `${slug}@pica.dev`,
            role: 'owner',
            title: 'Tenant Owner',
            lastActive: '刚刚',
          },
        ],
      };
      setState((s) => ({
        ...s,
        tenants: [...s.tenants, newTenant],
        activeTenantId: newTenant.id,
        maskingEnabled: newTenant.securityPolicy.enforcePrivacyMasking
          ? true
          : s.maskingEnabled,
      }));
      notify(`已创建租户「${newTenant.name}」`);
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]
  );

  const updateTenantPolicy = useCallback(
    (tenantId: string, policyPatch: Partial<TenantSecurityPolicy>) => {
      if (!checkRoleOrDeny('security:manage', '修改租户安全基线', tenantId)) return;
      if (localGatewayLive) {
        picaApi
          .patchTenant(gatewayBaseUrl, tenantId, { securityPolicy: policyPatch }, apiCtx())
          .then((next) => {
            setState(next);
            notify('租户安全基线策略已更新');
          })
          .catch((err) => notify(`更新失败：${String(err)}`));
        return;
      }
      setState((s) => ({
        ...s,
        maskingEnabled:
          s.activeTenantId === tenantId && policyPatch.enforcePrivacyMasking
            ? true
            : s.maskingEnabled,
        tenants: s.tenants.map((t) =>
          t.id === tenantId
            ? { ...t, securityPolicy: { ...t.securityPolicy, ...policyPatch } }
            : t
        ),
      }));
      notify('已更新租户安全基线策略');
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]
  );

  const createProject = useCallback(
    (input: CreateProjectInput) => {
      if (!checkRoleOrDeny('projects:write', '创建协作项目', input.name)) return;
      if (localGatewayLive) {
        picaApi
          .createProject(gatewayBaseUrl, input, apiCtx())
          .then((next) => {
            setState(next);
            notify(`已创建项目「${input.name}」`);
          })
          .catch((err) => notify(`创建项目失败：${String(err)}`));
        return;
      }
      setState((s) => createProjectInState(s, input).nextState);
      notify(`已创建项目「${input.name}」`);
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]
  );

  const updateProject = useCallback(
    (projectId: string, patch: Partial<ProjectItem>) => {
      if (!checkRoleOrDeny('projects:write', '更新项目配置或预算', projectId)) return;
      if (localGatewayLive) {
        picaApi
          .patchProject(gatewayBaseUrl, projectId, patch, apiCtx())
          .then((next) => {
            setState(next);
            notify('项目配置已更新');
          })
          .catch((err) => notify(`更新失败：${String(err)}`));
        return;
      }
      setState((s) => ({
        ...s,
        projects: s.projects.map((p) => (p.id === projectId ? { ...p, ...patch } : p)),
      }));
      notify('项目配置已更新');
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]
  );

  const createTask = useCallback(
    (input: CreateTaskInput) => {
      if (!checkRoleOrDeny('tasks:write', '创建人机协作任务', input.title)) return;
      if (localGatewayLive) {
        picaApi
          .createTask(gatewayBaseUrl, input, apiCtx())
          .then((res) => {
            setState(res.state);
            notify(`已创建任务「${input.title}」`);
          })
          .catch((err) => notify(`创建任务失败：${String(err)}`));
        return;
      }
      setState((s) => {
        const res = createTaskInState(s, input);
        notify(
          res.createdApproval
            ? `高风险任务「${res.task.title}」已挂起并生成 HITL 待审批单`
            : `已分派任务「${res.task.title}」`
        );
        return res.nextState;
      });
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]
  );

  const moveTaskStatus = useCallback(
    (taskId: string, status: TaskStatus) => {
      if (!checkRoleOrDeny('tasks:write', '流转任务状态', taskId)) return;
      if (localGatewayLive) {
        picaApi
          .patchTask(gatewayBaseUrl, taskId, { status }, apiCtx())
          .then(setState)
          .catch((err) => notify(`状态更新失败：${String(err)}`));
        return;
      }
      setState((s) => moveTaskStatusInState(s, taskId, status, 'Lin Chen'));
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]
  );

  const addTaskComment = useCallback(
    (taskId: string, content: string, authorKind: 'human' | 'ai' = 'human') => {
      if (!checkRoleOrDeny('tasks:write', '发表任务评论', taskId)) return;
      const author = authorKind === 'human' ? 'Lin Chen' : 'Runtime Copilot';
      const roleLabel = authorKind === 'human' ? state.activeRole : 'AI Runtime';
      if (localGatewayLive) {
        picaApi
          .addTaskComment(
            gatewayBaseUrl,
            taskId,
            { author, authorKind, roleLabel, content },
            apiCtx()
          )
          .then(setState)
          .catch((err) => notify(`发表失败：${String(err)}`));
        return;
      }
      setState((s) =>
        addTaskCommentInState(s, taskId, { author, authorKind, roleLabel, content })
      );
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify, state.activeRole]
  );

  const decideApproval = useCallback(
    (approvalId: string, decision: 'approve' | 'reject' | 'takeover', note?: string) => {
      if (!checkRoleOrDeny('approvals:decide', '执行 HITL 审批决定', approvalId)) return;
      if (localGatewayLive) {
        picaApi
          .decideApproval(gatewayBaseUrl, approvalId, decision, note, apiCtx())
          .then((next) => {
            setState(next);
            notify(`HITL 审批已处理：${decision}`);
          })
          .catch((err) => notify(`审批失败：${String(err)}`));
        return;
      }
      setState((s) => decideApprovalInState(s, approvalId, decision, 'Lin Chen', note).nextState);
      notify(
        decision === 'approve'
          ? '已批准高风险变更并记录审计日志'
          : decision === 'reject'
            ? '已打回请求修改并通知运行时'
            : '已触发人工接管，任务所有权切换为当前工程师'
      );
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]
  );

  const addRuntime = useCallback(
    (payload: {
      name: string;
      kind: RuntimeKind;
      endpoint: string;
      protocol: RuntimeNode['protocol'];
      defaultModel: string;
      maxSlots: number;
      workdir?: string;
      capabilities?: string[];
    }) => {
      if (!checkRoleOrDeny('runtimes:manage', '注册运行时节点', payload.name)) return;
      if (localGatewayLive) {
        picaApi
          .createRuntime(gatewayBaseUrl, payload, apiCtx())
          .then((next) => {
            setState(next);
            notify(`已注册运行时「${payload.name}」`);
          })
          .catch((err) => notify(`注册失败：${String(err)}`));
        return;
      }
      const rt: RuntimeNode = {
        id: `rt-${Date.now().toString(36)}`,
        tenantId: state.activeTenantId,
        name: payload.name,
        kind: payload.kind,
        endpoint: payload.endpoint,
        protocol: payload.protocol,
        defaultModel: payload.defaultModel,
        status: 'online',
        latencyMs: 16,
        activeSlots: 0,
        maxSlots: payload.maxSlots,
        workdir: payload.workdir,
        capabilities: payload.capabilities ?? ['Custom Runtime'],
        lastHeartbeat: '刚刚',
        isolation:
          payload.kind === 'docker-sandbox'
            ? 'container'
            : payload.kind === 'remote-node'
              ? 'remote-vm'
              : payload.kind === 'local-cli'
                ? 'worktree'
                : 'host',
      };
      setState((s) => ({ ...s, runtimes: [rt, ...s.runtimes] }));
      notify(`已注册运行时「${rt.name}」`);
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify, state.activeTenantId]
  );

  const probeRuntime = useCallback(
    async (runtimeId: string) => {
      if (!checkRoleOrDeny('runtimes:manage', '探活运行时节点', runtimeId)) return;
      if (localGatewayLive) {
        try {
          const res = await picaApi.probeRuntime(gatewayBaseUrl, runtimeId, apiCtx());
          setState(res.state);
          notify(res.message);
        } catch (err) {
          notify(`探活失败：${String(err)}`);
        }
        return;
      }
      const latency = 11 + Math.floor(Math.random() * 24);
      setState((s) => ({
        ...s,
        runtimes: s.runtimes.map((r) =>
          r.id === runtimeId
            ? { ...r, status: 'online', latencyMs: latency, lastHeartbeat: '刚刚' }
            : r
        ),
      }));
      notify(`运行时探活响应正常 (${latency}ms)`);
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]
  );

  const updateRemoteAccess = useCallback(
    (patch: Partial<RemoteAccessConfig>) => {
      if (!checkRoleOrDeny('remote:manage', '修改远程接入策略', '/api/remote')) return;
      if (localGatewayLive) {
        picaApi
          .patchRemoteAccess(gatewayBaseUrl, patch, apiCtx())
          .then((next) => {
            setState(next);
            notify('远程接入与安全策略已更新');
          })
          .catch((err) => notify(`更新失败：${String(err)}`));
        return;
      }
      setState((s) => {
        const nextRemote = { ...s.remoteAccess, ...patch };
        return {
          ...s,
          remoteAccess: nextRemote,
          lanShareEnabled: nextRemote.mode !== 'local-only',
        };
      });
      notify('远程接入策略已更新');
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]
  );

  const issueScopedToken = useCallback(
    async (payload: {
      name: string;
      tenantId: string;
      projectId?: string;
      role: TenantRole;
      scopes: TokenScope[];
      dailyBudgetUsd: number;
      daysValid?: number;
    }): Promise<{ token: ScopedAccessToken; plainToken: string } | null> => {
      if (!checkRoleOrDeny('remote:manage', '签发远程访问令牌', payload.name)) {
        return null;
      }
      if (localGatewayLive) {
        try {
          const res = await picaApi.createToken(gatewayBaseUrl, payload, apiCtx());
          setState(res.state);
          notify(`已签发作用域令牌「${res.token.name}」`);
          return { token: res.token, plainToken: res.plainToken };
        } catch (err) {
          notify(`签发失败：${String(err)}`);
          return null;
        }
      }

      const randHex = Array.from({ length: 24 }, () =>
        Math.floor(Math.random() * 256)
          .toString(16)
          .padStart(2, '0')
      ).join('');
      const plainToken = `pica_tok_${randHex}`;
      const newToken: ScopedAccessToken = {
        id: `tok-${Date.now().toString(36)}`,
        name: payload.name,
        prefix: `${plainToken.slice(0, 15)}…`,
        tenantId: payload.tenantId,
        projectId: payload.projectId,
        role: payload.role,
        scopes: payload.scopes,
        createdBy: 'Lin Chen',
        createdAt: new Date().toISOString().slice(0, 10),
        expiresAt: new Date(Date.now() + (payload.daysValid || 30) * 86_400_000)
          .toISOString()
          .slice(0, 10),
        dailyBudgetUsd: payload.dailyBudgetUsd,
        spendTodayUsd: 0,
        revoked: false,
      };
      setState((s) => ({
        ...s,
        scopedTokens: [newToken, ...s.scopedTokens],
        securityAudit: [
          {
            id: `aud-${Date.now().toString(36)}`,
            timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
            tenantId: payload.tenantId,
            actor: 'Lin Chen',
            actorRole: s.activeRole,
            action: 'token:issued',
            target: `${newToken.name} (${newToken.prefix})`,
            sourceIp: '127.0.0.1',
            outcome: 'allow',
            detail: `签发令牌，作用域=${newToken.scopes.join(',')}`,
          },
          ...s.securityAudit,
        ],
      }));
      notify(`已签发作用域令牌「${newToken.name}」（明文仅展示一次）`);
      return { token: newToken, plainToken };
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]
  );

  const revokeScopedToken = useCallback(
    (tokenId: string) => {
      if (!checkRoleOrDeny('remote:manage', '吊销远程访问令牌', tokenId)) return;
      if (localGatewayLive) {
        picaApi
          .revokeToken(gatewayBaseUrl, tokenId, apiCtx())
          .then((res) => {
            setState(res.state);
            notify('已立即吊销该作用域令牌');
          })
          .catch((err) => notify(`吊销失败：${String(err)}`));
        return;
      }
      setState((s) => ({
        ...s,
        scopedTokens: s.scopedTokens.map((t) =>
          t.id === tokenId ? { ...t, revoked: true } : t
        ),
        securityAudit: [
          {
            id: `aud-${Date.now().toString(36)}`,
            timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
            tenantId: s.activeTenantId,
            actor: 'Lin Chen',
            actorRole: s.activeRole,
            action: 'token:revoked',
            target: tokenId,
            sourceIp: '127.0.0.1',
            outcome: 'allow',
            detail: '立即吊销远程访问令牌',
          },
          ...s.securityAudit,
        ],
      }));
      notify('已立即吊销该作用域令牌');
    },
    [apiCtx, checkRoleOrDeny, gatewayBaseUrl, localGatewayLive, notify]
  );

  const resetDemoState = useCallback(() => {
    if (localGatewayLive) {
      picaApi
        .resetAll(gatewayBaseUrl, apiCtx())
        .then((next) => {
          setState(next);
          notify('已重置本地网关配置与当日统计（secrets.json 密钥已保留）');
        })
        .catch((err) => notify(`重置失败：${String(err)}`));
      return;
    }
    localStorage.removeItem(STORAGE_KEY);
    setState(INITIAL_STATE);
    notify('已重置为初始示例状态');
  }, [apiCtx, gatewayBaseUrl, localGatewayLive, notify]);

  return {
    state,
    toast,
    localGatewayLive,
    gatewayBaseUrl,
    notify,
    connectLocalGateway,
    disconnectLocalGateway,
    refreshFromGateway,
    scanLocalAgents,
    fetchRealAgentDiff,
    setTheme,
    toggleCurrency,
    setAgentModel,
    restoreAgentNative,
    setAgentEffort,
    applyProfile,
    saveCurrentAsProfile,
    toggleProvider,
    setProviderHealth,
    addProvider,
    updateProviderKey,
    testProviderConnection,
    updateGroupStrategy,
    updateIntentRuleTarget,
    toggleMaskingEnabled,
    toggleLocalNer,
    updateMaskRule,
    addCustomMaskWord,
    removeCustomMaskWord,
    addNeverMaskItem,
    removeNeverMaskItem,
    pushMaskAudit,
    toggleMiddleware,
    updateMiddlewareConfig,
    toggleLibraryTarget,
    toggleLibraryEnabled,
    syncLibraryNow,
    toggleLanShare,
    switchTenant,
    setActiveRole,
    selectProject,
    createTenant,
    updateTenantPolicy,
    createProject,
    updateProject,
    createTask,
    moveTaskStatus,
    addTaskComment,
    decideApproval,
    addRuntime,
    probeRuntime,
    updateRemoteAccess,
    issueScopedToken,
    revokeScopedToken,
    resetDemoState,
  };
}
