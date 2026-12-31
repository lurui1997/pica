import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncLibraryToDisk } from '../server/librarySync';
import type { PicaState } from '../src/types/pica';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pica-sync-'));
try {
  const file = path.join(home, 'agent.json');
  const state = {
    agents: [{ id: 'custom-agent', configFormat: 'json', configPath: '~/agent.json' }],
    instructions: [],
    mcpServers: [{ name: 'managed', enabled: true, targets: ['custom-agent'], command: 'node', args: [] }],
  } as unknown as PicaState;

  for (const original of ['{ broken', '{ // comment\n "keep": true }', 'null', '[]', '"text"']) {
    fs.writeFileSync(file, original);
    assert.throws(() => syncLibraryToDisk(state, home));
    assert.equal(fs.readFileSync(file, 'utf8'), original);
  }

  fs.writeFileSync(file, JSON.stringify({ keep: true, mcpServers: { personal: { command: 'personal' } } }));
  syncLibraryToDisk(state, home);
  const result = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(result.keep, true);
  assert.deepEqual(result.mcpServers.personal, { command: 'personal' });
  assert.equal(result.mcpServers.managed.command, 'node');

  fs.unlinkSync(file);
  syncLibraryToDisk(state, home);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers.managed.command, 'node');
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
console.log('Library sync configuration preservation tests passed');
