import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyAgentModelOnDisk } from '../server/agentConfig';
import type { AgentItem } from '../src/types/pica';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pica-literal-config-'));
try {
  for (const format of ['toml', 'yaml'] as const) {
    const file = path.join(home, 'agent.' + format);
    const agent = {
      id: 'agent', name: 'Agent', configFormat: format, configPath: file,
      protocol: 'openai-chat', nativeModel: 'native', currentModel: 'native',
      reasoningEffort: 'medium',
    } as AgentItem;
    for (const model of ['provider/model', 'model$$', 'model$&', "model$'tail", 'model$`tail']) {
      const initial = format === 'toml'
        ? 'before = "keep"\nmodel = "old"\nmodel_reasoning_effort = "low"\n'
        : 'before: keep\nmodel: old\n';
      fs.writeFileSync(file, initial);
      const result = applyAgentModelOnDisk(agent, model, 'high', 3425, path.join(home, 'backups'), home);
      const expected = format === 'toml' ? 'model = "' + model + '"' : 'model: ' + model;
      assert.ok(result.written.split('\n').includes(expected), result.written);
      assert.equal(fs.readFileSync(file, 'utf8'), result.written);
      assert.ok(result.written.startsWith('before'));
    }
  }
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
console.log('Literal configuration replacement tests passed');
