import assert from 'node:assert/strict';
import { GatewayRouter } from '../server/router';
import type { ProviderItem } from '../src/types/pica';

const originalNow = Date.now;
const now = Date.parse('2026-12-29T12:00:00Z');
Date.now = () => now;
try {
  const provider = { id: 'test', health: 'healthy' } as ProviderItem;
  const check = (header: string | null, expected: number) => {
    const router = new GatewayRouter();
    router.markProviderFailed(provider.id, 429, header);
    assert.equal(router.getEffectiveHealth(provider).health, 'rate_limited');
    assert.equal(router.getEffectiveHealth(provider).retryAfterSec, expected, String(header));
  };
  check('120', 120);
  check(new Date(now + 120_000).toUTCString(), 120);
  check(new Date(now + 1_000).toUTCString(), 1);
  check('Tuesday, 29-Dec-26 12:02:00 GMT', 120);
  check('invalid', 45);
  check(new Date(now - 1_000).toUTCString(), 45);
  check(null, 45);
} finally {
  Date.now = originalNow;
}
console.log('Retry-After date tests passed');
