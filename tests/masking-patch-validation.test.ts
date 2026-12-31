import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPicaServer } from '../server/index';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pica-masking-patch-'));
const server = await createPicaServer({ port: 0, picaHome: dir });
try {
  const patch = async (body: unknown) => {
    const res = await fetch(server.baseUrl + '/api/masking', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as any };
  };
  const state = async () => (await (await fetch(server.baseUrl + '/api/state')).json()) as any;
  const before = await state();
  for (const bad of [
    { customMaskWords: [1, {}] },
    { neverMaskList: 'word' },
    { maskingEnabled: 'no' },
    { localNerEnabled: 1 },
    { rulePatch: { ruleId: 'api_keys', enabled: 'no' } },
    { rulePatch: { ruleId: 'api_keys', action: 'bogus' } },
    { rulePatch: [] },
  ]) {
    assert.equal((await patch(bad)).status, 400, JSON.stringify(bad));
  }
  const unchanged = await state();
  assert.deepEqual(unchanged.customMaskWords, before.customMaskWords);
  assert.deepEqual(unchanged.maskRules, before.maskRules);

  const ok = await patch({ customMaskWords: ['Project Falcon'], rulePatch: { ruleId: 'api_keys', action: 'block' } });
  assert.equal(ok.status, 200);
  const after = await state();
  assert.deepEqual(after.customMaskWords, ['Project Falcon']);
  assert.equal(after.maskRules.find((r: any) => r.id === 'api_keys').action, 'block');
} finally {
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('masking patch validation tests passed');
