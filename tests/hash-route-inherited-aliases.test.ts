import assert from 'node:assert/strict';
import { isKnownSectionHash, resolveSurface, sectionFromHash, sectionFromToken } from '../src/lib/hashRoute';

for (const token of ['constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty']) {
  assert.equal(sectionFromToken(token), null, token);
  assert.equal(sectionFromHash('#/' + token), 'workspace', token);
  assert.equal(isKnownSectionHash('#/' + token), false, token);
  assert.deepEqual(resolveSurface({ hostname: 'example.com', search: '', hash: '#/' + token }), { kind: 'landing' });
}
assert.equal(sectionFromHash('#/setup'), 'quickstart');
assert.equal(isKnownSectionHash('#/setup'), false);
assert.equal(sectionFromHash('#/gateway'), 'gateway');
assert.equal(isKnownSectionHash('#/gateway'), true);
console.log('Hash route alias tests passed');
