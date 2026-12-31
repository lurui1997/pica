import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPicaServer } from '../server/index';
import { parseDaysValid } from '../server/budgets';

assert.equal(parseDaysValid(undefined), 30);
assert.equal(parseDaysValid(7), 7);
assert.equal(parseDaysValid('90'), 90);
assert.equal(parseDaysValid(3650), 3650);
for (const bad of [0, -3, 2.5, 1e9, 'soon', true, 3651]) {
  assert.equal(parseDaysValid(bad), null, String(bad));
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pica-token-days-'));
const server = await createPicaServer({ port: 0, picaHome: dir });
try {
  const issue = async (body: Record<string, unknown>) => {
    const res = await fetch(server.baseUrl + '/api/tokens', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as { token?: { expiresAt: string } } };
  };
  const normal = await issue({ name: 'Week', daysValid: 7 });
  assert.equal(normal.status, 200);
  assert.match(normal.json.token?.expiresAt ?? '', /^\d{4}-\d{2}-\d{2}$/);

  const huge = await issue({ name: 'Huge', daysValid: 1e9 });
  assert.equal(huge.status, 400);

  const fraction = await issue({ name: 'Fraction', daysValid: 2.5 });
  assert.equal(fraction.status, 400);
} finally {
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('token daysValid tests passed');
