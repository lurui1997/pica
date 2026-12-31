import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPicaServer } from '../server/index';
import { parseOptionalBudget } from '../server/budgets';

assert.equal(parseOptionalBudget(undefined, 15), 15);
assert.equal(parseOptionalBudget('', 15), 15);
assert.equal(parseOptionalBudget(0, 15), 0);
assert.equal(parseOptionalBudget('2.5', 15), 2.5);
for (const bad of [-1, '-3', 'abc', true, {}, [], 'Infinity']) {
  assert.equal(parseOptionalBudget(bad, 15), null, String(bad));
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pica-token-budget-'));
const server = await createPicaServer({ port: 0, picaHome: dir });
try {
  const issue = async (body: Record<string, unknown>) => {
    const res = await fetch(server.baseUrl + '/api/tokens', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as { token?: { dailyBudgetUsd: number } } };
  };
  const zero = await issue({ name: 'Unlimited', dailyBudgetUsd: 0 });
  assert.equal(zero.status, 200);
  assert.equal(zero.json.token?.dailyBudgetUsd, 0);

  const missing = await issue({ name: 'Default' });
  assert.equal(missing.json.token?.dailyBudgetUsd, 15);

  const negative = await issue({ name: 'Negative', dailyBudgetUsd: -5 });
  assert.equal(negative.status, 400);

  const text = await issue({ name: 'Text', dailyBudgetUsd: 'lots' });
  assert.equal(text.status, 400);
} finally {
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('token daily budget tests passed');
