import assert from 'node:assert/strict';
import { redactErrorSummary } from '../server/errorClass.ts';

const summary = redactErrorSummary(
  'bad api_key=abcdef123456 "access_token": "tok_987654321" google AIzaSyA-1234567890abcdefghijklmnop end',
);
assert.ok(!summary.includes('abcdef123456'), summary);
assert.ok(!summary.includes('tok_987654321'), summary);
assert.ok(!summary.includes('AIzaSyA-1234567890abcdefghijklmnop'), summary);
assert.ok(summary.includes('api_key=••••'), summary);
assert.ok(summary.includes('end'), summary);

const plain = redactErrorSummary('upstream returned HTTP 503');
assert.equal(plain, 'upstream returned HTTP 503');
console.log('error summary redaction tests passed');
