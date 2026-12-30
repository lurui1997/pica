import { splitModelSlug } from '../src/engine/routing';
import type { PicaState, ProviderHealth, ProviderItem, RoutingGroup } from '../src/types/pica';

interface RuntimeHealthEntry {
  health: ProviderHealth;
  untilMs: number;
  consecutiveErrors: number;
  retryAfterSec?: number;
}

export interface RouteDecision {
  candidates: string[];
  strategy: string;
  matchedRule?: string;
  isPinnedToolRound: boolean;
}

export class GatewayRouter {
  private runtimeHealth = new Map<string, RuntimeHealthEntry>();
  private roundRobinCounters = new Map<string, number>();
  private toolRoundPins = new Map<string, { model: string; ts: number }>();

  public getEffectiveHealth(provider: ProviderItem): {
    health: ProviderHealth;
    retryAfterSec?: number;
  } {
    const rt = this.runtimeHealth.get(provider.id);
    if (rt) {
      if (Date.now() < rt.untilMs) {
        return {
          health: rt.health,
          retryAfterSec: Math.max(1, Math.ceil((rt.untilMs - Date.now()) / 1000)),
        };
      }
      this.runtimeHealth.delete(provider.id);
    }
    return { health: provider.health, retryAfterSec: provider.retryAfterSec };
  }

  public setManualProviderHealth(providerId: string, health: ProviderHealth): void {
    if (health === 'healthy') {
      this.runtimeHealth.delete(providerId);
      return;
    }
    const sec = health === 'rate_limited' ? 45 : health === 'out_of_credit' ? 1800 : 60;
    this.runtimeHealth.set(providerId, {
      health,
      untilMs: Date.now() + sec * 1000,
      consecutiveErrors: 1,
      retryAfterSec: sec,
    });
  }

  public markProviderFailed(
    providerId: string,
    statusCode: number,
    retryAfterHeader?: string | null
  ): void {
    const prev = this.runtimeHealth.get(providerId);
    const errors = (prev?.consecutiveErrors ?? 0) + 1;

    if (statusCode === 429) {
      let parsedRetry = retryAfterHeader ? parseInt(retryAfterHeader, 10) : NaN;
      // RFC 9110 also permits Retry-After to be expressed as an HTTP date.
      if (retryAfterHeader && /^[A-Za-z]{3,9}(?:,| ) /.test(retryAfterHeader.trim())) {
        const retryAt = Date.parse(retryAfterHeader.trim());
        parsedRetry = Number.isFinite(retryAt) ? Math.ceil((retryAt - Date.now()) / 1000) : NaN;
      }
      const waitSec = Number.isFinite(parsedRetry) && parsedRetry > 0 ? parsedRetry : 45;
      this.runtimeHealth.set(providerId, {
        health: 'rate_limited',
        untilMs: Date.now() + waitSec * 1000,
        consecutiveErrors: errors,
        retryAfterSec: waitSec,
      });
      return;
    }

    if (statusCode === 402) {
      this.runtimeHealth.set(providerId, {
        health: 'out_of_credit',
        untilMs: Date.now() + 1800 * 1000,
        consecutiveErrors: errors,
      });
      return;
    }

    // 5xx or network timeout: exponential backoff starting at 60s
    const waitSec = Math.min(900, 60 * Math.pow(2, Math.min(4, errors - 1)));
    this.runtimeHealth.set(providerId, {
      health: 'cooldown',
      untilMs: Date.now() + waitSec * 1000,
      consecutiveErrors: errors,
    });
  }

  public markProviderHealthy(providerId: string): void {
    this.runtimeHealth.delete(providerId);
  }

  public pinModelForSession(fingerprint: string, modelSlug: string): void {
    this.toolRoundPins.set(fingerprint, { model: modelSlug, ts: Date.now() });
    if (this.toolRoundPins.size > 200) {
      const cutoff = Date.now() - 3600_000;
      for (const [k, v] of this.toolRoundPins.entries()) {
        if (v.ts < cutoff) this.toolRoundPins.delete(k);
      }
    }
  }

  public resolveCandidateList(
    modelSlug: string,
    state: PicaState,
    promptText: string,
    isToolFollowup: boolean,
    fingerprint: string
  ): RouteDecision {
    if (!modelSlug.startsWith('group/')) {
      return {
        candidates: [modelSlug],
        strategy: 'direct',
        isPinnedToolRound: false,
      };
    }

    const groupId = modelSlug.slice('group/'.length);
    const group: RoutingGroup | undefined = state.groups.find((g) => g.id === groupId);
    if (!group) {
      return {
        candidates: [modelSlug],
        strategy: 'direct',
        isPinnedToolRound: false,
      };
    }

    const providerById = new Map(state.providers.map((p) => [p.id, p]));

    // Keep same model across tool follow-up rounds for every strategy so prompt cache stays warm.
    if (isToolFollowup) {
      const pinned = this.toolRoundPins.get(fingerprint);
      if (pinned) {
        return {
          candidates: [
            pinned.model,
            ...group.members.filter((m) => m !== pinned.model),
          ],
          strategy: `${group.strategy}-pinned`,
          matchedRule: '工具调用续轮锁定',
          isPinnedToolRound: true,
        };
      }
    }

    let ordered = [...group.members];
    let matchedRule: string | undefined;

    if (group.strategy === 'intent') {
      const lower = promptText.toLowerCase();
      const hit = group.intentRules.find((r) =>
        r.keywords.some((kw) => {
          const keyword = kw.trim().toLowerCase();
          return keyword.length > 0 && lower.includes(keyword);
        })
      );
      const primary = hit ? hit.targetModel : group.defaultModel;
      matchedRule = hit ? hit.label : '通用默认高阶模型';
      ordered = [primary, ...group.members.filter((m) => m !== primary)];
    } else if (group.strategy === 'smart') {
      ordered.sort((a, b) => {
        const pa = providerById.get(splitModelSlug(a).providerId);
        const pb = providerById.get(splitModelSlug(b).providerId);
        return (pa?.quotaResetInMinutes ?? 9999) - (pb?.quotaResetInMinutes ?? 9999);
      });
    } else if (group.strategy === 'round-robin') {
      const cur = this.roundRobinCounters.get(group.id) ?? 0;
      this.roundRobinCounters.set(group.id, cur + 1);
      const offset = cur % Math.max(1, ordered.length);
      ordered = [...ordered.slice(offset), ...ordered.slice(0, offset)];
    } else if (group.strategy === 'least-used') {
      ordered.sort((a, b) => {
        const pa = providerById.get(splitModelSlug(a).providerId);
        const pb = providerById.get(splitModelSlug(b).providerId);
        return (pa?.quotaUsedPct ?? 50) - (pb?.quotaUsedPct ?? 50);
      });
    }

    // Partition healthy candidates ahead of temporarily unhealthy ones
    const healthy: string[] = [];
    const skipped: string[] = [];
    for (const slug of ordered) {
      const { providerId } = splitModelSlug(slug);
      const prov = providerById.get(providerId);
      if (!prov || !prov.enabled) continue;
      const eff = this.getEffectiveHealth(prov);
      if (eff.health === 'healthy') {
        healthy.push(slug);
      } else {
        skipped.push(slug);
      }
    }

    return {
      candidates: healthy.length > 0 ? healthy : ordered,
      strategy: group.strategy,
      matchedRule,
      isPinnedToolRound: false,
    };
  }
}
