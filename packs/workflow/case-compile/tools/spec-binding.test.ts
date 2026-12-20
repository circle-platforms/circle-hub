// Decision 229: a specification is bound to the recomposition only when the requirement number stands whole in a verbatim line of the
// spec and a verbatim passage of the mind map. Synthetic texts only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSpecBindings, specBindingProblems, type SpecBinding } from './open-compile.ts';

const SPEC = '| 需求号 | 12345 |\n| 标题 | 合成功能 |\n不支持 telnet 协议。\n';
const SUBJECT = '{"root":{"data":{"text":"合成需求 12345 合成功能"}}}';
const binding = (over: Partial<SpecBinding> = {}): SpecBinding => ({ file: 'manual:file:spec/synthetic.md', requirement: '12345', spec_quote: '| 需求号 | 12345 |', subject_quote: '合成需求 12345', ...over });

test('a binding whose quotes stand verbatim in both texts and hold the number whole has no problem', () => {
  assert.deepEqual(specBindingProblems(binding(), 0, { spec: SPEC, subject: SUBJECT }), []);
});

test('an escape ending in a digit is decoded before the number boundary, also under a child and a JSON wrapper', () => {
  const raw = String.raw`{"root":{"data":{"text":"title"},"children":[{"data":{"text":"\u9700\u6c4212345 合成功能"}}]}}`;
  const inspect = (subject: string, quote = '需求12345') =>
    specBindingProblems(binding({subject_quote: quote}), 0, {spec:SPEC, subject});
  for (const item of [raw, JSON.stringify(raw), raw.replace('"text":"\\u','"note":"\\u')]) {
    assert.deepEqual(inspect(item),[]);
    assert.deepEqual(inspect(item,'12345'),[]);
    assert.equal(inspect(item.replace('12345','012345'),'12345').length,1);
    assert.equal(inspect(item.replace('12345','123456'),'12345').length,1);
  }
  assert.equal(inspect(raw.replace('12345','12345\\u0036'),'12345').length,1);
  assert.equal(inspect('{"root":{"data":{"id":"需求12345","text":"需求"},"children":[{"data":{"text":"12345"}}]}}').length,1);
  assert.equal(inspect('{"root":{"data":{"text":"需求12345"}}').length,1);
  assert.deepEqual(inspect('plain 需求12345 text'),[]);
});

test('a quote not in its text, a number that is only part of a longer one, or a text the Hub gave none of is refused at its place', () => {
  assert.equal(specBindingProblems(binding({ spec_quote: '| 需求号 | 12346 |' }), 0, { spec: SPEC, subject: SUBJECT }).length, 1);
  assert.equal(specBindingProblems(binding({ requirement: '1234' }), 1, { spec: SPEC, subject: SUBJECT }).length, 2);
  assert.equal(specBindingProblems(binding(), 2, { spec: null, subject: SUBJECT }).length, 1);
  assert.equal(specBindingProblems(binding(), 2, { spec: SPEC, subject: null }).length, 1);
  const longer = '| 需求号 | 123456 |\n';
  assert.equal(specBindingProblems(binding({ spec_quote: '| 需求号 | 12345' }), 0, { spec: longer, subject: SUBJECT }).length, 1, 'a quote cut inside a longer number of the text');
});

test('the --spec file is a list of one to three bindings of a manual or document-library file and a decimal number', () => {
  assert.deepEqual(parseSpecBindings(JSON.stringify([binding()])), [binding()]);
  for (const bad of ['{', '[]', JSON.stringify([1, 2, 3, 4].map(() => binding())), JSON.stringify([binding({ file: 'agile:mindmap:1' })]), JSON.stringify([binding({ requirement: '12a' })]), JSON.stringify([{ file: 'manual:file:x' }])])
    assert.throws(() => parseSpecBindings(bad), bad);
});

test('a requirement is read in a single decoded mind map node, even when the source uses JSON escapes', () => {
  const subject = String.raw`{"root":{"data":{"text":"Root"},"children":[{"data":{"text":"\u5408\u6210\u9700\u6c42 12345 \u5408\u6210\u529f\u80fd"}}]}}`;
  const check = (text: string) => specBindingProblems(binding(), 0, { spec: SPEC, subject: text });
  assert.deepEqual(check(subject), []);
  assert.equal(check(subject.replace('12345', '123456')).length, 1);
  assert.equal(check(subject.replace('12345', '1234 5')).length, 1);
  assert.equal(check(subject.replace('12345', '12345\\u0036')).length, 1);
  assert.equal(check(subject.replace('"children"', '"unrelated"')).length, 1);
  assert.equal(check(subject.replace(' 12345 ', ' "}},{"data":{"text":"12345 ')).length, 1);
});
