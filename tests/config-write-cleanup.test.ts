import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncLibraryToDisk } from '../server/librarySync';
import type { PicaState } from '../src/types/pica';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pica-sync-regression-'));
const file = path.join(home, 'agent.json');
const state = {
  agents: [{ id: 'custom-agent', configFormat: 'json', configPath: '~/agent.json' }],
  instructions: [],
  mcpServers: [{ name: 'managed', enabled: true, targets: ['custom-agent'], command: 'node', args: [] }],
} as unknown as PicaState;
import { applyAgentModelOnDisk, restoreAgentConfigOnDisk } from '../server/agentConfig';
import type { AgentItem } from '../src/types/pica';

try {
  fs.writeFileSync(file, '{}');
  const originalRename = fs.renameSync;
  const failure = new Error('simulated rename failure');
  fs.renameSync = () => { throw failure; };
  try {
    assert.throws(() => syncLibraryToDisk(state, home), (error) => error === failure);
    const agent = {
      id: 'custom-agent', name: 'Custom', configFormat: 'json', configPath: '~/agent.json',
      protocol: 'openai-chat', nativeModel: 'native', currentModel: 'native', reasoningEffort: 'medium',
    } as unknown as AgentItem;
    assert.throws(
      () => applyAgentModelOnDisk(agent, 'provider/model', 'medium', 3425, path.join(home, 'backups'), home),
      (error) => error === failure
    );
  } finally {
    fs.renameSync = originalRename;
  }
  assert.equal(fs.readFileSync(file, 'utf8'), '{}');
  assert.deepEqual(fs.readdirSync(home).sort(), ['agent.json', 'backups']);

  const directoryTarget = path.join(home, '.claude', 'CLAUDE.md');
  fs.mkdirSync(path.dirname(directoryTarget), { recursive: true });
  fs.writeFileSync(directoryTarget, 'original instructions');
  state.agents = [{ id: 'claude-code', configFormat: 'toml', configPath: '~/unused.toml' }] as any;
  syncLibraryToDisk(state, home);
  assert.equal(fs.readFileSync(directoryTarget, 'utf8'), 'original instructions\n');
  syncLibraryToDisk({ ...state, agents: [{ id: 'custom-agent', configFormat: 'json', configPath: '~/agent.json' }] } as unknown as PicaState, home);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers.managed.command, 'node');
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
console.log('Atomic configuration write cleanup tests passed');
