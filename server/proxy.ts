import crypto from 'node:crypto';
import type http from 'node:http';
import { applyMiddlewaresToPayload } from '../src/engine/protocol';
import { evaluateProjectBudget } from '../src/engine/rbac';
import { splitModelSlug } from '../src/engine/routing';
import type { PicaState, ProviderItem, WireProtocol } from '../src/types/pica';
import type { GatewayRouter } from './router';
import type { RequestSecurityContext } from './security';
import type { PicaLocalStore } from './storage';
import {
  createPassthroughSseUnmasker,
  maskDeepObject,
  unmaskDeepObject,
} from './streamUnmask';
import {
  createSseTranslator,
  encodeOutgoingRequest,
  extractUnifiedResponse,
  extractUsageFromJson,
  parseIncomingRequest,
  renderUnifiedResponse,
} from './translator';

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
  // openai-chat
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
  } else {
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
  }
  return headers;
}

function estimateCostUsd(
  provider: ProviderItem,
  modelId: string,
  inputTokens: number,
  outputTokens: number
): number {
  if (provider.kind === 'subscription' || provider.kind === 'local') return 0;
  const spec = provider.models.find((m) => m.id === modelId);
  if (!spec) return 0;
  return (
    (inputTokens / 1_000_000) * spec.inputPricePerM +
    (outputTokens / 1_000_000) * spec.outputPricePerM
  );
}

