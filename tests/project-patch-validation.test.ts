import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPicaServer } from '../server/index';

type Project = { id: string; name: string; dailyBudgetUsd: unknown; status: string };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pica-project-patch-validation-'));
const server = await createPicaServer({ port: 0, picaHome: dir });
try {
  const patch = async (body: unknown) => {
    const res = await fetch(server.baseUrl + '/api/projects/proj-pica-core', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as { projects?: Project[] } };
  };
  const read = async () => {
    const state = (await (await fetch(server.baseUrl + '/api/state')).json()) as { projects: Project[] };
    return state.projects.find((p) => p.id === 'proj-pica-core')!;
  };
  const before = await read();
  for (const bad of [
    { dailyBudgetUsd: -5 },
    { dailyBudgetUsd: 'x' },
    { monthlyBudgetUsd: 'x' },
    { name: 5 },
    { status: 'bogus' },
  ]) {
    assert.equal((await patch(bad)).status, 400, JSON.stringify(bad));
  }
  assert.deepEqual(await read(), before);

  const ok = await patch({ name: 'Renamed', dailyBudgetUsd: 12, status: 'paused' });
  assert.equal(ok.status, 200);
  const after = await read();
  assert.equal(after.name, 'Renamed');
  assert.equal(after.dailyBudgetUsd, 12);
  assert.equal(after.status, 'paused');
} finally {
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('project patch validation tests passed');
