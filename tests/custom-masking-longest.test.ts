import assert from 'node:assert/strict';
import { restoreMaskedText, runPrivacyMasking } from '../src/engine/masking';

const input = 'Acme Secret Project / Acme / Acme Secret / 星河计划';
const expected = runPrivacyMasking(input, [], ['Acme Secret Project', 'Acme Secret', 'Acme', '星河计划', '星河'], [], true);
const words = Object.freeze(['Acme', ' 星河 ', 'Acme Secret', '星河计划', 'Acme Secret Project', 'Acme', '']) as string[];
const result = runPrivacyMasking(input, [], words, [], true);

assert.equal(result.maskedText, expected.maskedText);
assert.ok(!result.maskedText.includes('Secret'));
assert.ok(!result.maskedText.includes('计划'));
assert.equal(restoreMaskedText(result.maskedText, result.placeholderToReal), input);
assert.equal(words[0], 'Acme');

const allowed = runPrivacyMasking('Public Name / Acme Secret Project', [], ['Acme', 'Acme Secret Project', 'Public Name'], ['Public Name'], true);
assert.ok(allowed.maskedText.startsWith('Public Name / {{CUSTOM_'));
console.log('Custom masking longest-match tests passed');
