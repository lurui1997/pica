import assert from 'node:assert/strict';
import { buildFidelityLedger, fidelityHeaderValue } from '../server/fidelity';
import { maskDeepObject } from '../server/streamUnmask';
import {
  encodeOutgoingRequest,
  parseIncomingRequest,
} from '../server/translator';
import { INITIAL_STATE } from '../src/data/seed';

function testThinkingSignaturePreservedAnthropicToOpenAiChat() {
  const incoming = {
    model: 'deepseek/deepseek-v4-pro',
    max_tokens: 2048,
    thinking: { type: 'enabled', budget_tokens: 8000 },
    messages: [
      { role: 'user', content: '继续刚才的推理' },
      {
        role: 'assistant',
        content: [
          {
            type: 'thinking',
            thinking: '先核对签名再转发',
            signature: 'sig_claude_keep_me_intact',
          },
          { type: 'text', text: '准备调用工具' },
        ],
      },
    ],
  };

  const ir = parseIncomingRequest('anthropic-messages', incoming);
  const thinking = ir.messages.find((m) => m.role === 'assistant');
  assert.ok(thinking?.thinkingBlocks?.some((b) => b.signature === 'sig_claude_keep_me_intact'));

  const encoded = encodeOutgoingRequest('anthropic-messages', ir, 'claude-opus-4-6');
  const assistant = (encoded.messages as Array<Record<string, unknown>>).find(
    (m) => m.role === 'assistant'
  );
  const blocks = assistant?.content as Array<Record<string, unknown>>;
  const thinkingBlock = blocks.find((b) => b.type === 'thinking');
  assert.equal(thinkingBlock?.signature, 'sig_claude_keep_me_intact');

  const ledger = buildFidelityLedger('anthropic-messages', 'openai-chat', ir);
  assert.ok(
    ledger.entries.some(
      (e) => e.field === 'thinking.signature' && (e.status === 'preserved' || e.status === 'mapped' || e.status === 'dropped')
    ),
    'signature handling must be explicit in the ledger'
  );
}

function testGeminiThoughtSignaturePreserved() {
  const incoming = {
    contents: [
      {
        role: 'model',
        parts: [
          {
            text: 'planning tool use',
            thought: true,
            thoughtSignature: 'thought_sig_gemini_abc',
          },
          { functionCall: { name: 'read_file', args: { path: 'a.ts' } } },
        ],
      },
    ],
  };
  const ir = parseIncomingRequest('google-gemini', incoming);
  const assistant = ir.messages.find((m) => m.role === 'assistant');
  assert.equal(assistant?.thoughtSignature, 'thought_sig_gemini_abc');

  const encoded = encodeOutgoingRequest('google-gemini', ir, 'gemini-2.5-pro');
  const parts = ((encoded.contents as Array<Record<string, unknown>>)[0].parts ??
    []) as Array<Record<string, unknown>>;
  assert.ok(parts.some((p) => p.thoughtSignature === 'thought_sig_gemini_abc'));
}

function testReasoningEffortXhighPreserved() {
  const ir = parseIncomingRequest('openai-chat', {
    model: 'gpt-5.4',
    reasoning_effort: 'xhigh',
    messages: [{ role: 'user', content: 'hard problem' }],
  });
  assert.equal(ir.reasoningEffort, 'xhigh');

  const encoded = encodeOutgoingRequest('openai-chat', ir, 'gpt-5.4');
  assert.equal(encoded.reasoning_effort, 'xhigh');

  const responses = encodeOutgoingRequest('openai-responses', ir, 'gpt-5.4');
  assert.equal((responses.reasoning as { effort: string }).effort, 'xhigh');

  const ledgerSame = buildFidelityLedger('openai-chat', 'openai-chat', ir);
  assert.ok(
    ledgerSame.entries.some((e) => e.field === 'reasoning_effort' && e.status === 'preserved')
  );
}

