import assert from 'node:assert/strict';
import {
  classifyUpstreamError,
  clientStatusForError,
  redactErrorSummary,
  shouldFailover,
} from '../server/errorClass';

function testClasses() {
  assert.equal(classifyUpstreamError({ status: 429, body: { error: { message: 'rate limit' } } }).class, 'rate_limit');
  assert.equal(classifyUpstreamError({ status: 402, body: { error: { message: 'insufficient_quota' } } }).class, 'quota');
  assert.equal(
    classifyUpstreamError({ status: 400, body: { error: { message: 'invalid_request_error: bad tool' } } }).class,
    'invalid_request'
  );
  assert.equal(classifyUpstreamError({ status: 401, body: { error: { message: 'invalid api key' } } }).class, 'auth');
  assert.equal(classifyUpstreamError({ status: 503, body: { error: { message: 'overloaded' } } }).class, 'overloaded');
  assert.equal(classifyUpstreamError({ networkError: 'ECONNRESET' }).class, 'network');
}

function testContextOverflowWrappedIn502() {
  const classified = classifyUpstreamError({
    status: 502,
    body: {
      error: {
        message: 'Bad gateway: This model\'s maximum context length is 128000 tokens. context_length_exceeded',
      },
    },
  });
  assert.equal(classified.class, 'context_overflow');
  assert.equal(shouldFailover(classified.class), false);
  assert.equal(clientStatusForError(classified.class, 502), 400);

  const invalidWrapped = classifyUpstreamError({
    status: 500,
    body: { error: { type: 'invalid_request_error', message: 'tools schema is invalid' } },
  });
  assert.equal(invalidWrapped.class, 'invalid_request');
  assert.equal(shouldFailover(invalidWrapped.class), false);
  assert.equal(clientStatusForError(invalidWrapped.class, 500), 400);
}

function testFailoverPolicy() {
  assert.equal(shouldFailover('rate_limit'), true);
  assert.equal(shouldFailover('quota'), true);
  assert.equal(shouldFailover('overloaded'), true);
  assert.equal(shouldFailover('network'), true);
  assert.equal(shouldFailover('auth'), true);
  assert.equal(shouldFailover('context_overflow'), false);
  assert.equal(shouldFailover('invalid_request'), false);
}

function testRedaction() {
  const summary = redactErrorSummary({
    error: {
      message: 'invalid key sk-proj-SECRETSECRETSECRETSECRET and Bearer abc.def.ghi',
    },
  });
  assert.ok(!summary.includes('sk-proj-SECRETSECRETSECRETSECRET'));
  assert.ok(!summary.toLowerCase().includes('bearer abc.def.ghi'));
}

testClasses();
testContextOverflowWrappedIn502();
testFailoverPolicy();
testRedaction();

console.log('✓ error classification and failover policy tests passed');
