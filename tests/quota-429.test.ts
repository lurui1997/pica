import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyUpstreamError, clientStatusForError, shouldFailover } from '../server/errorClass';

test('HTTP 429 distinguishes exhausted quota from temporary rate limits', () => {
  const quota = classifyUpstreamError({
    status: 429,
    body: { error: { code: 'insufficient_quota', type: 'insufficient_quota', message: 'You exceeded your current quota' } },
  });
  assert.equal(quota.class, 'quota');
  assert.equal(clientStatusForError(quota.class, quota.status), 402);
  assert.equal(shouldFailover(quota.class), true);

  const rate = classifyUpstreamError({ status: 429, body: { error: { message: 'Rate limit reached' } } });
  assert.equal(rate.class, 'rate_limit');
  assert.equal(clientStatusForError(rate.class, rate.status), 429);
  assert.equal(classifyUpstreamError({ status: 401, body: 'insufficient_quota' }).class, 'auth');
});
