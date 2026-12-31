import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPicaServer } from '../server/index';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pica-task-comment-'));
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
  const taskId = 'task-hitl-01';
  const comments = async () => (await call('GET', '/api/state')).json.tasks.find((t: any) => t.id === taskId).comments ?? [];
  const before = (await comments()).length;
  for (const bad of [{ content: 5 }, { content: {} }, { content: '   ' }, {}, { content: 'hi', author: 7 }, { content: 'hi', authorKind: 'robot' }]) {
    assert.equal((await call('POST', `/api/tasks/${taskId}/comments`, bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await comments()).length, before);
  assert.equal((await call('POST', '/api/tasks/no-such-task/comments', { content: 'hi' })).status, 404);
  const ok = await call('POST', `/api/tasks/${taskId}/comments`, { content: 'Looks good', authorKind: 'human' });
  assert.equal(ok.status, 200);
  const after = await comments();
  assert.equal(after.length, before + 1);
  assert.equal(after[after.length - 1].content, 'Looks good');
} finally {
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('task comment type tests passed');
