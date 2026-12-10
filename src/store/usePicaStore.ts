import { useCallback, useEffect, useState } from 'react';
import { INITIAL_STATE } from '../data/seed';
import type {
  MaskAction,
  MaskAuditEntry,
  PicaState,
  ProviderHealth,
  ProviderItem,
  ReasoningEffort,
  RoutingStrategy,
} from '../types/pica';

const STORAGE_KEY = 'pica_control_plane_state_v1';

function loadInitialState(): PicaState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return INITIAL_STATE;
    const parsed = JSON.parse(raw) as Partial<PicaState>;
    return {
      ...INITIAL_STATE,
      ...parsed,
    };
  } catch {
    return INITIAL_STATE;
  }
}

export function usePicaStore() {
  const [state, setState] = useState<PicaState>(loadInitialState);
  const [toast, setToast] = useState<string | null>(null);
  const [localGatewayLive, setLocalGatewayLive] = useState(false);

  const notify = useCallback((message: string) => {
    setToast(message);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  // Persist state to localStorage & apply theme
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore quota errors
    }
    document.documentElement.setAttribute('data-theme', state.theme);
  }, [state]);

  // Optional auto-detection of local Node.js Pica gateway on 127.0.0.1:3425
  useEffect(() => {
    if (window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      return;
    }
    const ctrl = new AbortController();
    fetch(`http://127.0.0.1:${state.gatewayPort}/api/health`, { signal: ctrl.signal })
      .then((r) => (r.ok ? setLocalGatewayLive(true) : setLocalGatewayLive(false)))
      .catch(() => setLocalGatewayLive(false));
    return () => ctrl.abort();
  }, [state.gatewayPort]);

  const setTheme = useCallback((theme: 'light' | 'dark') => {
    setState((s) => ({ ...s, theme }));
  }, []);

  const toggleCurrency = useCallback(() => {
    setState((s) => ({ ...s, currency: s.currency === 'CNY' ? 'USD' : 'CNY' }));
  }, []);

  const setAgentModel = useCallback(
    (agentId: string, model: string) => {
      setState((s) => ({
        ...s,
        agents: s.agents.map((a) => (a.id === agentId ? { ...a, currentModel: model } : a)),
      }));
      notify(`已原子改写配置并切换至 ${model}`);
    },
    [notify]
  );

  const restoreAgentNative = useCallback(
    (agentId: string) => {
      setState((s) => ({
        ...s,
        agents: s.agents.map((a) =>
          a.id === agentId ? { ...a, currentModel: a.nativeModel } : a
        ),
      }));
      notify('已恢复原生模型配置，灵鹊覆写段已清除');
    },
    [notify]
  );

  const setAgentEffort = useCallback((agentId: string, reasoningEffort: ReasoningEffort) => {
    setState((s) => ({
      ...s,
      agents: s.agents.map((a) => (a.id === agentId ? { ...a, reasoningEffort } : a)),
    }));
  }, []);

  const applyProfile = useCallback(
    (profileId: string) => {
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
      if (target) notify(`已切换全局方案「${target.name}」`);
    },
    [notify, state.profiles]
  );

  const saveCurrentAsProfile = useCallback(
    (name: string, description: string) => {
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
    [notify]
  );

  const toggleProvider = useCallback((providerId: string) => {
    setState((s) => ({
      ...s,
      providers: s.providers.map((p) =>
        p.id === providerId ? { ...p, enabled: !p.enabled } : p
      ),
    }));
  }, []);

  const setProviderHealth = useCallback(
    (providerId: string, health: ProviderHealth) => {
      setState((s) => ({
        ...s,
        providers: s.providers.map((p) =>
          p.id === providerId
            ? { ...p, health, retryAfterSec: health === 'rate_limited' ? 45 : undefined }
            : p
        ),
      }));
      const labels: Record<ProviderHealth, string> = {
        healthy: '恢复健康',
        rate_limited: '模拟 429 限流',
        out_of_credit: '模拟余额耗尽',
        cooldown: '模拟 5xx 故障退避',
      };
      notify(`供应商状态已更新：${labels[health]}`);
    },
    [notify]
  );

  const addProvider = useCallback(
    (provider: ProviderItem) => {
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
    [notify]
  );

  const updateGroupStrategy = useCallback((groupId: string, strategy: RoutingStrategy) => {
    setState((s) => ({
      ...s,
      groups: s.groups.map((g) => (g.id === groupId ? { ...g, strategy } : g)),
    }));
  }, []);

  const updateIntentRuleTarget = useCallback(
    (groupId: string, ruleId: string, targetModel: string) => {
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
    },
    []
  );

  const toggleMaskingEnabled = useCallback(() => {
    setState((s) => ({ ...s, maskingEnabled: !s.maskingEnabled }));
  }, []);

  const toggleLocalNer = useCallback(() => {
    setState((s) => ({ ...s, localNerEnabled: !s.localNerEnabled }));
  }, []);

  const updateMaskRule = useCallback(
    (ruleId: string, patch: { enabled?: boolean; action?: MaskAction }) => {
      setState((s) => ({
        ...s,
        maskRules: s.maskRules.map((r) => (r.id === ruleId ? { ...r, ...patch } : r)),
      }));
    },
    []
  );

  const addCustomMaskWord = useCallback((word: string) => {
    const clean = word.trim();
    if (!clean) return;
    setState((s) => ({
      ...s,
      customMaskWords: s.customMaskWords.includes(clean)
        ? s.customMaskWords
        : [...s.customMaskWords, clean],
    }));
  }, []);

  const removeCustomMaskWord = useCallback((word: string) => {
    setState((s) => ({
      ...s,
      customMaskWords: s.customMaskWords.filter((w) => w !== word),
    }));
  }, []);

  const addNeverMaskItem = useCallback((word: string) => {
    const clean = word.trim();
    if (!clean) return;
    setState((s) => ({
      ...s,
      neverMaskList: s.neverMaskList.includes(clean)
        ? s.neverMaskList
        : [...s.neverMaskList, clean],
    }));
  }, []);

  const removeNeverMaskItem = useCallback((word: string) => {
    setState((s) => ({
      ...s,
      neverMaskList: s.neverMaskList.filter((w) => w !== word),
    }));
  }, []);

  const pushMaskAudit = useCallback((entry: MaskAuditEntry) => {
    setState((s) => ({
      ...s,
      maskAudit: [entry, ...s.maskAudit].slice(0, 12),
    }));
  }, []);

  const toggleMiddleware = useCallback((id: string) => {
    setState((s) => ({
      ...s,
      middlewares: s.middlewares.map((m) => (m.id === id ? { ...m, enabled: !m.enabled } : m)),
    }));
  }, []);

  const updateMiddlewareConfig = useCallback((id: string, configJson: string) => {
    setState((s) => ({
      ...s,
      middlewares: s.middlewares.map((m) => (m.id === id ? { ...m, configJson } : m)),
    }));
  }, []);

  const toggleLibraryTarget = useCallback(
    (kind: 'instructions' | 'mcpServers' | 'skills', itemId: string, agentId: string) => {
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
    },
    []
  );

  const toggleLibraryEnabled = useCallback(
    (kind: 'instructions' | 'mcpServers' | 'skills', itemId: string) => {
      setState((s) => ({
        ...s,
        [kind]: s[kind].map((item) =>
          item.id === itemId ? { ...item, enabled: !item.enabled } : item
        ),
      }));
    },
    []
  );

  const toggleLanShare = useCallback(() => {
    setState((s) => ({ ...s, lanShareEnabled: !s.lanShareEnabled }));
  }, []);

  const resetDemoState = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    setState(INITIAL_STATE);
    notify('已重置为初始示例状态');
  }, [notify]);

  return {
    state,
    toast,
    localGatewayLive,
    notify,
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
    toggleLanShare,
    resetDemoState,
  };
}
