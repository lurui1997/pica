import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPicaServer } from '../server/index';

type Remote = { mode: string; rateLimitRpm: unknown; requireBearerForRemote: unknown };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pica-remote-'));
const server = await createPicaServer({ port: 0, picaHome: dir });
try {
  const patch = async (body: unknown) => {
    const res = await fetch(server.baseUrl + '/api/remote', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as { remoteAccess?: Remote } };
  };
  const ok = await patch({ mode: 'tailscale', rateLimitRpm: 120, requireBearerForRemote: true });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.remoteAccess?.mode, 'tailscale');

  for (const body of [
    { mode: 'anything' },
    { rateLimitRpm: 'fast' },
    { rateLimitRpm: -1 },
    { requireBearerForRemote: 'no' },
    { tlsTerminatedByProxy: 1 },
  ]) {
    const bad = await patch(body);
    assert.equal(bad.status, 400, JSON.stringify(body));
  }
  const state = (await (await fetch(server.baseUrl + '/api/state')).json()) as { remoteAccess: Remote };
  assert.equal(state.remoteAccess.mode, 'tailscale');
  assert.equal(state.remoteAccess.rateLimitRpm, 120);
  assert.equal(state.remoteAccess.requireBearerForRemote, true);
} finally {
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('remote access validation tests passed');
