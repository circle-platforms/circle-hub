import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { EXPECTED_REF, fixture } from '../testing/blocks.ts';
import { assertEnglish } from '../testing/english.ts';
import { caseGroup, frozenRun, writeDownload } from '../testing/frozen-run.ts';
import type { FlatCatalog } from '../testing/locked-tree.ts';
import { checkCommandTree, type CommandTreeSteps } from './command-tree-steps.ts';
import { CallFailure, englishCallError, formatCallError } from './text.ts';

// What the command gate says goes to people, in the reason of a stop, and to the next writer of the plan. The writer has the file it wrote, in which the program's own steps do not stand.
const before = process.cwd(), dir = await realpath(await mkdtemp(join(tmpdir(), 'cmd-verify-')));
process.chdir(dir);
after(async () => { process.chdir(before); await rm(dir, { recursive: true, force: true }); });

type Step = { object: string; method: string; args: string[]; keywords: Record<string, never>; description?: string; file?: { path: string; content: string } };
const device = (line: string): Step => ({ object: 'ORBIT_0', method: 'command', args: [line], keywords: {} });
// A file is sent in parts, and a step in front of them widens the terminal of the host: these steps stand before the ones of the writer.
const file: Step = { object: 'client', method: 'shell', args: [], keywords: {}, file: { path: '/tmp/a.py', content: 'x = 1\n'.repeat(700) } };
const plan = (steps: Step[], more: Record<string, unknown> = {}) => ({ schema: 'plan-ir@1', item: 'synthetic-case', handling: 'handled', text: '合成计划', steps, expects: [{ after: steps.length, locator: { reference: EXPECTED_REF } }], ...more });

async function world(name: string, options: { policy?: Record<string, unknown> } = {}) {
  const f = fixture(), cg = caseGroup({ contract: f.contractDoc, profile: f.profileDoc, manifest: f.inventory }, { leases: { now: '2026-10-23T02:00:00.000Z', entries: [] } });
  const item = { id: 'synthetic-case', label: '合成', location: EXPECTED_REF, fields: { ...f.fields, title: '合成标题' } };
  const run = frozenRun({ groups: [cg.group], sources: cg.sources, items: [item], root: f.catalog.root, command_policy: { ...f.catalog.policy, ...options.policy } });
  await mkdir(join(name, 'run', 'items'), { recursive: true }); await mkdir(join(name, 'plan'), { recursive: true });
  await writeDownload(join(name, 'run'), run, f.catalog as unknown as FlatCatalog, cg.objects);
  await writeFile(join(name, 'run', 'items', '0.json'), JSON.stringify(item));
  return async (value: unknown): Promise<{ found?: CommandTreeSteps; message: string; english: string }> => {
    await writeFile(join(name, 'plan', '0.json'), JSON.stringify(value));
    try { return { found: await checkCommandTree({ plans: join(name, 'plan'), run: join(name, 'run') }), message: '', english: '' }; }
    catch (error) { assert.ok(error instanceof CallFailure && error.for_model, String(error)); return { message: formatCallError(error), english: englishCallError(error) }; }
  };
}

test('a command the tree refuses is told to people by its place in the plan as it is sent and to the writer in English by its place in the file it wrote', async () => {
  const check = await world('tree', { policy: { confirmations: [{ command_prefix: '/commands/demo/set', prompt: 'Type YES', answer: 'YES' }] } });
  const { found, message, english } = await check(plan([file, device('demo set 5'), device('demo show')]));
  assert.equal(found, undefined);
  assert.match(message, /^参数无效：命令验证未通过（阻断 1 处）：0\.json:\/steps\/\d+ 命令树检查未通过（demo set 5；/);
  assert.doesNotMatch(message, /0\.json:\/steps\/1 /, 'the steps of the file stand in front of it in the plan as it is sent');
  assertEnglish(english);
  assert.ok(english.includes('0.json /steps/1, "demo set 5": this command needs a confirmation'), english);
  assert.match(english, /\. Correct these commands as the check says; check-plan\.ts names the same under commands_catalog\.$/, 'the tree reads this command: what it lacks is the confirmation');
  assert.deepEqual((await check(plan([file, device('demo show')]))).found, { plans: 1, steps: 1, undecided: 0 }, 'a plan whose commands the tree reads passes, and what goes to a host is no command of a device');
  assert.deepEqual((await check({ item: 'synthetic-case', handling: 'skipped', reason: '合成' })).found, { plans: 0, steps: 0, undecided: 0 });
});

test('what the tree cannot settle refuses nothing and is counted', async () => {
  const check = await world('open');
  await rm(join('open', 'run', 'knowledge'), { recursive: true });
  const lowered = { item: 'synthetic-case', handling: 'handled', slots: { plan: [{ text: '合成计划', quotes: [], data: { bucket: 'bed-a', steps: [device('demo show')], expects: [], blocks: [], replacements: [] } }] } };
  assert.deepEqual((await check(lowered)).found, { plans: 1, steps: 1, undecided: 1 });
});

test('a plan the check cannot read is told to the writer in English, with the places of its file', async () => {
  const check = await world('shape');
  for (const [value, place] of [[plan([device('demo nothing 9'), device('demo show')]), '/steps/0: '], [plan([device('demo show')], { address_bindings: { target: { role: 'custom', family: 'ipv4' } } }), '/address_bindings/target/literal: '], [{ item: 'synthetic-case', handling: 'handled', slots: {} }, 'slots.plan[0]'], [[], 'JSON object']] as const) {
    const { message, english } = await check(value);
    assertEnglish(english); assert.ok(english.includes(place), english);
    assert.match(message, /^参数无效：自动化用例文件 /); assert.doesNotMatch(message, /SOURCE_ABSENT|complete command/, 'people are not given the English words of the lowering');
    if (place.startsWith('/')) assert.ok(message.includes(`有 1 处问题（${place.slice(0, -2)}）`), message);
  }
});
