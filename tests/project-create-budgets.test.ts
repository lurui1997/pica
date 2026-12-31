import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPicaServer } from '../server/index';

type Project = { name: string; dailyBudgetUsd: number; monthlyBudgetUsd: number };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pica-project-create-budgets-'));
const server = await createPicaServer({ port: 0, picaHome: dir });
try {
  const call = async (method: string, route: string, body?: unknown) => {
    const res = await fetch(server.baseUrl + route, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as { projects?: Project[]; error?: string } };
  };
  const before = (await call('GET', '/api/state')).json.projects?.length ?? 0;
  for (const bad of [
    { dailyBudgetUsd: -5 },
    { monthlyBudgetUsd: -5 },
    { monthlyBudgetUsd: 'abc' },
    { dailyBudgetUsd: true },
    { monthlyBudgetUsd: [] },
  ]) {
    const res = await call('POST', '/api/projects', { name: 'Bad budget', ...bad });
    assert.equal(res.status, 400, JSON.stringify(bad));
  }
  assert.equal((await call('GET', '/api/state')).json.projects?.length, before);

  const ok = await call('POST', '/api/projects', { name: 'Good budget', dailyBudgetUsd: 7, monthlyBudgetUsd: 90 });
  assert.equal(ok.status, 200);
  const good = ok.json.projects?.find((p) => p.name === 'Good budget');
  assert.equal(good?.dailyBudgetUsd, 7);
  assert.equal(good?.monthlyBudgetUsd, 90);

  const dflt = await call('POST', '/api/projects', { name: 'Default budget' });
  assert.equal(dflt.status, 200);
  const fallback = dflt.json.projects?.find((p) => p.name === 'Default budget');
  assert.equal(fallback?.dailyBudgetUsd, 20);
  assert.equal(fallback?.monthlyBudgetUsd, 250);
} finally {
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('project create budget tests passed');
