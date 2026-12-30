import assert from 'node:assert/strict';
import { restoreMaskedText, runPrivacyMasking } from '../src/engine/masking';
import type { MaskRuleConfig } from '../src/types/pica';

const rules = [{
  id: 'emails',
  category: 'pii',
  label: 'Email',
  description: '',
  enabled: true,
  action: 'mask',
  samplePlaceholder: '',
} satisfies MaskRuleConfig];
const email = runPrivacyMasking('dev@acme.io', rules, [], [], true);
const tag = email.maskedText.match(/_([a-z0-9]{6})/)![1];

for (const word of ['EMAIL', 'CUSTOM', tag]) {
  const suffix = ' EMAIL CUSTOM ' + tag + ' {{EMAIL_abcdef}}';
  const input = 'dev@acme.io' + suffix;
  const result = runPrivacyMasking(input, rules, [word], [], true);
  const expectedSuffix = runPrivacyMasking(suffix, rules, [word], [], true);
  assert.equal(result.maskedText, email.maskedText + expectedSuffix.maskedText);
  assert.equal(restoreMaskedText(result.maskedText, result.placeholderToReal), input);
}

const literal = '{{EMAIL_abcdef}}';
const unknown = runPrivacyMasking(literal, [], ['EMAIL'], [], true);
assert.notEqual(unknown.maskedText, literal);
assert.equal(restoreMaskedText(unknown.maskedText, unknown.placeholderToReal), literal);
console.log('Custom masking placeholder tests passed');
