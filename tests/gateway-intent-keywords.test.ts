import assert from 'node:assert/strict';
import { GatewayRouter } from '../server/router';
import type { PicaState } from '../src/types/pica';

const state = {
  providers: ['a', 'b', 'c'].map((id) => ({ id, enabled: true, health: 'healthy' })),
  groups: [{
    id: 'test',
    strategy: 'intent',
    members: ['a/default', 'b/blank', 'c/code'],
    defaultModel: 'a/default',
    intentRules: [
      { label: 'blank', keywords: ['', '   ', '\n'], targetModel: 'b/blank' },
      { label: 'code', keywords: ['  ReFaCtOr  '], targetModel: 'c/code' },
    ],
  }],
} as unknown as PicaState;

const router = new GatewayRouter();
const fallback = router.resolveCandidateList('group/test', state, 'hello there', false, 's1');
assert.equal(fallback.candidates[0], 'a/default');
assert.equal(fallback.matchedRule, '通用默认高阶模型');

const matched = router.resolveCandidateList('group/test', state, 'Please refactor this', false, 's1');
assert.equal(matched.candidates[0], 'c/code');
assert.equal(matched.matchedRule, 'code');
console.log('Gateway intent keyword tests passed');
