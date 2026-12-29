import assert from 'node:assert/strict';
import { StreamUnmasker } from '../server/streamUnmask';

const placeholder = '{{PICA_EMAIL_1}}';
const mapping = { [placeholder]: 'alice@example.com' };
const input = 'before ' + placeholder + ' and ' + placeholder + ' after';
const expected = 'before alice@example.com and alice@example.com after';

function run(chunks: string[]): string {
  const unmasker = new StreamUnmasker(mapping);
  return chunks.map((chunk) => unmasker.push(chunk)).join('') + unmasker.flush();
}

for (let i = 0; i <= input.length; i++) {
  assert.equal(run([input.slice(0, i), input.slice(i)]), expected, 'split at ' + i);
}
assert.equal(run(Array.from(input)), expected);
assert.equal(run(['literal ', '{']), 'literal {');
assert.equal(run(['literal {', 'text}']), 'literal {text}');
assert.equal(run(['{', '{unknown}}']), '{{unknown}}');
const empty = new StreamUnmasker({});
assert.equal(empty.push('{') + empty.flush(), '{');

console.log('stream placeholder boundary tests passed');
