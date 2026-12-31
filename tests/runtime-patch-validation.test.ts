import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPicaServer } from '../server/index';

type Runtime = { id: string; name: unknown; status: string; maxSlots: unknown; latencyMs: unknown; kind: unknown };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pica-runtime-patch-validation-'));
const server = await createPicaServer({ port: 0, picaHome: dir });
try {
  const state = async () => ((await (await fetch(server.baseUrl + '/api/state')).json()) as { runtimes: Runtime[] }).runtimes;
  const id = (await state())[0].id;
  const patch = async (body: unknown) => {
    const res = await fetch(server.baseUrl + '/api/runtimes/' + id, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.status;
  };
  const before = (await state()).find((r) => r.id === id);
  for (const bad of [{ status: 'bogus' }, { maxSlots: -1 }, { maxSlots: 1.5 }, { latencyMs: 'x' }, { kind: 5 }, { name: {} }]) {
    assert.equal(await patch(bad), 400, JSON.stringify(bad));
  }
  assert.deepEqual((await state()).find((r) => r.id === id), before);
  assert.equal(await patch({ status: 'degraded', maxSlots: 3, name: 'Renamed runtime' }), 200);
  const after = (await state()).find((r) => r.id === id)!;
  assert.equal(after.status, 'degraded');
  assert.equal(after.maxSlots, 3);
  assert.equal(after.name, 'Renamed runtime');
} finally {
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('runtime patch validation tests passed');
