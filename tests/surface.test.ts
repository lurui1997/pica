import assert from 'node:assert/strict';
import { buildQuickstartSnippets } from '../src/content/quickstartSnippets';
import {
  hashForSection,
  isGovernanceSection,
  resolveSurface,
} from '../src/lib/hashRoute';

function surface(
  hostname: string,
  hash: string,
  search = ''
) {
  return resolveSurface({ hostname, search, hash });
}

const pages = 'lurui1997.github.io';

assert.deepEqual(surface(pages, ''), { kind: 'landing' });
assert.deepEqual(surface(pages, '#'), { kind: 'landing' });
assert.deepEqual(surface(pages, '#/'), { kind: 'landing' });
assert.deepEqual(surface(pages, '#/welcome'), { kind: 'landing' });
assert.deepEqual(surface(pages, '#/workspace'), { kind: 'console', section: 'workspace' });
assert.deepEqual(surface(pages, '#/masking'), { kind: 'console', section: 'masking' });
assert.deepEqual(surface(pages, '#/gateway'), { kind: 'console', section: 'gateway' });
assert.deepEqual(surface(pages, '#/setup'), { kind: 'console', section: 'quickstart' });
assert.deepEqual(surface(pages, '', '?local=1'), { kind: 'console', section: 'workspace' });
assert.deepEqual(surface(pages, '#/welcome', '?local=1'), { kind: 'landing' });

for (const host of ['localhost', '127.0.0.1', '::1', '[::1]']) {
  assert.deepEqual(surface(host, ''), { kind: 'console', section: 'workspace' }, host);
  assert.deepEqual(surface(host, '#/'), { kind: 'console', section: 'workspace' }, host);
}

assert.deepEqual(surface('127.0.0.1', '#/masking'), { kind: 'console', section: 'masking' });
assert.deepEqual(surface('127.0.0.1', '#/welcome'), { kind: 'landing' });
assert.equal(hashForSection('quickstart'), '#/quickstart');

assert.equal(isGovernanceSection('workspace'), true);
assert.equal(isGovernanceSection('tenants'), true);
assert.equal(isGovernanceSection('remote'), true);
assert.equal(isGovernanceSection('insights'), true);
assert.equal(isGovernanceSection('library'), true);
assert.equal(isGovernanceSection('gateway'), false);
assert.equal(isGovernanceSection('quickstart'), false);
assert.equal(isGovernanceSection('masking'), false);
assert.equal(isGovernanceSection('routing'), false);
assert.equal(isGovernanceSection('providers'), false);
assert.equal(isGovernanceSection('agents'), false);

const snippets = buildQuickstartSnippets(3425);
assert.match(snippets.install, /install\.sh/);
assert.match(snippets.install, /^[\s\S]*\npica start$/);
assert.match(snippets.source, /npm start$/);
assert.match(snippets.claudeJson, /ANTHROPIC_BASE_URL": "http:\/\/127\.0\.0\.1:3425"/);
assert.doesNotMatch(snippets.claudeJson, /ANTHROPIC_BASE_URL": "http:\/\/127\.0\.0\.1:3425\/v1"/);
assert.match(snippets.claudeShell, /ANTHROPIC_API_KEY=pica/);
assert.match(snippets.codexToml, /wire_api = "responses"/);
assert.match(snippets.codexToml, /base_url = "http:\/\/127\.0\.0\.1:3425\/v1"/);
assert.match(snippets.codexToml, /env_key = "PICA_GATEWAY_KEY"/);
assert.match(snippets.cursorJson, /OPENAI_BASE_URL": "http:\/\/127\.0\.0\.1:3425\/v1"/);
assert.match(snippets.healthCurl, /\/api\/health$/);
assert.match(snippets.modelsCurl, /\/v1\/models$/);
assert.doesNotMatch(snippets.install, /--secret|--token-flag|PICA_FAKE/);

const custom = buildQuickstartSnippets(4000);
assert.match(custom.install, /pica start --port=4000/);
assert.match(custom.source, /PICA_PORT=4000 npm start/);
assert.match(custom.healthCurl, /127\.0\.0\.1:4000\/api\/health/);

console.log('surface + quickstart snippet tests passed');