function sendJsonError(res: http.ServerResponse, status: number, payload: unknown): void {
  if (res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(payload, null, 2));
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

  // 0. Budget Circuit-Breaker Check (Project / Tenant / Scoped Token)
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

  // 1. Run enabled onRequest middlewares
  const mwResult = applyMiddlewaresToPayload(rawBody, state.middlewares);
  if (mwResult.blocked) {
    return sendJsonError(res, 400, {
      error: { type: 'pica_middleware_blocked', message: mwResult.error },
    });
  }

  // 2. Deep privacy masking before anything leaves local memory (respects tenant forced baseline)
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

  // Detect tool-result followup turn & compute stable session fingerprint
  const isToolFollowup =
    unifiedReq.messages.length > 1 &&
    unifiedReq.messages[unifiedReq.messages.length - 1]?.role === 'tool';

  const firstUserMsg = unifiedReq.messages.find((m) => m.role === 'user')?.text ?? '';
  const fingerprint = crypto
    .createHash('sha1')
    .update(`${effectiveTenantId}:${caller.id}:${requestedModel}:${firstUserMsg.slice(0, 120)}`)
    .digest('hex')
    .slice(0, 12);

  // 3. Resolve candidate upstream route chain
  const decision = router.resolveCandidateList(
    requestedModel,
    state,
    firstUserMsg || unifiedReq.messages[unifiedReq.messages.length - 1]?.text || '',
    isToolFollowup,
    fingerprint
  );

  const providerById = new Map(state.providers.map((p) => [p.id, p]));
  let failoverCount = 0;
  let lastErrorStatus = 502;
  let lastErrorBody: unknown = {
    error: { type: 'pica_no_healthy_upstream', message: '没有可用的上游供应商' },
  };

  for (let i = 0; i < decision.candidates.length; i++) {
    const candidateSlug = decision.candidates[i];
    const { providerId, modelId } = splitModelSlug(candidateSlug);
    const provider = providerById.get(providerId);

    if (!provider || !provider.enabled) {
      failoverCount += 1;
      continue;
    }

    const apiKey = store.pickProviderKey(provider.id, effectiveTenantId);
    if (provider.kind !== 'local' && !apiKey) {
      lastErrorStatus = 401;
      lastErrorBody = {
        error: {
          type: 'pica_missing_provider_key',
          message: `租户 ${effectiveTenantId} 下的供应商 ${provider.name} (${provider.id}) 尚未配置可用密钥。请运行 "pica provider add ${provider.id} <key>" 或在网页「套餐与供应商池」中填写密钥。`,
        },
      };
      failoverCount += 1;
      continue;
    }

    const upstreamUrl = buildUpstreamUrl(provider, modelId, unifiedReq.stream);
    const upstreamHeaders = buildUpstreamHeaders(provider, apiKey);
    const upstreamPayload =
      provider.protocol === ingressProtocol
        ? { ...maskedBody, model: modelId }
        : encodeOutgoingRequest(provider.protocol, unifiedReq, modelId);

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
      router.markProviderFailed(provider.id, 503);
      lastErrorStatus = 502;
      lastErrorBody = {
        error: {
          type: 'pica_upstream_network_error',
          message: `连接 ${provider.name} (${upstreamUrl}) 失败: ${String(err)}`,
        },
      };
      failoverCount += 1;
      continue;
    }
    clearTimeout(timer);

    // Retryable failure before writing any bytes to caller
    if (
      upstreamRes.status === 429 ||
      upstreamRes.status === 402 ||
      upstreamRes.status >= 500
    ) {
      router.markProviderFailed(
        provider.id,
        upstreamRes.status,
        upstreamRes.headers.get('retry-after')
      );
      lastErrorStatus = upstreamRes.status;
      try {
        lastErrorBody = await upstreamRes.json();
      } catch {
        lastErrorBody = {
          error: {
            type: 'pica_upstream_error',
            status: upstreamRes.status,
            provider: provider.id,
          },
        };
      }
      failoverCount += 1;
      continue;
    }

    if (!upstreamRes.ok) {
      let errPayload: unknown;
      try {
        errPayload = await upstreamRes.json();
      } catch {
        errPayload = { error: { message: await upstreamRes.text() } };
      }
      return sendJsonError(res, upstreamRes.status, errPayload);
    }

    // Upstream 2xx succeeded!
    router.markProviderHealthy(provider.id);
    if (decision.strategy === 'intent' || decision.strategy === 'intent-pinned') {
      router.pinModelForSession(fingerprint, candidateSlug);
    }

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

      const reader = upstreamRes.body.getReader();
      const decoder = new TextDecoder('utf-8');

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const textChunk = decoder.decode(value, { stream: true });
          const out = sseTranslator
            ? sseTranslator.pushUpstreamChunk(textChunk)
            : passthroughUnmasker!.push(textChunk);
          if (out) res.write(out);
        }
        const tailDec = decoder.decode();
        const outTail = sseTranslator
          ? (tailDec ? sseTranslator.pushUpstreamChunk(tailDec) : '') +
            sseTranslator.finish()
          : (tailDec ? passthroughUnmasker!.push(tailDec) : '') +
            passthroughUnmasker!.flush();
        if (outTail) res.write(outTail);
      } finally {
        res.end();
      }

      const usage = sseTranslator?.getUsage() ?? {
        inputTokens: Math.max(12, Math.round(JSON.stringify(maskedBody).length / 4)),
        outputTokens: 64,
        cacheReadTokens: 0,
        reasoningTokens: 0,
      };
      const costUsd = estimateCostUsd(
        provider,
        modelId,
        usage.inputTokens,
        usage.outputTokens
      );
      store.recordRequestTelemetry({
        agentId: caller.id,
        agentName: caller.name,
        modelSlug: candidateSlug,
        promptTitle: firstUserMsg || 'SSE 流式请求',
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        reasoningTokens: usage.reasoningTokens,
        costUsd,
      });
      store.recordScopedSpend({
        tenantId: effectiveTenantId,
        projectId: project?.id,
        tokenId: secCtx?.token?.id,
        costUsd,
      });
      return;
    }

    // Non-streaming JSON response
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

    const usage = extractUsageFromJson(provider.protocol, upstreamJson);
    const costUsd = estimateCostUsd(
      provider,
      modelId,
      usage.inputTokens,
      usage.outputTokens
    );
    store.recordRequestTelemetry({
      agentId: caller.id,
      agentName: caller.name,
      modelSlug: candidateSlug,
      promptTitle: firstUserMsg || '网关请求',
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cacheReadTokens: usage.cacheReadTokens,
      reasoningTokens: usage.reasoningTokens,
      costUsd,
    });
    store.recordScopedSpend({
      tenantId: effectiveTenantId,
      projectId: project?.id,
      tokenId: secCtx?.token?.id,
      costUsd,
    });

    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'x-pica-routed-model': candidateSlug,
      'x-pica-failover-count': String(failoverCount),
      'x-pica-masked-count': String(maskCount),
      'x-pica-tenant': effectiveTenantId,
      ...(project ? { 'x-pica-project': project.id } : {}),
    });
    res.end(JSON.stringify(finalPayload));
    return;
  }

  return sendJsonError(res, lastErrorStatus, lastErrorBody);
}
