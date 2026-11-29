// The facts a component says of itself and the address of its endpoint, as the page of components and the command read them: bounded,
// unknown when the component does not answer or answers what is not a list, and written to the log by the error's name only.
// No database: the components are fakes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HostedComponent, HostedComponentFact } from '../ports.ts';
import type { Principal } from '../records/api.ts';
import { FACTS_WAIT_MS, MAX_FACTS, MAX_LABEL, MAX_TEXT, endpointOn, readFacts } from './component-facts.ts';

const caller: Principal = { id: 'usr_00000000000000000000000000', name: '合成管理员', role: 'admin' };
const component = (facts?: HostedComponent['facts']): HostedComponent => ({ id: 'demo-one', title: '合成组件', serverFor: async () => { throw new Error('not used'); }, ...(facts === undefined ? {} : { facts }) });

test('the address is the origin the request came on, in lower case, and the endpoint path of the component', () => {
  assert.equal(endpointOn('http://127.0.0.1:7420', 'demo-one'), 'http://127.0.0.1:7420/components/demo-one/mcp');
  assert.equal(endpointOn('https://Hub.Example.Test:8443', 'demo-one'), 'https://hub.example.test:8443/components/demo-one/mcp');
});

test('a component with no part for it says nothing; one that answers is read for the caller who is looking, in the order it gave', async () => {
  const lines: string[] = [];
  assert.equal(await readFacts(component(), caller, (line) => lines.push(line)), undefined);
  let seen: string | undefined;
  const given = await readFacts(component(async (who) => { seen = who.id; return [{ label: '甲', value: 1 }, { label: '乙', value: '二' }, { label: '丙', value: null }]; }), caller, (line) => lines.push(line));
  assert.equal(seen, caller.id);
  assert.deepEqual(given, [{ label: '甲', value: 1 }, { label: '乙', value: '二' }, { label: '丙', value: null }]);
  assert.deepEqual(lines, []);
});

test('a component that rejects, does not answer in time or answers what is not a list is unknown, and the log has the name of the error and not what it said', async () => {
  const lines: string[] = [];
  const log = (line: string): void => void lines.push(line);
  assert.equal(await readFacts(component(async () => { throw new RangeError('synthetic secret-detail'); }), caller, log), null);
  assert.equal(await readFacts(component(async () => ({ not: 'a list' }) as unknown as HostedComponentFact[]), caller, log), null);
  assert.equal(await readFacts(component(() => new Promise<never>(() => {})), caller, log, 20), null, 'a limit that is injected, and the outcome it reports');
  assert.equal(await readFacts(component(() => { throw new TypeError('synthetic: thrown before it returned a promise'); }), caller, log), null);
  assert.equal(lines.length, 4);
  assert.match(lines[0]!, /组件「demo-one」没有给出自己的几项数字：RangeError$/);
  assert.match(lines[1]!, /TypeError$/);
  assert.match(lines[2]!, /Error$/);
  assert.equal(lines.join('\n').includes('secret-detail'), false);
  assert.ok(FACTS_WAIT_MS >= 1000, 'and a component is given time');
});

test('what is shown is bounded: a dozen facts, labels and texts cut with an ellipsis, a value that is not a number or a text unknown, an item without a label left out', async () => {
  const many = Array.from({ length: MAX_FACTS + 8 }, (_, index) => ({ label: `项${index}`, value: index }));
  const shown = await readFacts(component(async () => many), caller, () => {});
  assert.equal(shown?.length, MAX_FACTS);
  assert.equal(shown?.at(-1)?.label, `项${MAX_FACTS - 1}`);
  const cut = await readFacts(component(async () => [{ label: '长'.repeat(MAX_LABEL + 10), value: '文'.repeat(MAX_TEXT + 10) }]), caller, () => {});
  assert.equal([...cut![0]!.label].length, MAX_LABEL + 1);
  assert.ok(cut![0]!.label.endsWith('…'));
  assert.equal([...(cut![0]!.value as string)].length, MAX_TEXT + 1);
  const odd = await readFacts(component(async () => [
    { label: '无穷', value: Number.POSITIVE_INFINITY },
    { label: '对象', value: { nested: 1 } as unknown as number },
    { label: '真假', value: true as unknown as number },
    { label: '  ', value: 3 },
    { label: 7 as unknown as string, value: 3 },
    null as unknown as HostedComponentFact,
    'text' as unknown as HostedComponentFact,
    { label: ' 有空格 ', value: 0 },
  ]), caller, () => {});
  assert.deepEqual(odd, [{ label: '无穷', value: null }, { label: '对象', value: null }, { label: '真假', value: null }, { label: '有空格', value: 0 }], 'zero is a value; what is not a value is unknown');
});
