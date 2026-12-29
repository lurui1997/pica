import { runPrivacyMasking, type MaskFinding } from '../src/engine/masking';
import type { MaskRuleConfig } from '../src/types/pica';

const SKIP_STRUCTURAL_KEYS = new Set([
  'role',
  'type',
  'model',
  'id',
  'name',
  'tool_use_id',
  'tool_call_id',
  'call_id',
  'finish_reason',
  'stop_reason',
  'reasoning_effort',
  'effort',
  'object',
  'signature',
  'thoughtSignature',
  'encrypted_content',
  'cache_control',
  'prompt_cache_key',
]);

export interface DeepMaskResult {
  maskedValue: unknown;
  blocked: boolean;
  blockReason?: string;
  findings: MaskFinding[];
  placeholderToReal: Record<string, string>;
}

/**
 * Recursively masks every text string inside an arbitrary API request payload
 * while preserving structural protocol fields (roles, model names, tool IDs).
 */
export function maskDeepObject(
  value: unknown,
  rules: MaskRuleConfig[],
  customWords: string[],
  neverMaskList: string[],
  enabled: boolean
): DeepMaskResult {
  const placeholderToReal: Record<string, string> = {};
  const findingMap = new Map<string, MaskFinding>();
  let blocked = false;
  let blockReason: string | undefined;

  const visit = (node: unknown, keyHint?: string): unknown => {
    if (blocked) return node;
    if (typeof node === 'string') {
      if (keyHint && SKIP_STRUCTURAL_KEYS.has(keyHint)) {
        return node;
      }
      const res = runPrivacyMasking(node, rules, customWords, neverMaskList, enabled);
      if (res.blocked) {
        blocked = true;
        blockReason = res.blockReason;
      }
      for (const [ph, real] of Object.entries(res.placeholderToReal)) {
        placeholderToReal[ph] = real;
      }
      for (const f of res.findings) {
        const prev = findingMap.get(f.placeholder);
        if (prev) {
          prev.occurrences += f.occurrences;
        } else {
          findingMap.set(f.placeholder, { ...f });
        }
      }
      return res.maskedText;
    }

    if (Array.isArray(node)) {
      return node.map((item) => visit(item, keyHint));
    }

    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        out[k] = visit(v, k);
      }
      return out;
    }

    return node;
  };

  const maskedValue = enabled ? visit(value) : value;
  return {
    maskedValue,
    blocked,
    blockReason,
    findings: Array.from(findingMap.values()),
    placeholderToReal,
  };
}

/**
 * Streaming placeholder un-masker that buffers trailing `{{...` fragments
 * across arbitrary chunk boundaries so split placeholders never leak back to clients.
 */
export class StreamUnmasker {
  private buffer = '';
  private readonly entries: Array<[string, string]>;
  private readonly maxPlaceholderLen: number;

  constructor(private readonly placeholderToReal: Record<string, string>) {
    this.entries = Object.entries(placeholderToReal);
    this.maxPlaceholderLen = this.entries.reduce(
      (max, [ph]) => Math.max(max, ph.length),
      0
    );
  }

  private replaceAll(text: string): string {
    let out = text;
    for (const [ph, real] of this.entries) {
      if (out.includes(ph)) {
        out = out.split(ph).join(real);
      }
    }
    return out;
  }

  public push(chunk: string): string {
    if (this.entries.length === 0) return chunk;

    const combined = this.replaceAll(this.buffer + chunk);
    // The two opening braces of a placeholder may arrive in separate chunks.
    if (combined.endsWith('{') && !combined.endsWith('{{')) {
      this.buffer = '{';
      return combined.slice(0, -1);
    }
    const lastOpen = combined.lastIndexOf('{{');
    if (lastOpen === -1) {
      this.buffer = '';
      return combined;
    }

    const tail = combined.slice(lastOpen);
    // Keep buffering only if the tail might still become one of our placeholders
    if (!tail.includes('}}') && tail.length < Math.max(40, this.maxPlaceholderLen + 2)) {
      this.buffer = tail;
      return combined.slice(0, lastOpen);
    }

    this.buffer = '';
    return combined;
  }

  public flush(): string {
    if (!this.buffer) return '';
    const out = this.replaceAll(this.buffer);
    this.buffer = '';
    return out;
  }
}

/** Recursively restores placeholders in any JSON response object. */
export function unmaskDeepObject(
  value: unknown,
  placeholderToReal: Record<string, string>
): unknown {
  const entries = Object.entries(placeholderToReal);
  if (entries.length === 0) return value;

  const restoreStr = (s: string): string => {
    let out = s;
    for (const [ph, real] of entries) {
      if (out.includes(ph)) out = out.split(ph).join(real);
    }
    return out;
  };

  const visit = (node: unknown): unknown => {
    if (typeof node === 'string') return restoreStr(node);
    if (Array.isArray(node)) return node.map(visit);
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        out[k] = visit(v);
      }
      return out;
    }
    return node;
  };

  return visit(value);
}

/**
 * Unmasks placeholders across same-protocol SSE streams by parsing `data: {...}`
 * JSON frames and running StreamUnmasker on text/thinking/tool-arg deltas across chunks.
 */
export function createPassthroughSseUnmasker(
  placeholderToReal: Record<string, string>
): { push: (chunk: string) => string; flush: () => string } {
  const hasPlaceholders = Object.keys(placeholderToReal).length > 0;
  if (!hasPlaceholders) {
    return { push: (c) => c, flush: () => '' };
  }

  let lineBuffer = '';
  const textUnmasker = new StreamUnmasker(placeholderToReal);

  const unmaskDeltaFields = (node: unknown): unknown => {
    if (typeof node === 'string') return textUnmasker.push(node);
    if (Array.isArray(node)) return node.map(unmaskDeltaFields);
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (
          k === 'content' ||
          k === 'text' ||
          k === 'delta' ||
          k === 'reasoning_content' ||
          k === 'thinking' ||
          k === 'partial_json' ||
          k === 'arguments'
        ) {
          out[k] = typeof v === 'string' ? textUnmasker.push(v) : unmaskDeltaFields(v);
        } else {
          out[k] = unmaskDeltaFields(v);
        }
      }
      return out;
    }
    return node;
  };

  const processLine = (line: string): string => {
    if (!line.startsWith('data:')) return `${line}\n`;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return `${line}\n`;
    try {
      const parsed = JSON.parse(payload) as unknown;
      const updated = unmaskDeltaFields(parsed);
      return `data: ${JSON.stringify(updated)}\n`;
    } catch {
      return `${textUnmasker.push(line)}\n`;
    }
  };

  return {
    push(chunk: string): string {
      lineBuffer += chunk;
      let out = '';
      let idx: number;
      while ((idx = lineBuffer.indexOf('\n')) !== -1) {
        const line = lineBuffer.slice(0, idx).replace(/\r$/, '');
        lineBuffer = lineBuffer.slice(idx + 1);
        out += processLine(line);
      }
      return out;
    },
    flush(): string {
      let out = '';
      if (lineBuffer) {
        out += processLine(lineBuffer.replace(/\r$/, ''));
        lineBuffer = '';
      }
      const leftover = textUnmasker.flush();
      if (leftover) {
        out += `data: ${JSON.stringify({ pica_flushed_tail: leftover })}\n\n`;
      }
      return out;
    },
  };
}

