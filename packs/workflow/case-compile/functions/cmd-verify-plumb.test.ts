import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { EXPECTED_REF, fixture } from '../testing/blocks.ts';
import { assertEnglish } from '../testing/english.ts';
import { caseGroup, frozenRun, writeDownload } from '../testing/frozen-run.ts';
import type { FlatCatalog } from '../testing/locked-tree.ts';
import { runCmdVerifyPlumb } from './cmd-verify-plumb.ts';
import { parsePlumbGateError } from './plumb-cli.ts';

// What the command gate says goes to people, in the reason of a stop, and to the next writer of the plan. The writer has the file it wrote, in which the program's own steps do not stand.
const before = process.cwd(), dir = await realpath(await mkdtemp(join(tmpdir(), 'cmd-verify-')));
process.chdir(dir);
after(async () => { process.chdir(before); await rm(dir, { recursive: true, force: true }); });

type Step = { object: string; method: string; args: string[]; keywords: Record<string, never>; description?: string; file?: { path: string; content: string } };
const device = (line: string): Step => ({ object: 'ORBIT_0', method: 'command', args: [line], keywords: {} });
// A file is sent in parts, and a step in front of them widens the terminal of the host: these steps stand before the ones of the writer.
const file: Step = { object: 'client', method: 'shell', args: [], keywords: {}, file: { path: '/tmp/a.py', content: 'x = 1\n'.repeat(700) } };
const plan = (steps: Step[], more: Record<string, unknown> = {}) => ({ schema: 'plan-ir@1', item: 'synthetic-case', handling: 'handled', text: '合成计划', steps, expects: [{ after: steps.length, locator: { reference: EXPECTED_REF } }], ...more });

async function world(name: string, options: { knowledgeOnly?: boolean; policy?: Record<string, unknown> } = {}) {
  const f = fixture(), cg = caseGroup({ contract: f.contractDoc, profile: f.profileDoc, manifest: f.inventory }, { leases: { now: '2026-10-23T02:00:00.000Z', entries: [] } });
  const item = { id: 'synthetic-case', label: '合成', location: EXPECTED_REF, fields: { ...f.fields, title: '合成标题' } };
  const run = frozenRun({ groups: [cg.group], sources: cg.sources, items: [item], root: f.catalog.root, command_policy: { ...f.catalog.policy, ...options.policy } });
  await mkdir(join(name, 'run', 'items'), { recursive: true }); await mkdir(join(name, 'plan'), { recursive: true });
  await writeDownload(join(name, 'run'), run, f.catalog as unknown as FlatCatalog, cg.objects);
  await writeFile(join(name, 'run', 'items', '0.json'), JSON.stringify(item));
  // Without the frozen run the tree check does not run, and only the judge speaks.
  const from = options.knowledgeOnly ? ['--knowledge', join(name, 'run'), '--item', join(name, 'run', 'items', '0.json')] : ['--run', join(name, 'run')];
  return async (value: unknown, argv: string[], stdinText = '') => {
    await writeFile(join(name, 'plan', '0.json'), JSON.stringify(value));
    const ran = await runCmdVerifyPlumb(['--plans', join(name, 'plan'), ...from, ...argv], { stdinText, env: {} });
    return { ran, said: parsePlumbGateError(ran.stderr) };
  };
}

test('a command the tree refuses is told to people by its place in the plan as it is sent and to the writer in English by its place in the file it wrote', async () => {
  const check = await world('tree', { policy: { confirmations: [{ command_prefix: '/commands/demo/set', prompt: 'Type YES', answer: 'YES' }] } });
  const { ran, said } = await check(plan([file, device('demo set 5'), device('demo show')]), ['--tree-only']);
  assert.notEqual(ran.code, 0); assert.equal(said!.code, 'invalid_parameters');
  assert.match(said!.message, /^参数无效：命令验证未通过（阻断 1 处）：0\.json:\/steps\/\d+ 命令树检查未通过（demo set 5；/);
  assert.doesNotMatch(said!.message, /0\.json:\/steps\/1 /, 'the steps of the file stand in front of it in the plan as it is sent');
  assertEnglish(said!.english);
  assert.ok(said!.english!.includes('0.json /steps/1, "demo set 5": this command needs a confirmation'), said!.english);
  assert.match(said!.english!, /\. Correct these commands as the check says; check-plan\.ts names the same under commands_catalog\.$/, 'the tree reads this command: what it lacks is the confirmation');
  assert.equal((await check(plan([file, device('demo show')]), ['--tree-only'])).ran.code, 0, 'a plan whose commands the tree reads passes');
});

test('a plan the gate cannot read is told to the writer in English, with the places of its file', async () => {
  const check = await world('shape');
  for (const [value, place] of [[plan([device('demo nothing 9'), device('demo show')]), '/steps/0: '], [plan([device('demo show')], { address_bindings: { target: { role: 'custom', family: 'ipv4' } } }), '/address_bindings/target/literal: '], [{ item: 'synthetic-case', handling: 'handled', slots: {} }, 'slots.plan[0]'], [[], 'JSON object']] as const) {
    const { ran, said } = await check(value, ['--tree-only']);
    assert.notEqual(ran.code, 0); assertEnglish(said!.english); assert.ok(said!.english!.includes(place), said!.english);
    assert.match(said!.message, /^参数无效：自动化用例文件 /); assert.doesNotMatch(said!.message, /SOURCE_ABSENT|complete command/, 'people are not given the English words of the lowering');
    if (place.startsWith('/')) assert.ok(said!.message.includes(`有 1 处问题（${place.slice(0, -2)}）`), said!.message);
  }
  // A call of the tool that is wrong says nothing of the plan, so there is nothing in it for the writer.
  assert.equal((await check(plan([device('demo show')]), ['--tree-only', '--judge', 'jev'])).said!.english, undefined);
});

test('a command that Plumb alone judged is told to the writer as the judgment of a model, with why the tree did not settle it', async () => {
  const asked: string[] = [];
  const server = createServer((request, response) => {
    let body = ''; request.on('data', (part) => { body += part; });
    request.on('end', () => {
      asked.push(body);
      const questions = Object.keys((JSON.parse(body) as { questions: Record<string, unknown> }).questions);
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ status: 'unconfirmed', decided_by: 'model', model_version: 'plumb-synthetic', request_id: 'r1', answers: Object.fromEntries(questions.map((id) => [id, { type: 'noul', noul: 0.03, match: 0.03, confidence: 0.97, probabilities: { yes: 0.03, no: 0.97 }, gate: { action: 'reject', calibrated: true } }])) }));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try {
    const check = await world('judge', { knowledgeOnly: true });
    const lowered = { item: 'synthetic-case', handling: 'handled', slots: { plan: [{ text: '合成计划', quotes: [], data: { bucket: 'bed-a', steps: [device('demo show')], expects: [], blocks: [], replacements: [] } }] } };
    const { ran, said } = await check(lowered, ['--base-url', `http://127.0.0.1:${(server.address() as AddressInfo).port}`, '--allow-insecure-http', '--key-stdin'], 'synthetic-plumb-key\n');
    assert.notEqual(ran.code, 0, ran.stdout); assert.ok(asked.length > 0, ran.stderr);
    assertEnglish(said!.english);
    for (const fact of ['0.json /steps/0, "demo show": ', 'Plumb judged', 'not confirmed', 'run.json']) assert.ok(said!.english!.includes(fact), `${fact} in ${said!.english}`);
    assert.match(said!.message, /demo show -> reject，命令树检查没有得出结论/);
  } finally { server.close(); }
});
