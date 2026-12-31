import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPicaServer } from '../server/index';

type Runtime = { id: string; tenantId: string; name: string };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pica-runtime-patch-'));
const server = await createPicaServer({ port: 0, picaHome: dir });
try {
  const state = (await (await fetch(server.baseUrl + '/api/state')).json()) as { runtimes: Runtime[] };
  const before = state.runtimes.find((r) => r.id === 'rt-claude-local')!;
  const res = await fetch(server.baseUrl + '/api/runtimes/rt-claude-local', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'rt-hijack', tenantId: 'other', name: 'Renamed runtime' }),
  });
  assert.equal(res.status, 200);
  const after = ((await res.json()) as { runtimes: Runtime[] }).runtimes;
  assert.equal(after.some((r) => r.id === 'rt-hijack'), false);
  const runtime = after.find((r) => r.id === 'rt-claude-local');
  assert.ok(runtime);
  assert.equal(runtime.tenantId, before.tenantId);
  assert.equal(runtime.name, 'Renamed runtime');
} finally {
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('runtime patch identity tests passed');
