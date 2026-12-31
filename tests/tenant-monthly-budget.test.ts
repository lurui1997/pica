import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPicaServer } from '../server/index';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pica-tenant-budget-'));
const server = await createPicaServer({ port: 0, picaHome: dir });
try {
  const call = async (method: string, route: string, body?: unknown) => {
    const res = await fetch(server.baseUrl + route, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as { tenants?: Array<{ id: string; name: string; monthlyBudgetUsd: number }> } };
  };
  const zero = await call('POST', '/api/tenants', { name: 'ZeroBudget', monthlyBudgetUsd: 0 });
  assert.equal(zero.status, 200);
  assert.equal(zero.json.tenants?.find((t) => t.name === 'ZeroBudget')?.monthlyBudgetUsd, 0);

  const missing = await call('POST', '/api/tenants', { name: 'DefaultBudget' });
  assert.equal(missing.json.tenants?.find((t) => t.name === 'DefaultBudget')?.monthlyBudgetUsd, 500);

  const negative = await call('POST', '/api/tenants', { name: 'NegBudget', monthlyBudgetUsd: -50 });
  assert.equal(negative.status, 400);

  const patched = await call('PATCH', '/api/tenants/tenant-atelier', { monthlyBudgetUsd: -7 });
  assert.equal(patched.status, 400);
  const state = await call('GET', '/api/state');
  assert.equal(state.json.tenants?.find((t) => t.id === 'tenant-atelier')?.monthlyBudgetUsd, 480);

  const zeroPatch = await call('PATCH', '/api/tenants/tenant-atelier', { monthlyBudgetUsd: 0 });
  assert.equal(zeroPatch.status, 200);
  assert.equal(zeroPatch.json.tenants?.find((t) => t.id === 'tenant-atelier')?.monthlyBudgetUsd, 0);
} finally {
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('tenant monthly budget tests passed');
