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

try {
  for (const invalid of [[], ['personal'], 'text', '', 0, 42, false]) {
    const original = JSON.stringify({ keep: true, mcpServers: invalid });
    fs.writeFileSync(file, original);
    assert.throws(() => syncLibraryToDisk(state, home), /mcpServers.*JSON object/);
    assert.equal(fs.readFileSync(file, 'utf8'), original);
  }
  for (const original of [{}, { mcpServers: null }, { mcpServers: { personal: { command: 'personal' } } }]) {
    fs.writeFileSync(file, JSON.stringify(original));
    syncLibraryToDisk(state, home);
    const result = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(result.mcpServers.managed.command, 'node');
    if (original.mcpServers) assert.deepEqual(result.mcpServers.personal, { command: 'personal' });
  }
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
console.log('Library sync MCP server validation tests passed');
