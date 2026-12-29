import type { UnifiedChatRequest, UnifiedToolDef } from './translator';

export type PrefixChangeCause =
  | 'none'
  | 'system_changed'
  | 'tool_key_order_normalized'
  | 'tool_content_changed'
  | 'model_switched'
  | 'history_changed';

export interface PrefixSnapshot {
  system: string;
  toolsJson: string;
  model: string;
  toolKeysNormalized: boolean;
  historyJson?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Recursively sort object keys while preserving array order. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    out[key] = sortValue(value[key]);
  }
  return out;
}

export function normalizeToolSchemas(tools: UnifiedToolDef[]): UnifiedToolDef[] {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: sortValue(tool.parameters) as Record<string, unknown>,
  }));
}

/** Browser-safe SHA-256 hex digest (no Node crypto). */
export function sha256Hex(message: string): string {
  const bytes = utf8Bytes(message);
  const hash = sha256(bytes);
  return Array.from(hash)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function computePrefixHash(input: {
  system: string;
  tools: UnifiedToolDef[];
  messages: Array<{ role: string; text?: string; toolCallId?: string }>;
  normalizeTools?: boolean;
}): string {
  const tools = input.normalizeTools === false ? input.tools : normalizeToolSchemas(input.tools);
  const payload = {
    system: input.system,
    tools,
    history: input.messages.map((m) => ({
      role: m.role,
      text: m.text ?? '',
      toolCallId: m.toolCallId ?? '',
    })),
  };
  const serialized =
    input.normalizeTools === false ? JSON.stringify(payload) : stableStringify(payload);
  return sha256Hex(serialized).slice(0, 16);
}

export function rawPrefixHash(input: {
  system: string;
  tools: UnifiedToolDef[];
  messages: Array<{ role: string; text?: string }>;
}): string {
  return sha256Hex(
    JSON.stringify({
      system: input.system,
      tools: input.tools,
      history: input.messages,
    })
  ).slice(0, 16);
}

export function detectPrefixChangeCause(input: {
  previous: PrefixSnapshot | null;
  next: PrefixSnapshot;
}): PrefixChangeCause {
  const prev = input.previous;
  if (!prev) return 'none';
  if (prev.model !== input.next.model) return 'model_switched';
  if (prev.system !== input.next.system) return 'system_changed';
  if (prev.toolsJson !== input.next.toolsJson) {
    try {
      const prevTools = JSON.parse(prev.toolsJson) as unknown;
      const nextTools = JSON.parse(input.next.toolsJson) as unknown;
      if (stableStringify(prevTools) === stableStringify(nextTools)) {
        return 'tool_key_order_normalized';
      }
    } catch {
      // fall through
    }
    return 'tool_content_changed';
  }
  if (!prev.toolKeysNormalized && input.next.toolKeysNormalized) {
    return 'tool_key_order_normalized';
  }
  if ((prev.historyJson ?? '') !== (input.next.historyJson ?? '')) return 'history_changed';
  return 'none';
}

export function detectToolFollowup(req: UnifiedChatRequest): boolean {
  let sawAssistantTools = false;
  let sawToolAfter = false;
  for (const message of req.messages) {
    if (message.role === 'assistant' && (message.toolCalls?.length ?? 0) > 0) {
      sawAssistantTools = true;
      sawToolAfter = false;
      continue;
    }
    if (message.role === 'tool' && sawAssistantTools) {
      sawToolAfter = true;
    }
  }
  return sawToolAfter;
}

export function sessionFingerprint(input: {
  tenantId: string;
  callerId: string;
  firstUserTurn: string;
  prefixHash: string;
}): string {
  return sha256Hex(
    `${input.tenantId}:${input.callerId}:${input.firstUserTurn.slice(0, 160)}:${input.prefixHash}`
  ).slice(0, 16);
}

export function snapshotFromRequest(
  req: UnifiedChatRequest,
  model: string,
  normalizeTools: boolean
): PrefixSnapshot {
  const tools = normalizeTools ? normalizeToolSchemas(req.tools) : req.tools;
  return {
    system: req.system,
    toolsJson: JSON.stringify(tools),
    model,
    toolKeysNormalized: normalizeTools,
    historyJson: stableStringify(
      req.messages.map((m) => ({ role: m.role, text: m.text ?? '', toolCallId: m.toolCallId ?? '' }))
    ),
  };
}

export function applyNormalizedToolsToPayload(
  protocol: string,
  payload: Record<string, unknown>
): Record<string, unknown> {
  const cloned = structuredClone(payload);
  if (protocol === 'anthropic-messages' && Array.isArray(cloned.tools)) {
    cloned.tools = (cloned.tools as Array<Record<string, unknown>>).map((tool) => ({
      ...tool,
      input_schema: sortValue(tool.input_schema ?? { type: 'object', properties: {} }),
    }));
    return cloned;
  }
  if (protocol === 'google-gemini' && Array.isArray(cloned.tools)) {
    cloned.tools = (cloned.tools as Array<Record<string, unknown>>).map((group) => ({
      ...group,
      functionDeclarations: Array.isArray(group.functionDeclarations)
        ? (group.functionDeclarations as Array<Record<string, unknown>>).map((decl) => ({
            ...decl,
            parameters: sortValue(decl.parameters ?? { type: 'object', properties: {} }),
          }))
        : group.functionDeclarations,
    }));
    return cloned;
  }
  if (Array.isArray(cloned.tools)) {
    cloned.tools = (cloned.tools as Array<Record<string, unknown>>).map((tool) => {
      if (tool.function && isPlainObject(tool.function)) {
        return {
          ...tool,
          function: {
            ...tool.function,
            parameters: sortValue(tool.function.parameters ?? { type: 'object', properties: {} }),
          },
        };
      }
      return {
        ...tool,
        parameters: sortValue(tool.parameters ?? { type: 'object', properties: {} }),
      };
    });
  }
  return cloned;
}

function utf8Bytes(text: string): number[] {
  const encoded = unescape(encodeURIComponent(text));
  const out: number[] = [];
  for (let i = 0; i < encoded.length; i++) out.push(encoded.charCodeAt(i));
  return out;
}

function sha256(bytes: number[]): Uint8Array {
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const h = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const bitLen = bytes.length * 8;
  const withOne = bytes.concat([0x80]);
  while ((withOne.length % 64) !== 56) withOne.push(0);
  for (let i = 7; i >= 0; i--) withOne.push((bitLen / 2 ** (i * 8)) & 0xff);

  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let offset = 0; offset < withOne.length; offset += 64) {
    const w = new Array<number>(64);
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4;
      w[i] = ((withOne[j] << 24) | (withOne[j + 1] << 16) | (withOne[j + 2] << 8) | withOne[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 8; i++) {
    out[i * 4] = (h[i] >>> 24) & 0xff;
    out[i * 4 + 1] = (h[i] >>> 16) & 0xff;
    out[i * 4 + 2] = (h[i] >>> 8) & 0xff;
    out[i * 4 + 3] = h[i] & 0xff;
  }
  return out;
}
