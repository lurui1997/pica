import type { WireProtocol } from '../src/types/pica';
import { extractUsageFromJson } from './translator';

export type UsageSource = 'measured' | 'estimated';

export interface TappedUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  usageSource: UsageSource;
}

export function resolveCachePricePerM(
  price: number | null | undefined,
  fallbackInputPricePerM: number
): number {
  if (price === 0) return 0;
  if (price == null) return fallbackInputPricePerM;
  return price;
}

export function billableUncachedInputTokens(
  protocol: WireProtocol,
  inputTokens: number,
  cacheReadTokens: number
): number {
  if (protocol === 'anthropic-messages') return Math.max(0, inputTokens);
  return Math.max(0, inputTokens - cacheReadTokens);
}

export function computeRequestCostUsd(input: {
  protocol: WireProtocol;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens?: number;
  inputPricePerM: number;
  outputPricePerM: number;
  cacheReadPricePerM?: number | null;
  cacheWritePricePerM?: number | null;
}): number {
  const uncached = billableUncachedInputTokens(
    input.protocol,
    input.inputTokens,
    input.cacheReadTokens
  );
  const cacheReadPrice = resolveCachePricePerM(input.cacheReadPricePerM, input.inputPricePerM);
  const cacheWritePrice = resolveCachePricePerM(
    input.cacheWritePricePerM,
    input.inputPricePerM
  );
  const cost =
    (uncached / 1_000_000) * input.inputPricePerM +
    (input.cacheReadTokens / 1_000_000) * cacheReadPrice +
    ((input.cacheWriteTokens ?? 0) / 1_000_000) * cacheWritePrice +
    (input.outputTokens / 1_000_000) * input.outputPricePerM;
  return Number(cost.toFixed(8));
}

export function computeCacheSavingsUsd(input: {
  protocol: WireProtocol;
  cacheReadTokens: number;
  inputPricePerM: number;
  cacheReadPricePerM?: number | null;
}): number {
  const cacheReadPrice = resolveCachePricePerM(input.cacheReadPricePerM, input.inputPricePerM);
  const delta = Math.max(0, input.inputPricePerM - cacheReadPrice);
  return Number(((input.cacheReadTokens / 1_000_000) * delta).toFixed(8));
}

export function estimateUsageFromText(text: string, promptChars = 0): TappedUsage {
  return {
    inputTokens: Math.max(12, Math.round(promptChars / 4) || 12),
    outputTokens: Math.max(1, Math.round(text.length / 4) || 1),
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    usageSource: 'estimated',
  };
}

export function createSseUsageTap(protocol: WireProtocol): {
  push: (chunk: string) => void;
  finish: (opts?: { fallbackOutputText?: string; promptChars?: number; preferCollectedContent?: boolean }) => TappedUsage;
} {
  let lineBuffer = '';
  let measured = false;
  const usage: TappedUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    usageSource: 'estimated',
  };
  let collectedText = '';
  let sawSseData = false;

  const absorb = (json: Record<string, unknown>) => {
    const extracted = extractUsageFromJson(protocol, json);
    const nested =
      protocol === 'anthropic-messages' && json.message && typeof json.message === 'object'
        ? extractUsageFromJson(protocol, json.message as Record<string, unknown>)
        : protocol === 'openai-responses' && json.response && typeof json.response === 'object'
          ? extractUsageFromJson(protocol, json.response as Record<string, unknown>)
          : extracted;

    const u = nested.inputTokens || nested.outputTokens || nested.cacheReadTokens || nested.cacheWriteTokens ? nested : extracted;
    if (u.inputTokens || u.outputTokens || u.cacheReadTokens || (u.cacheWriteTokens ?? 0) > 0) {
      measured = true;
      usage.inputTokens = u.inputTokens || usage.inputTokens;
      usage.outputTokens = u.outputTokens || usage.outputTokens;
      usage.cacheReadTokens = u.cacheReadTokens || usage.cacheReadTokens;
      usage.cacheWriteTokens = u.cacheWriteTokens || usage.cacheWriteTokens;
      usage.reasoningTokens = u.reasoningTokens || usage.reasoningTokens;
    }

    const obj = (v: unknown): Record<string, unknown> =>
      v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    const add = (v: unknown) => {
      if (typeof v === 'string') collectedText += v;
    };

    if (protocol === 'openai-chat') {
      const choice = Array.isArray(json.choices) ? obj(json.choices[0]) : {};
      const delta = obj(choice.delta);
      add(delta.content);
      add(delta.refusal);
      if (Array.isArray(delta.tool_calls)) {
        for (const call of delta.tool_calls) {
          const fn = obj(obj(call).function);
          add(fn.name);
          add(fn.arguments);
        }
      }
      const legacy = obj(delta.function_call);
      add(legacy.name);
      add(legacy.arguments);
    } else if (protocol === 'anthropic-messages') {
      if (json.type === 'content_block_delta') {
        const delta = obj(json.delta);
        add(delta.text);
        add(delta.thinking);
        add(delta.partial_json);
      } else if (json.type === 'content_block_start') {
        const block = obj(json.content_block);
        add(block.text);
        if (block.type === 'tool_use') add(block.name);
      }
    } else if (protocol === 'openai-responses') {
      if (
        json.type === 'response.output_text.delta' ||
        json.type === 'response.function_call_arguments.delta' ||
        json.type === 'response.refusal.delta' ||
        json.type === 'response.reasoning_summary_text.delta'
      ) {
        add(json.delta);
      }
    } else if (protocol === 'google-gemini') {
      const candidate = Array.isArray(json.candidates) ? obj(json.candidates[0]) : {};
      const parts = obj(candidate.content).parts;
      if (Array.isArray(parts)) {
        for (const part of parts) {
          const p = obj(part);
          add(p.text);
          if (p.functionCall) {
            const call = obj(p.functionCall);
            add(call.name);
            if (call.args !== undefined) add(JSON.stringify(call.args));
          }
        }
      }
    }
  };

  const processLine = (line: string) => {
    if (!line.startsWith('data:')) return;
    sawSseData = true;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    try {
      absorb(JSON.parse(payload) as Record<string, unknown>);
    } catch {
      // ignore malformed frames
    }
  };

  return {
    push(chunk: string) {
      lineBuffer += chunk;
      let idx: number;
      while ((idx = lineBuffer.indexOf('\n')) !== -1) {
        const line = lineBuffer.slice(0, idx).replace(/\r$/, '');
        lineBuffer = lineBuffer.slice(idx + 1);
        processLine(line);
      }
    },
    finish(opts) {
      if (lineBuffer.trim()) processLine(lineBuffer.trim());
      if (measured) {
        usage.usageSource = 'measured';
        return { ...usage };
      }
      return estimateUsageFromText((opts?.preferCollectedContent && sawSseData ? collectedText : opts?.fallbackOutputText ?? collectedText), opts?.promptChars ?? 0);
    },
  };
}
