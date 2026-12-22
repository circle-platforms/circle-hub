import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertionAdvice } from './assertion-advice.ts';

const expect = (text: string, of = 'forwarded') => ({ text, after: 1, quote: { reference: 'src:synthetic', text: of } });

test('an expectation that carries more than three assertions is named with them, and one with three is not', () => {
  assert.deepEqual(assertionAdvice([expect('A=1'), expect('B=1'), expect('C=1'), expect('D=1', 'refused')]), []);
  const [advice, ...rest] = assertionAdvice([expect('GATE_OK'), expect('LISTEN'), expect('A=1'), expect('B=1'), expect('D=1', 'refused')]);
  assert.equal(rest.length, 0);
  assert.match(advice!, /^4 assertions stand for the one expectation "forwarded": "GATE_OK", "LISTEN", "A=1", "B=1"\. Each decides the verdict/);
});
