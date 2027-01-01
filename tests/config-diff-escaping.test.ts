import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateSurgicalConfigDiff } from '../src/engine/configDiff';
import type { AgentItem } from '../src/types/pica';

test('JSON and TOML config diffs escape quotes and backslashes', () => {
  const nativeModel = 'provider/old"name';
  const currentModel = 'new\\model"name';
  const agent = {
    nativeModel, currentModel, reasoningEffort: 'high', protocol: 'openai-chat',
    configPath: '/tmp/config', configFormat: 'json',
  } as AgentItem;
  const json = generateSurgicalConfigDiff(agent, 8080);
  for (const line of json) {
    if (line.text.includes('"model":') || line.text.includes('"reasoningEffort":')) {
      const raw = line.text.replace(/^[+-]/, '').trim().replace(/,$/, '');
      const parsed = JSON.parse('{' + raw + '}');
      if ('model' in parsed) {
        assert.equal(parsed.model, line.type === 'del' ? nativeModel : currentModel);
      }
    }
  }
  const toml = generateSurgicalConfigDiff({ ...agent, configFormat: 'toml' }, 8080);
  assert.ok(toml.some(line => line.text === '+ model = ' + JSON.stringify(currentModel)));
  assert.ok(toml.some(line => line.text === '- model = ' + JSON.stringify('old"name')));
  const plain = generateSurgicalConfigDiff({ ...agent, nativeModel: 'a', currentModel: 'b' }, 8080);
  assert.ok(plain.some(line => line.text === '+  "model": "b",'));
});
