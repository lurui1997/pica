import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPicaServer } from '../server/index';

type Provider = { id: string; enabled: unknown; name: string };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pica-provider-patch-'));
const server = await createPicaServer({ port: 0, picaHome: dir });
try {
  const patch = async (body: unknown) => {
    const res = await fetch(server.baseUrl + '/api/providers/codex', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as { providers?: Provider[] } };
  };
  const renamed = await patch({ id: 'prov-hijack', name: 'Codex renamed', enabled: false });
  assert.equal(renamed.status, 200);
  const providers = renamed.json.providers ?? [];
  assert.equal(providers.some((p) => p.id === 'prov-hijack'), false);
  const codex = providers.find((p) => p.id === 'codex');
  assert.ok(codex);
  assert.equal(codex.name, 'Codex renamed');
  assert.equal(codex.enabled, false);

  const bad = await patch({ enabled: 'yes' });
  assert.equal(bad.status, 400);
  const state = (await (await fetch(server.baseUrl + '/api/state')).json()) as { providers: Provider[] };
  assert.equal(state.providers.find((p) => p.id === 'codex')?.enabled, false);
} finally {
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('provider patch identity tests passed');
