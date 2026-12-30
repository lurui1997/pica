import type http from 'node:http';
import { applyMiddlewaresToPayload } from '../src/engine/protocol';
import { evaluateProjectBudget } from '../src/engine/rbac';
import { splitModelSlug } from '../src/engine/routing';
import type { PicaState, ProviderItem, WireProtocol } from '../src/types/pica';
import {
  classifyUpstreamError,
  clientStatusForError,
  shouldFailover,
} from './errorClass';
import { buildFidelityLedger, fidelityHeaderValue } from './fidelity';
import {
  applyNormalizedToolsToPayload,
  computePrefixHash,
  detectPrefixChangeCause,
  detectToolFollowup,
  rawPrefixHash,
  sessionFingerprint,
  snapshotFromRequest,
  type PrefixSnapshot,
} from './prefix';
import type { GatewayRouter } from './router';
import type { RequestSecurityContext } from './security';
import type { PicaLocalStore } from './storage';
import {
  createPassthroughSseUnmasker,
  maskDeepObject,
  unmaskDeepObject,
} from './streamUnmask';
import { createTraceId, recordTrace, type FailoverAttempt } from './trace';
import {
  createSseTranslator,
  encodeOutgoingRequest,
  extractUnifiedResponse,
  extractUsageFromJson,
  parseIncomingRequest,
  renderUnifiedResponse,
} from './translator';
import {
  computeCacheSavingsUsd,
  computeRequestCostUsd,
  createSseUsageTap,
  estimateUsageFromText,
  type TappedUsage,
} from './usageTap';

const prefixMemory = new Map<string, PrefixSnapshot>();

function detectCallerAgent(
  req: http.IncomingMessage,
  state: PicaState
): { id: string; name: string } {
  const headerAgent = String(req.headers['x-pica-agent'] ?? '').toLowerCase();
  const ua = String(req.headers['user-agent'] ?? '').toLowerCase();
  const combined = `${headerAgent} ${ua}`;

  for (const agent of state.agents) {
    if (combined.includes(agent.id) || combined.includes(agent.name.toLowerCase())) {
      return { id: agent.id, name: agent.name };
    }
  }
  if (combined.includes('claude')) return { id: 'claude-code', name: 'Claude Code' };
  if (combined.includes('codex')) return { id: 'codex', name: 'Codex CLI' };
  if (combined.includes('gemini')) return { id: 'gemini-cli', name: 'Gemini CLI' };
  return { id: 'claude-code', name: 'Gateway Client' };
}

function buildUpstreamUrl(
  provider: ProviderItem,
  modelId: string,
  stream: boolean
): string {
  const base = provider.baseUrl.replace(/\/+$/, '');
  if (provider.protocol === 'anthropic-messages') {
    return base.endsWith('/v1') ? `${base}/messages` : `${base}/v1/messages`;
  }
  if (provider.protocol === 'openai-responses') {
    return base.endsWith('/v1') ? `${base}/responses` : `${base}/v1/responses`;
  }
  if (provider.protocol === 'google-gemini') {
    const prefix = base.endsWith('/v1beta') ? base : `${base}/v1beta`;
    return `${prefix}/models/${modelId}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`;
  }
  return `${base}/chat/completions`;
}

function buildUpstreamHeaders(
  provider: ProviderItem,
  apiKey?: string
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (provider.protocol === 'anthropic-messages') {
    if (apiKey) headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
  } else if (provider.protocol === 'google-gemini') {
    if (apiKey) headers['x-goog-api-key'] = apiKey;
  } else if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }
  return headers;
}

function priceFor(provider: ProviderItem, modelId: string) {
  return provider.models.find((m) => m.id === modelId);
}

