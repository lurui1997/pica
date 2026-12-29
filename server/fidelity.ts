import type { WireProtocol } from '../src/types/pica';
import type { UnifiedChatRequest } from './translator';

export type FidelityStatus = 'preserved' | 'mapped' | 'emulated' | 'dropped';

export interface FidelityEntry {
  field: string;
  status: FidelityStatus;
  reason: string;
}

export interface FidelityLedger {
  sourceProtocol: WireProtocol;
  targetProtocol: WireProtocol;
  entries: FidelityEntry[];
  droppedCount: number;
}

function hasThinking(req: UnifiedChatRequest): boolean {
  return req.messages.some(
    (m) => Boolean(m.reasoning) || (m.thinkingBlocks && m.thinkingBlocks.length > 0)
  );
}

function hasSignature(req: UnifiedChatRequest): boolean {
  return req.messages.some((m) => m.thinkingBlocks?.some((b) => Boolean(b.signature)));
}

function hasRedacted(req: UnifiedChatRequest): boolean {
  return req.messages.some((m) => m.thinkingBlocks?.some((b) => b.type === 'redacted_thinking'));
}

function hasThoughtSignature(req: UnifiedChatRequest): boolean {
  return Boolean(req.messages.some((m) => m.thoughtSignature || m.toolCalls?.some((tc) => tc.thoughtSignature)));
}

function hasTools(req: UnifiedChatRequest): boolean {
  return req.tools.length > 0 || req.messages.some((m) => (m.toolCalls?.length ?? 0) > 0);
}

export function buildFidelityLedger(
  sourceProtocol: WireProtocol,
  targetProtocol: WireProtocol,
  req: UnifiedChatRequest
): FidelityLedger {
  const entries: FidelityEntry[] = [];
  const same = sourceProtocol === targetProtocol;

  const push = (field: string, status: FidelityStatus, reason: string) => {
    entries.push({ field, status, reason });
  };

  if (req.reasoningEffort) {
    if (targetProtocol === 'openai-chat' || targetProtocol === 'openai-responses') {
      push(
        'reasoning_effort',
        same || sourceProtocol.startsWith('openai') ? 'preserved' : 'mapped',
        same
          ? `原样保留 reasoning_effort=${req.reasoningEffort}`
          : `将推理强度映射为 ${req.reasoningEffort}，包含 xhigh/max，不会静默丢弃`
      );
    } else if (targetProtocol === 'anthropic-messages') {
      push(
        'reasoning_effort',
        'mapped',
        `reasoning_effort=${req.reasoningEffort} 映射为 Anthropic thinking.budget_tokens`
      );
    } else {
      push(
        'reasoning_effort',
        'mapped',
        `reasoning_effort=${req.reasoningEffort} 映射为 Gemini thinkingBudget`
      );
    }
  }

  if (hasThinking(req) || req.messages.some((m) => m.reasoning)) {
    if (targetProtocol === 'anthropic-messages') {
      push('thinking', 'preserved', '保留 Anthropic thinking 块文本');
    } else if (targetProtocol === 'openai-chat') {
      push('thinking', 'mapped', 'thinking 文本映射为 reasoning_content');
    } else if (targetProtocol === 'openai-responses') {
      push('thinking', 'mapped', 'thinking 文本映射为 Responses reasoning summary');
    } else {
      push('thinking', 'mapped', 'thinking 文本映射为 Gemini thought parts');
    }
  }

  if (hasSignature(req)) {
    if (targetProtocol === 'anthropic-messages') {
      push('thinking.signature', 'preserved', '保留 thinking.signature，后续轮次可回传校验');
    } else {
      push(
        'thinking.signature',
        'dropped',
        '目标协议没有 thinking.signature 字段，账本显式标记丢弃，避免静默损坏'
      );
    }
  }

  if (hasRedacted(req)) {
    if (targetProtocol === 'anthropic-messages') {
      push('redacted_thinking', 'preserved', '保留 redacted_thinking 密文块');
    } else {
      push('redacted_thinking', 'dropped', '目标协议不支持 redacted_thinking');
    }
  }

  if (hasThoughtSignature(req)) {
    if (targetProtocol === 'google-gemini') {
      push('thoughtSignature', 'preserved', '保留 Gemini thoughtSignature');
    } else {
      push('thoughtSignature', 'dropped', '目标协议没有 thoughtSignature 字段');
    }
  }

  if (req.systemCacheControl) {
    if (targetProtocol === 'anthropic-messages') {
      push('cache_control', 'preserved', '保留 Anthropic cache_control 断点');
    } else {
      push(
        'cache_control',
        'dropped',
        '目标协议不支持 cache_control 断点，已在账本中标记 dropped 而非静默丢失'
      );
    }
  }

  if (req.promptCacheKey) {
    if (targetProtocol === 'openai-chat' || targetProtocol === 'openai-responses') {
      push('prompt_cache_key', 'preserved', '保留 prompt_cache_key 以稳定 Prompt Cache');
    } else {
      push('prompt_cache_key', 'dropped', '目标协议不支持 prompt_cache_key');
    }
  }

  if (req.encryptedReasoning && req.encryptedReasoning.length > 0) {
    if (targetProtocol === 'openai-responses') {
      push('encrypted_content', 'preserved', '保留 Responses reasoning.encrypted_content');
    } else {
      push('encrypted_content', 'dropped', '目标协议无法携带 encrypted_content');
    }
  }

  if (hasTools(req)) {
    if (same) {
      push('tools', 'preserved', '同协议透传工具定义与调用');
    } else {
      push('tools', 'mapped', '工具定义与调用映射到目标协议的 tool/function 结构');
    }
  }

  if (req.stream) {
    push(
      'stream',
      same ? 'preserved' : 'emulated',
      same ? '同协议流式透传' : '跨协议 SSE 由状态机逐块翻译，含工具参数增量'
    );
  }

  const droppedCount = entries.filter((e) => e.status === 'dropped').length;
  return { sourceProtocol, targetProtocol, entries, droppedCount };
}

export function fidelityHeaderValue(ledger: FidelityLedger): string {
  return `dropped=${ledger.droppedCount}`;
}
