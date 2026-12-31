import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPicaServer } from '../server/index';

type Project = { id: string; tenantId: string; name: string; spendTodayUsd: number; spendMonthUsd: number };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pica-project-patch-'));
const server = await createPicaServer({ port: 0, picaHome: dir });
try {
  const state = (await (await fetch(server.baseUrl + '/api/state')).json()) as { projects: Project[] };
  const before = state.projects.find((p) => p.id === 'proj-pica-core')!;
  const res = await fetch(server.baseUrl + '/api/projects/proj-pica-core', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'hijacked', tenantId: 'other', spendTodayUsd: 999, spendMonthUsd: 999, name: 'Renamed' }),
  });
  assert.equal(res.status, 200);
  const after = ((await res.json()) as { projects: Project[] }).projects;
  assert.equal(after.some((p) => p.id === 'hijacked'), false);
  const project = after.find((p) => p.id === 'proj-pica-core');
  assert.ok(project);
  assert.equal(project.tenantId, before.tenantId);
  assert.equal(project.spendTodayUsd, before.spendTodayUsd);
  assert.equal(project.spendMonthUsd, before.spendMonthUsd);
  assert.equal(project.name, 'Renamed');
} finally {
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('project patch identity tests passed');