function costAndSavings(
  provider: ProviderItem,
  modelId: string,
  protocol: WireProtocol,
  usage: TappedUsage
): { costUsd: number; cacheSavingsUsd: number } {
  if (provider.kind === 'subscription' || provider.kind === 'local') {
    return { costUsd: 0, cacheSavingsUsd: 0 };
  }
  const spec = priceFor(provider, modelId);
  if (!spec) return { costUsd: 0, cacheSavingsUsd: 0 };
  return {
    costUsd: computeRequestCostUsd({
      protocol,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cacheReadTokens: usage.cacheReadTokens,
      cacheWriteTokens: usage.cacheWriteTokens,
      inputPricePerM: spec.inputPricePerM,
      outputPricePerM: spec.outputPricePerM,
      cacheReadPricePerM: spec.cacheReadPricePerM,
      cacheWritePricePerM: spec.cacheWritePricePerM,
    }),
    cacheSavingsUsd: computeCacheSavingsUsd({
      protocol,
      cacheReadTokens: usage.cacheReadTokens,
      inputPricePerM: spec.inputPricePerM,
      cacheReadPricePerM: spec.cacheReadPricePerM,
    }),
  };
}

function sendJsonError(res: http.ServerResponse, status: number, payload: unknown): void {
  if (res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(payload, null, 2));
}

async function readUpstreamErrorBody(upstreamRes: Response): Promise<unknown> {
  const text = await upstreamRes.text();
  try {
    return text ? JSON.parse(text) : { error: { message: `HTTP ${upstreamRes.status}` } };
  } catch {
    return { error: { message: text || `HTTP ${upstreamRes.status}` } };
  }
}

function tappedFromExtracted(
  protocol: WireProtocol,
  json: Record<string, unknown>
): TappedUsage {
  const u = extractUsageFromJson(protocol, json);
  const measured = u.inputTokens > 0 || u.outputTokens > 0 || u.cacheReadTokens > 0;
  if (measured) {
    return { ...u, usageSource: 'measured' };
  }
  return estimateUsageFromText(JSON.stringify(json));
}

