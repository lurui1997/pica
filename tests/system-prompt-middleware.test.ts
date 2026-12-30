import assert from 'node:assert/strict';
import { applyMiddlewaresToPayload } from '../src/engine/protocol';
import type { MiddlewarePlugin } from '../src/types/pica';

const mw = {
  id: 'system-prompt',
  enabled: true,
  phase: 'onRequest',
  configJson: JSON.stringify({ prepend: 'Team rule' }),
} as MiddlewarePlugin;

function apply(body: Record<string, unknown>) {
  const original = structuredClone(body);
  const result = applyMiddlewaresToPayload(body, [mw]).outputBody;
  assert.deepEqual(body, original);
  return result;
}

const users = [{ role: 'user', content: 'Hello' }];
assert.deepEqual(apply({ system: 'Existing', messages: users }), {
  system: 'Team rule\nExisting',
  messages: users,
});
assert.deepEqual(apply({ system: '', messages: users }), { system: 'Team rule', messages: users });
assert.deepEqual(apply({ system: [{ type: 'text', text: 'Existing' }], messages: users }), {
  system: [{ type: 'text', text: 'Team rule' }, { type: 'text', text: 'Existing' }],
  messages: users,
});

const parts = [{ type: 'text', text: 'Existing', cache_control: { type: 'ephemeral' } }];
for (const role of ['system', 'developer']) {
  assert.deepEqual(apply({ messages: [{ role, content: parts }, ...users] }).messages, [
    { role, content: [{ type: 'text', text: 'Team rule' }, ...parts] },
    ...users,
  ]);
}
assert.deepEqual(apply({ messages: [{ role: 'system', content: 'Existing' }] }).messages, [
  { role: 'system', content: 'Team rule\nExisting' },
]);
assert.deepEqual(apply({ messages: users }).messages, [{ role: 'system', content: 'Team rule' }, ...users]);
assert.deepEqual(apply({ contents: [], systemInstruction: { parts: [{ text: 'Existing' }] } }), {
  contents: [],
  systemInstruction: { parts: [{ text: 'Team rule' }, { text: 'Existing' }] },
});
assert.deepEqual(apply({ input: 'Hello' }), { input: 'Hello', instructions: 'Team rule' });
assert.deepEqual(apply({ input: 'Hello', instructions: 'Existing' }), {
  input: 'Hello',
  instructions: 'Team rule\nExisting',
});
console.log('System prompt middleware tests passed');