function testCacheControlLedger() {
  const ir = parseIncomingRequest('anthropic-messages', {
    model: 'claude-opus-4-6',
    system: [
      {
        type: 'text',
        text: 'You are a coding agent.',
        cache_control: { type: 'ephemeral' },
      },
    ],
    messages: [{ role: 'user', content: 'hi' }],
    prompt_cache_key: 'sess-42',
  });
  assert.ok(ir.systemCacheControl);
  assert.equal(ir.promptCacheKey, 'sess-42');

  const toAnthropic = encodeOutgoingRequest('anthropic-messages', ir, 'claude-opus-4-6');
  const system = toAnthropic.system as Array<Record<string, unknown>>;
  assert.equal((system[0].cache_control as { type: string }).type, 'ephemeral');

  const preserved = buildFidelityLedger('anthropic-messages', 'anthropic-messages', ir);
  assert.ok(preserved.entries.some((e) => e.field === 'cache_control' && e.status === 'preserved'));

  const dropped = buildFidelityLedger('anthropic-messages', 'openai-chat', ir);
  const dropEntry = dropped.entries.find((e) => e.field === 'cache_control');
  assert.ok(dropEntry, 'cache_control must appear in the ledger');
  assert.equal(dropEntry?.status, 'dropped');
  assert.ok((dropEntry?.reason ?? '').length > 0);
  assert.ok(dropped.droppedCount >= 1);
  assert.equal(fidelityHeaderValue(dropped), `dropped=${dropped.droppedCount}`);
}

function testEncryptedReasoningAndRedactedThinking() {
  const ir = parseIncomingRequest('openai-responses', {
    model: 'gpt-5.4',
    input: [
      {
        type: 'reasoning',
        encrypted_content: 'enc_blob_keep',
        summary: [{ type: 'summary_text', text: 'plan' }],
      },
      { role: 'user', content: [{ type: 'input_text', text: 'go' }] },
    ],
  });
  assert.equal(ir.encryptedReasoning?.[0]?.encrypted_content, 'enc_blob_keep');

  const encoded = encodeOutgoingRequest('openai-responses', ir, 'gpt-5.4');
  const input = encoded.input as Array<Record<string, unknown>>;
  assert.ok(input.some((item) => item.encrypted_content === 'enc_blob_keep'));

  const anthropic = parseIncomingRequest('anthropic-messages', {
    model: 'claude',
    messages: [
      {
        role: 'assistant',
        content: [{ type: 'redacted_thinking', data: 'redacted_blob' }],
      },
    ],
  });
  assert.ok(
    anthropic.messages.some((m) =>
      m.thinkingBlocks?.some((b) => b.type === 'redacted_thinking' && b.data === 'redacted_blob')
    )
  );
}

function testSignatureNeverMasked() {
  const payload = {
    messages: [
      {
        role: 'assistant',
        content: [
          {
            type: 'thinking',
            thinking: 'secret sk-proj-AAAAAAAAAAAAAAAAAAAAAAAA',
            signature: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.aaa.bbb',
          },
        ],
      },
    ],
    thoughtSignature: 'gemini-thought-signature-value',
    encrypted_content: 'opaque-encrypted-reasoning',
  };
  const masked = maskDeepObject(
    payload,
    INITIAL_STATE.maskRules,
    INITIAL_STATE.customMaskWords,
    INITIAL_STATE.neverMaskList,
    true
  );
  const out = masked.maskedValue as typeof payload;
  const block = (out.messages[0].content as Array<Record<string, unknown>>)[0];
  assert.equal(block.signature, 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.aaa.bbb');
  assert.equal(out.thoughtSignature, 'gemini-thought-signature-value');
  assert.equal(out.encrypted_content, 'opaque-encrypted-reasoning');
}

testThinkingSignaturePreservedAnthropicToOpenAiChat();
testGeminiThoughtSignaturePreserved();
testReasoningEffortXhighPreserved();
testCacheControlLedger();
testEncryptedReasoningAndRedactedThinking();
testSignatureNeverMasked();

console.log('✓ fidelity ledger, signatures, xhigh, cache_control tests passed');
