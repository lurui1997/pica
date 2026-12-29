import type { ProviderItem, RoutingGroup } from '../types/pica';

export interface RoutingTraceStep {
  phase: 'ingress' | 'classifier' | 'strategy' | 'failover' | 'upstream';
  title: string;
  detail: string;
  status: 'ok' | 'warn' | 'skip' | 'selected';
  latencyMs: number;
}

export interface RoutingSimulationResult {
  groupId: string;
  strategy: RoutingGroup['strategy'];
  matchedRuleLabel?: string;
  classifierUsed: boolean;
  selectedModel: string;
  selectedProviderName: string;
  failoverCount: number;
  cacheWarm: boolean;
  totalOverheadMs: number;
  steps: RoutingTraceStep[];
}

export function splitModelSlug(slug: string): { providerId: string; modelId: string } {
  const trimmed = slug.trim();
  const idx = trimmed.indexOf('/');
  if (idx === -1) return { providerId: 'custom', modelId: trimmed };
  const providerId = trimmed.slice(0, idx).trim() || 'custom';
  const modelId = trimmed.slice(idx + 1).trim();
  return { providerId, modelId };
}

export function simulateRoute(
  group: RoutingGroup,
  prompt: string,
  providers: ProviderItem[],
  roundIndex: number,
  isToolFollowup: boolean,
  pinnedModel?: string
): RoutingSimulationResult {
  const steps: RoutingTraceStep[] = [];
  const providerById = new Map(providers.map((p) => [p.id, p]));
  let totalOverheadMs = 2;

  steps.push({
    phase: 'ingress',
    title: `网关接入 · group/${group.id}`,
    detail: `127.0.0.1:3425 收到请求（${isToolFollowup ? '工具续轮 · 保持模型锁定' : '新对话轮次'}）`,
    status: 'ok',
    latencyMs: 2,
  });

  // If this is a tool-call round inside an existing intent turn, Magpie keeps the same model without re-classifying!
  if (group.strategy === 'intent' && isToolFollowup && pinnedModel) {
    const { providerId } = splitModelSlug(pinnedModel);
    const provider = providerById.get(providerId);
    steps.push({
      phase: 'upstream',
      title: `工具轮次锁定 · ${pinnedModel}`,
      detail: '同轮工具调用不再询问分类模型，直接复用原模型保持提示词缓存与思维链连贯。',
      status: 'selected',
      latencyMs: 1,
    });
    return {
      groupId: group.id,
      strategy: group.strategy,
      matchedRuleLabel: '工具轮次锁定（0 次分类开销）',
      classifierUsed: false,
      selectedModel: pinnedModel,
      selectedProviderName: provider?.name ?? providerId,
      failoverCount: 0,
      cacheWarm: true,
      totalOverheadMs: 3,
      steps,
    };
  }

  let candidateOrder: string[] = [...group.members];
  let matchedRuleLabel: string | undefined;
  let classifierUsed = false;

  if (group.strategy === 'intent') {
    classifierUsed = true;
    const lower = prompt.toLowerCase();
    const matched = group.intentRules.find((rule) =>
      rule.keywords.some((kw) => {
        const keyword = kw.trim().toLowerCase();
        return keyword.length > 0 && lower.includes(keyword);
      })
    );
    const clsLatency = 42;
    totalOverheadMs += clsLatency;

    if (matched) {
      matchedRuleLabel = matched.label;
      steps.push({
        phase: 'classifier',
        title: `意图分类器 · ${group.classifierModel}`,
        detail: `命中规则「${matched.label}」→ 优先派发至 ${matched.targetModel}`,
        status: 'ok',
        latencyMs: clsLatency,
      });
      candidateOrder = [
        matched.targetModel,
        ...group.members.filter((m) => m !== matched.targetModel),
      ];
    } else {
      matchedRuleLabel = '未命中特定规则 · 回落默认高阶模型';
      steps.push({
        phase: 'classifier',
        title: `意图分类器 · ${group.classifierModel}`,
        detail: `通用复杂任务 → 回落默认模型 ${group.defaultModel}`,
        status: 'ok',
        latencyMs: clsLatency,
      });
      candidateOrder = [
        group.defaultModel,
        ...group.members.filter((m) => m !== group.defaultModel),
      ];
    }
  } else if (group.strategy === 'smart') {
    candidateOrder = [...group.members].sort((a, b) => {
      const pa = providerById.get(splitModelSlug(a).providerId);
      const pb = providerById.get(splitModelSlug(b).providerId);
      const ra = pa?.quotaResetInMinutes ?? 9999;
      const rb = pb?.quotaResetInMinutes ?? 9999;
      return ra - rb;
    });
    const topProvider = candidateOrder.length
      ? providerById.get(splitModelSlug(candidateOrder[0]).providerId)
      : undefined;
    steps.push({
      phase: 'strategy',
      title: '智能重置感知排序 (Reset-Aware)',
      detail: `${topProvider?.name ?? candidateOrder[0]} 距离窗口重置仅剩 ${topProvider?.quotaResetInMinutes ?? '—'} 分钟，优先消耗避免浪费并保活缓存。`,
      status: 'ok',
      latencyMs: 3,
    });
    totalOverheadMs += 3;
  } else if (group.strategy === 'round-robin') {
    const start = roundIndex % Math.max(1, group.members.length);
    candidateOrder = [...group.members.slice(start), ...group.members.slice(0, start)];
    steps.push({
      phase: 'strategy',
      title: `轮询指针 #${start + 1}/${group.members.length}`,
      detail: `均衡分摊多套餐与多 Key 负载，本轮起始候选：${candidateOrder[0]}`,
      status: 'ok',
      latencyMs: 1,
    });
    totalOverheadMs += 1;
  } else if (group.strategy === 'least-used') {
    candidateOrder = [...group.members].sort((a, b) => {
      const pa = providerById.get(splitModelSlug(a).providerId);
      const pb = providerById.get(splitModelSlug(b).providerId);
      return (pa?.quotaUsedPct ?? 50) - (pb?.quotaUsedPct ?? 50);
    });
    const topProvider = providerById.get(splitModelSlug(candidateOrder[0]).providerId);
    steps.push({
      phase: 'strategy',
      title: '最少用量优先 (Least-Used)',
      detail: `选择当前用量最低的 ${topProvider?.name ?? candidateOrder[0]}（已用 ${topProvider?.quotaUsedPct ?? 0}%）`,
      status: 'ok',
      latencyMs: 2,
    });
    totalOverheadMs += 2;
  } else {
    steps.push({
      phase: 'strategy',
      title: '按顺序优先 (In Order)',
      detail: `按配置链路顺位尝试：${candidateOrder.slice(0, 3).join(' → ')}`,
      status: 'ok',
      latencyMs: 1,
    });
    totalOverheadMs += 1;
  }

  // Evaluate health & failover
  let failoverCount = 0;
  let chosen = candidateOrder[0] ?? group.defaultModel;

  for (const slug of candidateOrder) {
    const { providerId } = splitModelSlug(slug);
    const provider = providerById.get(providerId);

    if (!provider || !provider.enabled) {
      failoverCount += 1;
      steps.push({
        phase: 'failover',
        title: `跳过停用供应商 · ${slug}`,
        detail: '该供应商已在池中暂停，零延迟跳过。',
        status: 'skip',
        latencyMs: 0,
      });
      continue;
    }

    if (provider.health === 'rate_limited') {
      failoverCount += 1;
      totalOverheadMs += 4;
      steps.push({
        phase: 'failover',
        title: `限流自动跳过 (429) · ${provider.name}`,
        detail: `遵循上游 Retry-After 退避 ${provider.retryAfterSec ?? 45}s，首字节到达前自动切换下一个节点。`,
        status: 'warn',
        latencyMs: 4,
      });
      continue;
    }

    if (provider.health === 'out_of_credit') {
      failoverCount += 1;
      totalOverheadMs += 3;
      steps.push({
        phase: 'failover',
        title: `余额耗尽休眠 · ${provider.name}`,
        detail: '该 Key 余额不足已静默休眠 30 分钟，无缝转交剩余可用套餐。',
        status: 'warn',
        latencyMs: 3,
      });
      continue;
    }

    if (provider.health === 'cooldown') {
      failoverCount += 1;
      totalOverheadMs += 3;
      steps.push({
        phase: 'failover',
        title: `故障退避中 · ${provider.name}`,
        detail: '最近触发上游 5xx，指数退避冷却中，自动绕开。',
        status: 'warn',
        latencyMs: 3,
      });
      continue;
    }

    chosen = slug;
    steps.push({
      phase: 'upstream',
      title: `已路由至上游 · ${chosen}`,
      detail: `${provider.name} 健康可用（协议 ${provider.protocol}），${failoverCount > 0 ? `已无感完成 ${failoverCount} 次故障转移，Agent 零报错。` : '首跳命中，提示词缓存温热。'}`,
      status: 'selected',
      latencyMs: 6,
    });
    totalOverheadMs += 6;
    return {
      groupId: group.id,
      strategy: group.strategy,
      matchedRuleLabel,
      classifierUsed,
      selectedModel: chosen,
      selectedProviderName: provider.name,
      failoverCount,
      cacheWarm: failoverCount === 0,
      totalOverheadMs,
      steps,
    };
  }

  // Fallback if everything failed
  const fallbackProvider = providerById.get(splitModelSlug(chosen).providerId);
  steps.push({
    phase: 'upstream',
    title: `兜底节点 · ${chosen}`,
    detail: '池内所有候选均处于限流/冷却状态，已尝试最后兜底节点。',
    status: 'warn',
    latencyMs: 8,
  });

  return {
    groupId: group.id,
    strategy: group.strategy,
    matchedRuleLabel,
    classifierUsed,
    selectedModel: chosen,
    selectedProviderName: fallbackProvider?.name ?? 'Fallback',
    failoverCount,
    cacheWarm: false,
    totalOverheadMs: totalOverheadMs + 8,
    steps,
  };
}
