import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPicaServer } from '../server/index';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pica-task-enum-'));
const server = await createPicaServer({ port: 0, picaHome: dir });
try {
  const call = async (method: string, route: string, body?: unknown) => {
    const res = await fetch(server.baseUrl + route, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as any };
  };
  const before = (await call('GET', '/api/state')).json.tasks.length;
  for (const bad of [{ title: 'T', riskLevel: 'bogus' }, { title: 'T', actionType: 'bogus' }, { title: 5 }, { title: 'T', description: {} }]) {
    assert.equal((await call('POST', '/api/tasks', bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await call('GET', '/api/state')).json.tasks.length, before);
  const ok = await call('POST', '/api/tasks', { title: 'Valid task', riskLevel: 'low' });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.task.riskLevel, 'low');

  const taskId = 'task-hitl-01';
  const statusBefore = (await call('GET', '/api/state')).json.tasks.find((t: any) => t.id === taskId).status;
  assert.equal((await call('PATCH', '/api/tasks/' + taskId, { status: 'bogus' })).status, 400);
  assert.equal((await call('GET', '/api/state')).json.tasks.find((t: any) => t.id === taskId).status, statusBefore);
  assert.equal((await call('PATCH', '/api/tasks/' + taskId, { status: 'in_progress' })).status, 200);
  assert.equal((await call('GET', '/api/state')).json.tasks.find((t: any) => t.id === taskId).status, 'in_progress');
} finally {
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('task enum validation tests passed');
