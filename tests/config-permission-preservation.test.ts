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
  if (process.platform !== 'win32') {
    for (const mode of [0o600, 0o640, 0o644]) {
      fs.writeFileSync(file, '{}');
      fs.chmodSync(file, mode);
      syncLibraryToDisk(state, home);
      assert.equal(fs.statSync(file).mode & 0o777, mode);

      const agent = {
        id: 'custom-agent', name: 'Custom', configFormat: 'json', configPath: '~/agent.json',
        protocol: 'openai-chat', nativeModel: 'native', currentModel: 'native', reasoningEffort: 'medium',
      } as unknown as AgentItem;
      const backups = path.join(home, 'backups-' + mode);
      applyAgentModelOnDisk(agent, 'provider/model', 'medium', 3425, backups, home);
      assert.equal(fs.statSync(file).mode & 0o777, mode);
      restoreAgentConfigOnDisk(agent, backups, home);
      assert.equal(fs.statSync(file).mode & 0o777, mode);
    }
  }
  fs.unlinkSync(file);
  syncLibraryToDisk(state, home);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers.managed.command, 'node');
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
console.log('Configuration permission preservation tests passed');