export async function handleGatewayProxy(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ingressProtocol: WireProtocol,
  rawBody: Record<string, unknown>,
  store: PicaLocalStore,
  router: GatewayRouter,
  urlModel?: string,
  secCtx?: RequestSecurityContext
): Promise<void> {
  const effectiveTenantId = secCtx?.tenantId || store.getConfig().activeTenantId;
  const state = store.getHydratedState(effectiveTenantId);
  const caller = detectCallerAgent(req, state);
  const tenant = state.tenants.find((t) => t.id === effectiveTenantId);
  const effectiveProjectId = secCtx?.projectId || state.activeProjectId;
  const project = state.projects.find(
    (p) => p.id === effectiveProjectId && p.tenantId === effectiveTenantId
  );
  const traceId = createTraceId();
  const failoverChain: FailoverAttempt[] = [];

  const budgetEval = evaluateProjectBudget(project, tenant);
  if (budgetEval.blocked) {
    store.recordSecurityAudit({
      id: `aud-${Date.now().toString(36)}`,
      timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      tenantId: effectiveTenantId,
      actor: secCtx?.actor || caller.name,
      actorRole: secCtx?.actorRole || state.activeRole,
      action: 'budget:exceeded',
      target: project ? project.name : effectiveTenantId,
      sourceIp: secCtx?.sourceIp || '127.0.0.1',
      outcome: 'deny',
      detail: budgetEval.reason || '已超过项目或租户预算上限',
    });
    return sendJsonError(res, 402, {
      error: {
        type: 'pica_budget_exceeded',
        message: budgetEval.reason || 'Project or tenant budget exceeded.',
      },
    });
  }

  if (
    secCtx?.token &&
    secCtx.token.dailyBudgetUsd > 0 &&
    secCtx.token.spendTodayUsd >= secCtx.token.dailyBudgetUsd
  ) {
    store.recordSecurityAudit({
      id: `aud-${Date.now().toString(36)}`,
      timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      tenantId: effectiveTenantId,
      actor: secCtx.token.name,
      actorRole: 'token',
      action: 'token_budget:exceeded',
      target: secCtx.token.id,
      sourceIp: secCtx.sourceIp,
      outcome: 'deny',
      detail: `令牌「${secCtx.token.name}」日预算已耗尽 ($${secCtx.token.spendTodayUsd.toFixed(2)} / $${secCtx.token.dailyBudgetUsd.toFixed(2)})`,
    });
    return sendJsonError(res, 402, {
      error: {
        type: 'pica_token_budget_exceeded',
        message: `Scoped token "${secCtx.token.name}" reached its daily budget cap.`,
      },
    });
  }

  const mwResult = applyMiddlewaresToPayload(rawBody, state.middlewares);
  if (mwResult.blocked) {
    return sendJsonError(res, 400, {
      error: { type: 'pica_middleware_blocked', message: mwResult.error },
    });
  }

  const effectiveMaskingEnabled =
    state.maskingEnabled || Boolean(tenant?.securityPolicy.enforcePrivacyMasking);

  const maskRes = maskDeepObject(
    mwResult.outputBody,
    state.maskRules,
    state.customMaskWords,
    state.neverMaskList,
    effectiveMaskingEnabled
  );

  const maskCount = maskRes.findings.reduce((sum, f) => sum + f.occurrences, 0);

  if (maskRes.blocked) {
    store.recordMaskAudit({
      id: `ma-${Date.now().toString(36)}`,
      timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      agentName: caller.name,
      providerName: '已拦截（未外发）',
      count: maskCount,
      kinds: Array.from(new Set(maskRes.findings.map((f) => f.kind))),
      action: 'block',
      snippetBefore: maskRes.findings
        .slice(0, 2)
        .map((f) => `${f.kind}=${f.originalPreview}`)
        .join('  '),
      snippetAfter: maskRes.findings
        .slice(0, 2)
        .map((f) => `${f.kind}=${f.placeholder}`)
        .join('  '),
    });

    return sendJsonError(res, 503, {
      error: {
        type: 'pica_privacy_blocked',
        message:
          maskRes.blockReason ||
          'Request blocked locally by Pica privacy masking policy.',
      },
    });
  }

  const maskedBody = maskRes.maskedValue as Record<string, unknown>;
  const unifiedReq = parseIncomingRequest(ingressProtocol, maskedBody, urlModel);
  const requestedModel = unifiedReq.model || 'group/my-plans';
  const isToolFollowup = detectToolFollowup(unifiedReq);
  const firstUserMsg = unifiedReq.messages.find((m) => m.role === 'user')?.text ?? '';
  const prefixHash = computePrefixHash({
    system: unifiedReq.system,
    tools: unifiedReq.tools,
    messages: unifiedReq.messages,
    normalizeTools: true,
  });
  const rawHash = rawPrefixHash({
    system: unifiedReq.system,
    tools: unifiedReq.tools,
    messages: unifiedReq.messages,
  });
  const fingerprint = sessionFingerprint({
    tenantId: effectiveTenantId,
    callerId: caller.id,
    firstUserTurn: firstUserMsg,
    prefixHash,
  });
  const nextSnapshot = snapshotFromRequest(unifiedReq, requestedModel, true);
  const previousSnapshot = prefixMemory.get(fingerprint) ?? null;
  const changeCause = detectPrefixChangeCause({ previous: previousSnapshot, next: nextSnapshot });
  const cacheStatus: 'hit' | 'miss' | 'first' = !previousSnapshot
    ? 'first'
    : previousSnapshot.toolsJson === nextSnapshot.toolsJson &&
        previousSnapshot.system === nextSnapshot.system &&
        previousSnapshot.model === nextSnapshot.model
      ? 'hit'
      : 'miss';

  const decision = router.resolveCandidateList(
    requestedModel,
    state,
    firstUserMsg || unifiedReq.messages[unifiedReq.messages.length - 1]?.text || '',
    isToolFollowup,
    fingerprint
  );

  const providerById = new Map(state.providers.map((p) => [p.id, p]));
  const routable = decision.candidates.filter((slug) => {
    const { providerId } = splitModelSlug(slug);
    const provider = providerById.get(providerId);
    if (!provider || !provider.enabled) {
      failoverChain.push({
        providerId,
        modelSlug: slug,
        summary: '供应商已停用，路由前排除',
        outcome: 'skipped',
      });
      return false;
    }
    if (provider.kind !== 'local' && !store.hasProviderKey(provider.id, effectiveTenantId)) {
      failoverChain.push({
        providerId,
        modelSlug: slug,
        errorClass: 'auth',
        status: 401,
        summary: '未配置可用密钥，路由前排除',
        outcome: 'skipped',
      });
      return false;
    }
    return true;
  });

  let failoverCount = 0;
  const missingKeyOnly =
    routable.length === 0 &&
    failoverChain.length > 0 &&
    failoverChain.every((attempt) => attempt.errorClass === 'auth' || attempt.summary.includes('停用'));
  let lastErrorStatus = missingKeyOnly ? 401 : 502;
  let lastErrorBody: unknown = missingKeyOnly
    ? {
        error: {
          type: 'pica_missing_provider_key',
          message: `租户 ${effectiveTenantId} 下没有可用的上游密钥。请运行 "pica provider add <id> <key>" 或在网页「套餐与供应商池」中填写密钥。`,
        },
      }
    : {
        error: { type: 'pica_no_healthy_upstream', message: '没有可用的上游供应商' },
      };

  const finishTrace = (partial: {
    targetProtocol: WireProtocol;
    model: string;
    providerId: string;
    usage: TappedUsage;
    costUsd: number;
    cacheSavingsUsd: number;
  }) => {
    prefixMemory.set(fingerprint, nextSnapshot);
    recordTrace({
      id: traceId,
      timestamp: new Date().toISOString(),
      sourceProtocol: ingressProtocol,
      targetProtocol: partial.targetProtocol,
      model: partial.model,
      providerId: partial.providerId,
      routingDecision: `${decision.strategy}${decision.matchedRule ? ` · ${decision.matchedRule}` : ''}`,
      failoverChain,
      fidelity: buildFidelityLedger(ingressProtocol, partial.targetProtocol, unifiedReq),
      cacheAffinity: {
        prefixHash,
        rawPrefixHash: rawHash,
        status: cacheStatus,
        pinReason: decision.isPinnedToolRound ? '工具续轮锁定原模型' : undefined,
        changeCause: cacheStatus === 'hit' ? 'none' : changeCause,
      },
      usage: {
        inputTokens: partial.usage.inputTokens,
        outputTokens: partial.usage.outputTokens,
        cacheReadTokens: partial.usage.cacheReadTokens,
        cacheWriteTokens: partial.usage.cacheWriteTokens,
        usageSource: partial.usage.usageSource,
        costUsd: partial.costUsd,
        cacheSavingsUsd: partial.cacheSavingsUsd,
      },
      maskedCount: maskCount,
    });
  };

  for (let i = 0; i < routable.length; i++) {
    const candidateSlug = routable[i];
    const { providerId, modelId } = splitModelSlug(candidateSlug);
    const provider = providerById.get(providerId)!;
    const keys =
      provider.kind === 'local'
        ? [undefined]
        : store.listProviderKeys(provider.id, effectiveTenantId);

    const ledger = buildFidelityLedger(ingressProtocol, provider.protocol, unifiedReq);
    const fidelityHeader = fidelityHeaderValue(ledger);

    for (let k = 0; k < keys.length; k++) {
      const apiKey = keys[k];
      const upstreamUrl = buildUpstreamUrl(provider, modelId, unifiedReq.stream);
      const upstreamHeaders = buildUpstreamHeaders(provider, apiKey);
      let upstreamPayload =
        provider.protocol === ingressProtocol
          ? { ...maskedBody, model: modelId }
          : encodeOutgoingRequest(provider.protocol, unifiedReq, modelId);
      upstreamPayload = applyNormalizedToolsToPayload(provider.protocol, upstreamPayload);

      let upstreamRes: Response;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 90_000);

      try {
        upstreamRes = await fetch(upstreamUrl, {
          method: 'POST',
          headers: upstreamHeaders,
          body: JSON.stringify(upstreamPayload),
          signal: ctrl.signal,
        });
      } catch (err) {
        clearTimeout(timer);
        const classified = classifyUpstreamError({ networkError: String(err) });
        router.markProviderFailed(provider.id, 503);
        failoverChain.push({
          providerId,
          modelSlug: candidateSlug,
          errorClass: classified.class,
          status: 502,
          cooldownSec: 60,
          summary: classified.summary,
          outcome: 'failover',
        });
        lastErrorStatus = 502;
        lastErrorBody = {
          error: {
            type: 'pica_upstream_network_error',
            message: `连接 ${provider.name} (${upstreamUrl}) 失败: ${classified.summary}`,
          },
        };
        failoverCount += 1;
        break;
      }
      clearTimeout(timer);

      if (!upstreamRes.ok) {
        const errBody = await readUpstreamErrorBody(upstreamRes);
        const classified = classifyUpstreamError({
          status: upstreamRes.status,
          body: errBody,
        });
        const clientStatus = clientStatusForError(classified.class, upstreamRes.status);

        if (!shouldFailover(classified.class)) {
          failoverChain.push({
            providerId,
            modelSlug: candidateSlug,
            errorClass: classified.class,
            status: upstreamRes.status,
            summary: classified.summary,
            outcome: 'returned_error',
          });
          finishTrace({
            targetProtocol: provider.protocol,
            model: candidateSlug,
            providerId,
            usage: estimateUsageFromText(''),
            costUsd: 0,
            cacheSavingsUsd: 0,
          });
          return sendJsonError(res, clientStatus, {
            error: {
              type: `pica_${classified.class}`,
              message:
                classified.class === 'context_overflow'
                  ? `上下文超长（上游 HTTP ${upstreamRes.status}）：${classified.summary}。已直接返回 400，未盲目转移。`
                  : classified.summary,
              upstream_status: upstreamRes.status,
            },
          });
        }

        if (classified.class === 'auth' && k < keys.length - 1) {
          failoverChain.push({
            providerId,
            modelSlug: candidateSlug,
            errorClass: 'auth',
            status: upstreamRes.status,
            summary: '当前密钥无效，尝试同一供应商的下一把密钥',
            outcome: 'failover',
          });
          failoverCount += 1;
          continue;
        }

        router.markProviderFailed(
          provider.id,
          classified.class === 'rate_limit' ? 429 : classified.class === 'quota' ? 402 : upstreamRes.status,
          upstreamRes.headers.get('retry-after')
        );
        const health = router.getEffectiveHealth(provider);
        failoverChain.push({
          providerId,
          modelSlug: candidateSlug,
          errorClass: classified.class,
          status: upstreamRes.status,
          cooldownSec: health.retryAfterSec,
          summary: classified.summary,
          outcome: 'failover',
        });
        lastErrorStatus = clientStatus;
        lastErrorBody = errBody;
        failoverCount += 1;
        break;
      }

      router.markProviderHealthy(provider.id);
      router.pinModelForSession(fingerprint, candidateSlug);
      failoverChain.push({
        providerId,
        modelSlug: candidateSlug,
        status: 200,
        summary: '上游成功',
        outcome: 'success',
      });

      if (maskCount > 0) {
        store.recordMaskAudit({
          id: `ma-${Date.now().toString(36)}`,
          timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
          agentName: caller.name,
          providerName: provider.name,
          count: maskCount,
          kinds: Array.from(new Set(maskRes.findings.map((f) => f.kind))),
          action: 'mask',
          snippetBefore: maskRes.findings
            .slice(0, 2)
            .map((f) => `${f.kind}=${f.originalPreview}`)
            .join('  '),
          snippetAfter: maskRes.findings
            .slice(0, 2)
            .map((f) => `${f.kind}=${f.placeholder}`)
            .join('  '),
        });
      }

      const contentType = upstreamRes.headers.get('content-type') || '';
      const isSse = contentType.includes('text/event-stream') || unifiedReq.stream;

      if (isSse && upstreamRes.body) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*',
          'x-pica-routed-model': candidateSlug,
          'x-pica-failover-count': String(failoverCount),
          'x-pica-masked-count': String(maskCount),
          'x-pica-fidelity': fidelityHeader,
          'x-pica-tenant': effectiveTenantId,
          ...(project ? { 'x-pica-project': project.id } : {}),
        });

        const sseTranslator =
          provider.protocol !== ingressProtocol
            ? createSseTranslator(
                provider.protocol,
                ingressProtocol,
                requestedModel,
                maskRes.placeholderToReal
              )
            : null;
        const passthroughUnmasker =
          provider.protocol === ingressProtocol
            ? createPassthroughSseUnmasker(maskRes.placeholderToReal)
            : null;
        const usageTap =
          provider.protocol === ingressProtocol ? createSseUsageTap(provider.protocol) : null;

        const reader = upstreamRes.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let collected = '';

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const textChunk = decoder.decode(value, { stream: true });
            collected += textChunk;
            usageTap?.push(textChunk);
            const out = sseTranslator
              ? sseTranslator.pushUpstreamChunk(textChunk)
              : passthroughUnmasker!.push(textChunk);
            if (out) res.write(out);
          }
          const tailDec = decoder.decode();
          if (tailDec) {
            collected += tailDec;
            usageTap?.push(tailDec);
          }
          const outTail = sseTranslator
            ? (tailDec ? sseTranslator.pushUpstreamChunk(tailDec) : '') + sseTranslator.finish()
            : (tailDec ? passthroughUnmasker!.push(tailDec) : '') + passthroughUnmasker!.flush();
          if (outTail) res.write(outTail);
        } finally {
          res.end();
        }

        let usage: TappedUsage;
        if (sseTranslator) {
          const u = sseTranslator.getUsage();
          usage =
            u.inputTokens || u.outputTokens || u.cacheReadTokens
              ? { ...u, usageSource: 'measured' }
              : estimateUsageFromText(collected, JSON.stringify(maskedBody).length);
        } else {
          usage = usageTap!.finish({
            fallbackOutputText: collected,
            preferCollectedContent: true,
            promptChars: JSON.stringify(maskedBody).length,
          });
        }
        const money = costAndSavings(provider, modelId, provider.protocol, usage);
        store.recordRequestTelemetry({
          agentId: caller.id,
          agentName: caller.name,
          modelSlug: candidateSlug,
          promptTitle: firstUserMsg || 'SSE 流式请求',
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          cacheReadTokens: usage.cacheReadTokens,
          reasoningTokens: usage.reasoningTokens,
          costUsd: money.costUsd,
        });
        store.recordScopedSpend({
          tenantId: effectiveTenantId,
          projectId: project?.id,
          tokenId: secCtx?.token?.id,
          costUsd: money.costUsd,
        });
        finishTrace({
          targetProtocol: provider.protocol,
          model: candidateSlug,
          providerId,
          usage,
          costUsd: money.costUsd,
          cacheSavingsUsd: money.cacheSavingsUsd,
        });
        return;
      }

      const upstreamJson = (await upstreamRes.json()) as Record<string, unknown>;
      const unmaskedJson = unmaskDeepObject(
        upstreamJson,
        maskRes.placeholderToReal
      ) as Record<string, unknown>;

      const finalPayload =
        provider.protocol === ingressProtocol
          ? unmaskedJson
          : renderUnifiedResponse(
              ingressProtocol,
              extractUnifiedResponse(provider.protocol, unmaskedJson, candidateSlug),
              requestedModel
            );

      const usage = tappedFromExtracted(provider.protocol, upstreamJson);
      const money = costAndSavings(provider, modelId, provider.protocol, usage);
      store.recordRequestTelemetry({
        agentId: caller.id,
        agentName: caller.name,
        modelSlug: candidateSlug,
        promptTitle: firstUserMsg || '网关请求',
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        reasoningTokens: usage.reasoningTokens,
        costUsd: money.costUsd,
      });
      store.recordScopedSpend({
        tenantId: effectiveTenantId,
        projectId: project?.id,
        tokenId: secCtx?.token?.id,
        costUsd: money.costUsd,
      });
      finishTrace({
        targetProtocol: provider.protocol,
        model: candidateSlug,
        providerId,
        usage,
        costUsd: money.costUsd,
        cacheSavingsUsd: money.cacheSavingsUsd,
      });

      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'x-pica-routed-model': candidateSlug,
        'x-pica-failover-count': String(failoverCount),
        'x-pica-masked-count': String(maskCount),
        'x-pica-fidelity': fidelityHeader,
        'x-pica-tenant': effectiveTenantId,
        ...(project ? { 'x-pica-project': project.id } : {}),
      });
      res.end(JSON.stringify(finalPayload));
      return;
    }
  }

  finishTrace({
    targetProtocol: ingressProtocol,
    model: requestedModel,
    providerId: 'none',
    usage: estimateUsageFromText(''),
    costUsd: 0,
    cacheSavingsUsd: 0,
  });
  return sendJsonError(res, lastErrorStatus, lastErrorBody);
}
