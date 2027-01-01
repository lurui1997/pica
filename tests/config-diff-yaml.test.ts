import assert from 'node:assert/strict';
import { generateSurgicalConfigDiff } from '../src/engine/configDiff';
import type { AgentItem } from '../src/types/pica';

for (const [value, expected] of [
  ['provider/model-v1.2', 'provider/model-v1.2'],
  ['model # comment', '"model # comment"'],
  ['model: value', '"model: value"'],
  ['first\nsecond', '"first\\nsecond"'],
  ['true', '"true"'],
  ['null', '"null"'],
  ['123', '"123"'],
  ['', '""'],
  [' padded ', '" padded "'],
]) {
  const agent = {
    nativeModel: value, currentModel: value, reasoningEffort: 'high',
    protocol: 'openai-chat', configPath: '/tmp/config', configFormat: 'yaml',
  } as AgentItem;
  const lines = generateSurgicalConfigDiff(agent, 8080).map(line => line.text);
  assert.ok(lines.includes('- model: ' + expected), JSON.stringify(lines));
  assert.ok(lines.includes('+ model: ' + expected), JSON.stringify(lines));
}
console.log('YAML configuration diff tests passed');
