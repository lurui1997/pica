import { useCallback, useEffect, useState } from 'react';
import { INITIAL_STATE } from '../data/seed';
import type { DiffLine } from '../engine/configDiff';
import { picaApi } from '../services/api';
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
    const t = setTimeout(() => setToast(null), 2800);
    return () => clearTimeout(t);
  }, [toast]);

  // Persist to localStorage only in standalone/demo mode, always apply theme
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
      const liveState = await picaApi.getState(gatewayBaseUrl);
      setState(liveState);
      notify('已从本机网关同步最新状态');
    } catch {
      notify('同步本机状态失败');
    }
  }, [gatewayBaseUrl, localGatewayLive, notify]);

  // Auto-connect ONLY when served directly from the local gateway port or ?local=1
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
        picaApi.patchSettings(gatewayBaseUrl, { theme }).catch(() => {});
      }
    },
    [gatewayBaseUrl, localGatewayLive]
  );

  const toggleCurrency = useCallback(() => {
    setState((s) => {
      const currency = s.currency === 'CNY' ? 'USD' : 'CNY';
      if (localGatewayLive) {
        picaApi.patchSettings(gatewayBaseUrl, { currency }).catch(() => {});
      }
      return { ...s, currency };
    });
  }, [gatewayBaseUrl, localGatewayLive]);

  const scanLocalAgents = useCallback(async () => {
    if (!localGatewayLive) {
      notify('请先运行 npm start 并直连本地网关以扫描本机 CLI');
      return;
    }
    try {
      const next = await picaApi.scanAgents(gatewayBaseUrl);
      setState(next);
      const count = next.agents.filter((a) => a.installed).length;
      notify(`本机扫描完成：共检测到 ${count} 个已安装 Agent`);
    } catch (err) {
      notify(`扫描失败：${String(err)}`);
    }
  }, [gatewayBaseUrl, localGatewayLive, notify]);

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
      setState((s) => ({
        ...s,
        agents: s.agents.map((a) => (a.id === agentId ? { ...a, currentModel: model } : a)),
      }));
      if (localGatewayLive) {
        picaApi
          .setAgentModel(gatewayBaseUrl, agentId, model)
          .then((res) => {
            setState(res.state);
            notify(`已原子写入 ${res.filePath} → ${model}`);
          })
          .catch((err) => notify(`写入失败：${String(err)}`));
      } else {
        notify(`已更新配置预览并切换至 ${model}`);
      }
    },
    [gatewayBaseUrl, localGatewayLive, notify]
  );

  const restoreAgentNative = useCallback(
    (agentId: string) => {
      setState((s) => ({
        ...s,
        agents: s.agents.map((a) =>
          a.id === agentId ? { ...a, currentModel: a.nativeModel } : a
        ),
      }));
      if (localGatewayLive) {
        picaApi
          .restoreAgent(gatewayBaseUrl, agentId)
          .then((res) => {
            setState(res.state);
            notify(`已从备份恢复原生配置：${res.filePath}`);
          })
          .catch((err) => notify(`恢复失败：${String(err)}`));
      } else {
        notify('已恢复原生模型配置，灵鹊覆写段已清除');
      }
    },
    [gatewayBaseUrl, localGatewayLive, notify]
  );

  const setAgentEffort = useCallback(
    (agentId: string, reasoningEffort: ReasoningEffort) => {
      setState((s) => ({
        ...s,
        agents: s.agents.map((a) => (a.id === agentId ? { ...a, reasoningEffort } : a)),
      }));
      if (localGatewayLive) {
        picaApi
          .setAgentEffort(gatewayBaseUrl, agentId, reasoningEffort)
          .then(setState)
          .catch(() => {});
      }
    },
    [gatewayBaseUrl, localGatewayLive]
  );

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
      if (localGatewayLive) {
        picaApi
          .applyProfile(gatewayBaseUrl, profileId)
          .then((next) => {
            setState(next);
            if (target) notify(`已切换并同步写入方案「${target.name}」`);
          })
          .catch((err) => notify(`切换方案失败：${String(err)}`));
      } else if (target) {
        notify(`已切换全局方案「${target.name}」`);
      }
    },
    [gatewayBaseUrl, localGatewayLive, notify, state.profiles]
  );

  const saveCurrentAsProfile = useCallback(
    (name: string, description: string) => {
      if (localGatewayLive) {
        picaApi
          .saveProfile(gatewayBaseUrl, name, description)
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
    [gatewayBaseUrl, localGatewayLive, notify]
  );

  const toggleProvider = useCallback(
    (providerId: string) => {
      setState((s) => {
        const target = s.providers.find((p) => p.id === providerId);
        const nextEnabled = target ? !target.enabled : true;
        if (localGatewayLive) {
          picaApi
            .patchProvider(gatewayBaseUrl, providerId, { enabled: nextEnabled })
            .then(setState)
            .catch(() => {});
        }
        return {
          ...s,
          providers: s.providers.map((p) =>
            p.id === providerId ? { ...p, enabled: nextEnabled } : p
          ),
        };
      });
    },
    [gatewayBaseUrl, localGatewayLive]
  );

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
      if (localGatewayLive) {
        picaApi
          .patchProvider(gatewayBaseUrl, providerId, { health })
          .then(setState)
          .catch(() => {});
      }
      const labels: Record<ProviderHealth, string> = {
        healthy: '恢复健康',
        rate_limited: '模拟 429 限流',
        out_of_credit: '模拟余额耗尽',
        cooldown: '模拟 5xx 故障退避',
      };
      notify(`供应商状态已更新：${labels[health]}`);
    },
    [gatewayBaseUrl, localGatewayLive, notify]
  );

  const addProvider = useCallback(
    (provider: ProviderItem, apiKey?: string) => {
      if (localGatewayLive) {
        picaApi
          .upsertProvider(gatewayBaseUrl, provider, apiKey)
          .then((next) => {
            setState(next);
            notify(`已接入供应商「${provider.name}」并安全存储密钥`);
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
    [gatewayBaseUrl, localGatewayLive, notify]
  );

  const updateProviderKey = useCallback(
    async (providerId: string, apiKey: string) => {
      const clean = apiKey.trim();
      if (!clean) return;
      if (localGatewayLive) {
        try {
          const next = await picaApi.patchProvider(gatewayBaseUrl, providerId, {
            apiKey: clean,
            enabled: true,
          });
          setState(next);
          notify('API Key 已保存至本地 ~/.pica/secrets.json (0600)');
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
        notify('演练模式已记录密钥掩码；连接本地网关后可真实存储并发起代理');
      }
    },
    [gatewayBaseUrl, localGatewayLive, notify]
  );

  const testProviderConnection = useCallback(
    async (providerId: string) => {
      if (!localGatewayLive) {
        notify('连通性实测需要直连本地网关（运行 npm start 后点击左侧「连接本地网关」）');
        return;
      }
      try {
        const res = await picaApi.testProvider(gatewayBaseUrl, providerId);
        notify(res.message);
        const next = await picaApi.getState(gatewayBaseUrl);
        setState(next);
      } catch (err) {
        notify(`测试失败：${String(err)}`);
      }
    },
    [gatewayBaseUrl, localGatewayLive, notify]
  );

  const updateGroupStrategy = useCallback(
    (groupId: string, strategy: RoutingStrategy) => {
      setState((s) => ({
        ...s,
        groups: s.groups.map((g) => (g.id === groupId ? { ...g, strategy } : g)),
      }));
      if (localGatewayLive) {
        picaApi.patchGroup(gatewayBaseUrl, groupId, { strategy }).catch(() => {});
      }
    },
    [gatewayBaseUrl, localGatewayLive]
  );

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
      if (localGatewayLive) {
        picaApi
          .patchGroup(gatewayBaseUrl, groupId, {
            intentRuleUpdate: { ruleId, targetModel },
          })
          .catch(() => {});
      }
    },
    [gatewayBaseUrl, localGatewayLive]
  );

  const toggleMaskingEnabled = useCallback(() => {
    setState((s) => {
      const nextVal = !s.maskingEnabled;
      if (localGatewayLive) {
        picaApi.patchMasking(gatewayBaseUrl, { maskingEnabled: nextVal }).catch(() => {});
      }
      return { ...s, maskingEnabled: nextVal };
    });
  }, [gatewayBaseUrl, localGatewayLive]);

  const toggleLocalNer = useCallback(() => {
    setState((s) => {
      const nextVal = !s.localNerEnabled;
      if (localGatewayLive) {
        picaApi.patchMasking(gatewayBaseUrl, { localNerEnabled: nextVal }).catch(() => {});
      }
      return { ...s, localNerEnabled: nextVal };
    });
  }, [gatewayBaseUrl, localGatewayLive]);

  const updateMaskRule = useCallback(
    (ruleId: string, patch: { enabled?: boolean; action?: MaskAction }) => {
      setState((s) => ({
        ...s,
        maskRules: s.maskRules.map((r) => (r.id === ruleId ? { ...r, ...patch } : r)),
      }));
      if (localGatewayLive) {
        picaApi
          .patchMasking(gatewayBaseUrl, { rulePatch: { ruleId, ...patch } })
          .catch(() => {});
      }
    },
    [gatewayBaseUrl, localGatewayLive]
  );

  const addCustomMaskWord = useCallback(
    (word: string) => {
      const clean = word.trim();
      if (!clean) return;
      setState((s) => {
        const nextList = s.customMaskWords.includes(clean)
          ? s.customMaskWords
          : [...s.customMaskWords, clean];
        if (localGatewayLive) {
          picaApi
            .patchMasking(gatewayBaseUrl, { customMaskWords: nextList })
            .catch(() => {});
        }
        return { ...s, customMaskWords: nextList };
      });
    },
    [gatewayBaseUrl, localGatewayLive]
  );

  const removeCustomMaskWord = useCallback(
    (word: string) => {
      setState((s) => {
        const nextList = s.customMaskWords.filter((w) => w !== word);
        if (localGatewayLive) {
          picaApi
            .patchMasking(gatewayBaseUrl, { customMaskWords: nextList })
            .catch(() => {});
        }
        return { ...s, customMaskWords: nextList };
      });
    },
    [gatewayBaseUrl, localGatewayLive]
  );

  const addNeverMaskItem = useCallback(
    (word: string) => {
      const clean = word.trim();
      if (!clean) return;
      setState((s) => {
        const nextList = s.neverMaskList.includes(clean)
          ? s.neverMaskList
          : [...s.neverMaskList, clean];
        if (localGatewayLive) {
          picaApi
            .patchMasking(gatewayBaseUrl, { neverMaskList: nextList })
            .catch(() => {});
        }
        return { ...s, neverMaskList: nextList };
      });
    },
    [gatewayBaseUrl, localGatewayLive]
  );

  const removeNeverMaskItem = useCallback(
    (word: string) => {
      setState((s) => {
        const nextList = s.neverMaskList.filter((w) => w !== word);
        if (localGatewayLive) {
          picaApi
            .patchMasking(gatewayBaseUrl, { neverMaskList: nextList })
            .catch(() => {});
        }
        return { ...s, neverMaskList: nextList };
      });
    },
    [gatewayBaseUrl, localGatewayLive]
  );

  const pushMaskAudit = useCallback((entry: MaskAuditEntry) => {
    setState((s) => ({
      ...s,
      maskAudit: [entry, ...s.maskAudit].slice(0, 12),
    }));
  }, []);

  const toggleMiddleware = useCallback(
    (id: string) => {
      setState((s) => {
        const target = s.middlewares.find((m) => m.id === id);
        const nextEnabled = target ? !target.enabled : true;
        if (localGatewayLive) {
          picaApi
            .patchMiddleware(gatewayBaseUrl, id, { enabled: nextEnabled })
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
    [gatewayBaseUrl, localGatewayLive]
  );

  const updateMiddlewareConfig = useCallback(
    (id: string, configJson: string) => {
      setState((s) => ({
        ...s,
        middlewares: s.middlewares.map((m) =>
          m.id === id ? { ...m, configJson } : m
        ),
      }));
      if (localGatewayLive) {
        picaApi
          .patchMiddleware(gatewayBaseUrl, id, { configJson })
          .catch(() => {});
      }
    },
    [gatewayBaseUrl, localGatewayLive]
  );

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
      if (localGatewayLive) {
        picaApi.patchLibrary(gatewayBaseUrl, { kind, itemId, agentId }).catch(() => {});
      }
    },
    [gatewayBaseUrl, localGatewayLive]
  );

  const toggleLibraryEnabled = useCallback(
    (kind: 'instructions' | 'mcpServers' | 'skills', itemId: string) => {
      setState((s) => ({
        ...s,
        [kind]: s[kind].map((item) =>
          item.id === itemId ? { ...item, enabled: !item.enabled } : item
        ),
      }));
      if (localGatewayLive) {
        picaApi
          .patchLibrary(gatewayBaseUrl, { kind, itemId, toggleEnabled: true })
          .catch(() => {});
      }
    },
    [gatewayBaseUrl, localGatewayLive]
  );

  const syncLibraryNow = useCallback(async () => {
    if (!localGatewayLive) {
      notify('请先直连本地网关再写入磁盘；或直接复制右侧生成的原生配置');
      return;
    }
    try {
      const res = await picaApi.syncLibrary(gatewayBaseUrl);
      notify(`已原子同步写入 ${res.updatedFiles.length} 个本机配置文件`);
    } catch (err) {
      notify(`同步失败：${String(err)}`);
    }
  }, [gatewayBaseUrl, localGatewayLive, notify]);

  const toggleLanShare = useCallback(() => {
    setState((s) => {
      const nextVal = !s.lanShareEnabled;
      if (localGatewayLive) {
        picaApi.patchSettings(gatewayBaseUrl, { lanShareEnabled: nextVal }).catch(() => {});
      }
      return { ...s, lanShareEnabled: nextVal };
    });
  }, [gatewayBaseUrl, localGatewayLive]);

  const resetDemoState = useCallback(() => {
    if (localGatewayLive) {
      picaApi
        .resetAll(gatewayBaseUrl)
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
  }, [gatewayBaseUrl, localGatewayLive, notify]);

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
    resetDemoState,
  };
}
