import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPicaServer } from '../server/index';

type Runtime = { name: string; kind: string; protocol: string; maxSlots: number };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pica-runtime-create-'));
const server = await createPicaServer({ port: 0, picaHome: dir });
try {
  const call = async (method: string, route: string, body?: unknown) => {
    const res = await fetch(server.baseUrl + route, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as { runtimes?: Runtime[] } };
  };
  const before = (await call('GET', '/api/state')).json.runtimes?.length ?? 0;
  for (const bad of [
    { kind: 'bogus' },
    { protocol: 'bogus' },
    { maxSlots: -3 },
    { maxSlots: 2.5 },
    { maxSlots: '4' },
    { name: 5 },
    { capabilities: 'x' },
    { capabilities: [1] },
  ]) {
    assert.equal((await call('POST', '/api/runtimes', bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await call('GET', '/api/state')).json.runtimes?.length, before);
  const ok = await call('POST', '/api/runtimes', { name: 'Worker', kind: 'local-cli', maxSlots: 2, capabilities: ['CLI'] });
  assert.equal(ok.status, 200);
  const created = ok.json.runtimes?.find((r) => r.name === 'Worker');
  assert.equal(created?.kind, 'local-cli');
  assert.equal(created?.maxSlots, 2);
  assert.equal((await call('POST', '/api/runtimes', {})).status, 200);
} finally {
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('runtime create validation tests passed');
