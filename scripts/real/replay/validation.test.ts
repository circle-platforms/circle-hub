import '../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { appFingerprint, capture, compile, inspectBundle, releaseIdentity } from './bundle.ts';
import { assistant, call, denialNotice, fixture, jobNotice, parallelFixture, result, user, workflowFixture, workflowStarted, type FixtureSession } from './fixture.ts';
import { runReplay } from './run.ts';
import { main } from '../replay-circle.ts';
import { canonical, GRAPH_VERSION, keyOf, ReplayError, sha, type Message } from './types.ts';
test('swapping child results cannot preserve a complete runnable graph', () => {
  const f = parallelFixture(undefined);
  try {
    const db = new DatabaseSync(join(f.home, 'circle.sqlite'));
    for (const [id, callId] of [['s0-2', 't2'], ['s0-3', 't1']]) {
      const r = db.prepare('select message from checkpoints where id=?').get(id)!;
      const m = JSON.parse(String(r.message));
      m.tool_call_id = callId;
      db.prepare('update checkpoints set message=? where id=?').run(JSON.stringify(m), id);
    }
    db.close();
    capture({ home: f.home, session: 's0', app: f.app, out: f.bundle });
    assert.ok(inspectBundle(f.bundle).gaps.some(g => g.blocking));
  }
  finally {
    f.close();
  }
});
test('duplicate task descriptions remain ambiguous instead of being matched by time', () => {
  const child = [user('u1', 'same'), assistant('a1', 'child done')];
  const f = fixture(undefined, [{ id: 'root', messages: [user('u', 'synthetic'), assistant('a', '', [call('t1', 'task', { description: 'same', subagent_type: 'general-purpose' }), call('t2', 'task', { description: 'same', subagent_type: 'general-purpose' })]), result('r1', 'task', 't1', 'child done'), result('r2', 'task', 't2', 'child done'), assistant('done', 'done')] }, { id: 'child', parent: 'root', messages: child }]);
  try {
    capture({ home: f.home, session: 'root', app: f.app, out: f.bundle });
    assert.ok(inspectBundle(f.bundle).gaps.some(g => g.fact.includes('唯一绑定') && g.blocking));
  }
  finally {
    f.close();
  }
});
test('early background completion fails structural verification even with recomputed file hashes', () => {
  const notice = { id: 'n', role: 'user' as const, internal: 'job_notice', display: '◆ j1 done · synthetic · 1s', content: '<system-reminder data-source="circle-jobs">\nj1 · shell · done\n</system-reminder>' };
  const f = fixture(undefined, [{ id: 'root', messages: [user('u', 'synthetic'), assistant('a', '', [call('j', 'execute', { command: 'synthetic', background: true })]), result('r', 'execute', 'j', 'In background: j1 · shell · running'), notice, assistant('done', 'done')] }]);
  try {
    capture({ home: f.home, session: 'root', app: f.app, out: f.bundle });
    const file = join(f.bundle, 'events.jsonl');
    const events = readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l));
    events.find(e => e.checkpoint === 'root-3').dependsOn = [];
    const raw = events.map(e => JSON.stringify(e)).join('\n') + '\n';
    writeFileSync(file, raw);
    const source = JSON.parse(readFileSync(join(f.bundle, 'source.json'), 'utf8'));
    source.indexHashes['events.jsonl'] = sha(raw);
    writeFileSync(join(f.bundle, 'source.json'), JSON.stringify(source));
    assert.throws(() => inspectBundle(f.bundle));
  }
  finally {
    f.close();
  }
});
test('captured text bytes retain whitespace and Unicode and raw messages never reach CLI stdout', async () => {
  const f = fixture(undefined, [{ id: 'root', messages: [user('u', 'synthetic-private-content'), assistant('done', '合成结束')] }]);
  try {
    const db = new DatabaseSync(join(f.home, 'circle.sqlite'));
    const raw = ' { "id": "u", "role": "user", "content": "synthetic-private-content", "display": "合成" }\n';
    db.prepare('update checkpoints set message=? where id=?').run(raw, 'root-0');
    db.close();
    const lines: string[] = [];
    assert.equal(await main(['capture', '--home', f.home, '--session', 'root', '--circle-app', f.app, '--out', f.bundle], line => lines.push(line)), 0);
    const b = inspectBundle(f.bundle);
    assert.equal(readFileSync(join(f.bundle, 'blobs', b.sessions[0].records[0].ref), 'utf8'), raw);
    assert.doesNotMatch(lines.join(''), /synthetic-private-content|合成结束|合成/);
    assert.equal(await main(['inspect', '--bundle', f.bundle, '--source-sha', '0'.repeat(64)], line => lines.push(line)), 1);
    assert.equal(await main(['run'], () => { }), 1);
  }
  finally {
    f.close();
  }
});

test('unsupported Circle versions are unavailable before any harness module executes', async () => {
  const f=fixture(undefined,[{id:'root',messages:[user('u','synthetic'),assistant('done','done')]}]);
  try{
    writeFileSync(join(f.app,'package.json'),JSON.stringify({version:'9.0.0'}));capture({home:f.home,session:'root',app:f.app,out:f.bundle});
    const lines:string[]=[];assert.equal(await main(['run','--bundle',f.bundle,'--circle-app',f.app,'--out',join(f.dir,'out')],line=>lines.push(line)),2);
    const r=JSON.parse(readFileSync(join(f.dir,'out','report.json'),'utf8'));assert.equal(r.status,'unavailable');assert.equal(r.actual.messages,0);
  }finally{f.close();}
});

// Denials. The Harness saves a notice for each denied call, behind its result (the commands of a batch run one after the other,
// so a batch of two denials is result, notice, result, notice: the shape of 26 batches of the 1.22.0 compile capture), so calls
// denied alike leave twin notices that no call identity tells apart. They are interchangeable, so the notices are matched to the results as a
// multiset of (tool, reason). This replaces the test that kept every repeated denial as missing evidence: that was
// right while no record held twins; the 1.22.0 compile capture holds nine pairs of them, and the replay reproduces all 472
// of its denials only when twins bind. What stays a gap is a count that does not match, or notices that differ.
const twin = { kind: 'denied', tool: 'execute', name: 'synthetic', reason: 'same reason' };
const refused = (id: string, call: string, reason = 'same reason') => result(id, 'execute', call, `Hook denied this call: ${reason}`, 'error');
function denials(results: Message[], notices: Message[], layout: 'behind' | 'after' = 'behind') {
  const calls = results.map(r => call(r.tool_call_id!, 'execute', { command: r.tool_call_id! }));
  const saved = layout === 'after' ? [...results, ...notices] : results.flatMap((r, i) => notices[i] ? [r, notices[i]] : [r]).concat(notices.slice(results.length));
  return fixture(undefined, [{ id: 'root', messages: [user('u', 'synthetic'), assistant('a', '', calls), ...saved, assistant('done', 'done')] }]);
}
function inspectDenials(results: Message[], notices: Message[], layout: 'behind' | 'after' = 'behind') {
  const f = denials(results, notices, layout);
  try {
    capture({ home: f.home, session: 'root', app: f.app, out: f.bundle });
    return inspectBundle(f.bundle);
  }
  finally {
    f.close();
  }
}
test('denials alike bind as a multiset: twin notices are interchangeable, whether each follows its result or all follow the batch', () => {
  for (const layout of ['behind', 'after'] as const) {
    const b = inspectDenials([refused('r1', 'x'), refused('r2', 'y')], [denialNotice('1.25.0', 'n1', twin), denialNotice('1.25.0', 'n2', twin)], layout);
    assert.deepEqual(b.gaps.filter(g => g.blocking), [], layout);
    assert.equal(b.counts.denials, 2, layout);
    assert.deepEqual([...b.pairs.values()].map(p => p.denied), [twin, twin], layout);
  }
  const mixed = inspectDenials([refused('r1', 'x'), refused('r2', 'y', 'another reason')], [denialNotice('1.25.0', 'n1', twin), denialNotice('1.25.0', 'n2', { ...twin, reason: 'another reason' })]);
  assert.deepEqual(mixed.gaps.filter(g => g.blocking), []);
  assert.deepEqual([...mixed.pairs.values()].map(p => p.denied?.reason), ['same reason', 'another reason']);
});
test('a denial count that does not match, or twins that differ, stay missing evidence', async () => {
  const cases: [string, Message[], Message[]][] = [
    ['one result, no notice', [refused('r1', 'x')], []],
    ['a denial without its matching notice', [refused('r1', 'x'), refused('r2', 'y', 'another reason')], [denialNotice('1.25.0', 'n1', twin)]],
    ['two results, one notice', [refused('r1', 'x'), refused('r2', 'y')], [denialNotice('1.25.0', 'n1', twin)]],
    ['one result, two notices', [refused('r1', 'x')], [denialNotice('1.25.0', 'n1', twin), denialNotice('1.25.0', 'n2', twin)]],
    ['twin results, notices of two hooks', [refused('r1', 'x'), refused('r2', 'y')], [denialNotice('1.25.0', 'n1', twin), denialNotice('1.25.0', 'n2', { ...twin, name: 'another hook' })]],
    ['a notice whose reason no result carries', [refused('r1', 'x')], [denialNotice('1.25.0', 'n1', { ...twin, reason: 'another reason' })]],
  ];
  for (const [name, results, notices] of cases) {
    const f = denials(results, notices);
    try {
      capture({ home: f.home, session: 'root', app: f.app, out: f.bundle });
      const b = inspectBundle(f.bundle);
      assert.ok(b.gaps.some(g => g.blocking && g.kind === 'hook_notice_unbound'), name);
      assert.equal(await main(['inspect', '--bundle', f.bundle], () => { }), 2, name);
    }
    finally {
      f.close();
    }
  }
});

// Workflow agents. Circle 1.22.0 and later start every workflow agent through the runtime, which writes no task call: the
// child session has a parent and nothing else that names its call. The window of the job it belongs to does.
const times = [1000, 1010, 1020, 1030, 5000, 5010];
function flow(children: { id: string; created: number[]; messages?: Message[] }[], extra: Partial<FixtureSession> = {}) {
  return fixture(undefined, [
    { id: 'root', created: times, messages: [user('u', 'synthetic request'), assistant('a', '', [call('w', 'workflow', { name: 'synthetic-flow', args: '{}' })]), result('rw', 'workflow', 'w', workflowStarted()), assistant('started', 'started'), jobNotice('jn'), assistant('done', 'done')], ...extra },
    ...children.map((c, i): FixtureSession => ({ id: c.id, parent: 'root', created: c.created, messages: c.messages ?? [user(`u${i}`, `prompt ${c.id}`), assistant(`a${i}`, 'finished')] })),
  ]);
}
function bound(f: ReturnType<typeof fixture>, root = 'root') {
  capture({ home: f.home, session: root, app: f.app, out: f.bundle });
  return inspectBundle(f.bundle);
}
test('workflow agents are bound to the job whose window holds their creation, and the job notice waits for them', () => {
  const f = workflowFixture(undefined);
  try {
    const b = bound(f);
    assert.deepEqual(b.gaps.filter(g => g.blocking), []);
    assert.deepEqual(b.bound, { task: 0, workflow: 5, registered: 0 });
    assert.equal(b.counts.background, 1);
    const pair = b.pairs.get(keyOf('root', 'w'))!;
    assert.equal(pair.job, 'j1');
    assert.deepEqual(pair.children, ['agent-1', 'agent-2', 'agent-3', 'agent-4', 'agent-5']);
    const deps = (id: string) => b.events.find(e => e.id === id)!.dependsOn;
    for (const child of pair.children!) {
      assert.ok(deps(b.paths.get(child)![0].id).includes('root-1'), 'a child starts after the call that started the workflow');
      assert.ok(deps('root-4').includes(b.paths.get(child)!.at(-1)!.id), 'the notice waits for the last event of each child');
    }
    assert.deepEqual(b.gaps.filter(g => g.kind === 'offloaded_projection').map(g => g.blocking), [false]);
  }
  finally {
    f.close();
  }
});
test('a child that no window holds, or that ends after the notice, stays a named gap and does not take the others down', () => {
  const f = flow([{ id: 'inside', created: [2000, 2010] }, { id: 'early', created: [900, 910] }, { id: 'late', created: [6000, 6010] }, { id: 'outlives', created: [2000, 5500] }]);
  try {
    const b = bound(f);
    assert.deepEqual(b.pairs.get(keyOf('root', 'w'))!.children, ['inside']);
    const open = b.gaps.filter(g => g.blocking).map(g => [g.session, g.kind]).sort();
    assert.deepEqual(open, [['early', 'child_unbound'], ['late', 'child_unbound'], ['outlives', 'child_outlives_job']]);
  }
  finally {
    f.close();
  }
});
test('a child inside two job windows is ambiguous, never matched by order or by luck', () => {
  const two = (job: string, id: string, call_id: string) => result(id, 'workflow', call_id, workflowStarted(job, `w${job}`));
  const f = fixture(undefined, [
    { id: 'root', created: [1000, 1010, 1020, 1021, 1030, 5000, 5001, 5010], messages: [user('u', 'synthetic request'), assistant('a', '', [call('w1', 'workflow', { name: 'one', args: '{}' }), call('w2', 'workflow', { name: 'two', args: '{}' })]), two('j1', 'rw1', 'w1'), two('j2', 'rw2', 'w2'), assistant('started', 'started'), jobNotice('n1', 'j1'), jobNotice('n2', 'j2'), assistant('done', 'done')] },
    { id: 'both', parent: 'root', created: [2000, 2010], messages: [user('ub', 'prompt both'), assistant('ab', 'finished')] },
    { id: 'second', parent: 'root', created: [5001], messages: [user('us', 'prompt second')] },
  ]);
  try {
    const b = bound(f);
    assert.deepEqual(b.gaps.filter(g => g.blocking).map(g => [g.session, g.kind]), [['both', 'child_ambiguous']]);
    assert.deepEqual(b.pairs.get(keyOf('root', 'w2'))!.children, ['second']);
  }
  finally {
    f.close();
  }
});
test('a task call keeps the child whose first message holds its description; the other child of the window is the workflow\'s', () => {
  const f = fixture(undefined, [
    { id: 'root', created: [1000, 1010, 1020, 1021, 1030, 5000, 5010], messages: [user('u', 'synthetic request'), assistant('a', '', [call('t', 'task', { description: 'child one', subagent_type: 'general-purpose' }), call('w', 'workflow', { name: 'synthetic-flow', args: '{}' })]), result('rt', 'task', 't', 'child one done'), result('rw', 'workflow', 'w', workflowStarted()), assistant('started', 'started'), jobNotice('jn'), assistant('done', 'done')] },
    { id: 'by-task', parent: 'root', created: [2000, 2010], messages: [user('u1', 'child one'), assistant('a1', 'child one done')] },
    { id: 'by-window', parent: 'root', created: [2000, 2010], messages: [user('u2', 'prompt two'), assistant('a2', 'finished')] },
  ]);
  try {
    const b = bound(f);
    assert.deepEqual(b.gaps.filter(g => g.blocking), []);
    assert.deepEqual(b.bound, { task: 1, workflow: 1, registered: 0 });
    assert.equal(b.pairs.get(keyOf('root', 't'))!.child, 'by-task');
    assert.deepEqual(b.pairs.get(keyOf('root', 'w'))!.children, ['by-window']);
  }
  finally {
    f.close();
  }
});
test('the registration of a workflow run folder binds a child by identity, and contradicts nothing it is given', () => {
  const f = flow([{ id: 'inside', created: [2000, 2010] }, { id: 'early', created: [900, 910] }]);
  try {
    const b = bound(f);
    const run = (agents: string[], job = 'j1', session = 'root') => [{ run: 'w00000001', session, job, agents: agents.map((a, index) => ({ index, session: a })) }];
    const registered = compile(b.sessions, b.messages, 'root', run(['inside', 'early']));
    assert.deepEqual(registered.gaps.filter(g => g.blocking), []);
    assert.deepEqual(registered.bound, { task: 0, workflow: 2, registered: 2 });
    assert.deepEqual(registered.pairs.get(keyOf('root', 'w'))!.children, ['inside', 'early']);
    for (const [name, runs] of [['an unknown job', run(['early'], 'j9')], ['another session as the starter', run(['early'], 'j1', 'inside')]] as const) {
      const wrong = compile(b.sessions, b.messages, 'root', runs);
      assert.deepEqual(wrong.gaps.filter(g => g.blocking).map(g => [g.session, g.kind]).sort(), [['early', 'child_registry_conflict']], name);
    }
    assert.throws(() => compile(b.sessions, b.messages, 'root', [...run(['early']), ...run(['early'])]), ReplayError);
  }
  finally {
    f.close();
  }
});
test('the line that starts a workflow job is one line of its result: more than one, or none, is not a start to guess from', () => {
  const started = (content: string, status: 'success' | 'error' = 'success') => fixture(undefined, [{ id: 'root', messages: [user('u', 'synthetic'), assistant('a', '', [call('w', 'workflow', { name: 'synthetic-flow', args: '{}' })]), result('rw', 'workflow', 'w', content, status), assistant('done', 'done')] }]);
  const read = (content: string, status: 'success' | 'error' = 'success') => {
    const f = started(content, status);
    try {
      return bound(f);
    }
    finally {
      f.close();
    }
  };
  const two = read(`${workflowStarted('j1')}\n${workflowStarted('j2').split('\n').at(-1)}`);
  assert.ok(two.gaps.some(g => g.blocking && g.kind === 'background_start'));
  const none = read('Workflow synthetic-flow started as run w00000001.');
  assert.deepEqual([none.counts.background, none.gaps.filter(g => g.blocking).length], [0, 0]);
  const failed = read(workflowStarted(), 'error');
  assert.deepEqual([failed.counts.background, failed.gaps.filter(g => g.blocking).length], [0, 0]);
});
test('tool output offloaded by the context is a labelled gap that does not block; a summary of the context does', () => {
  const state = (extra: Record<string, unknown>) => ({ prunedIds: [], stripThinkingIds: [], offloaded: {}, ...extra });
  for (const [name, change, blocks] of [['offloaded', { offloaded: { r1: '/large_tool_results/0123456789abcdef01234567.txt' } }, false], ['summary', { summary: { historyPath: '/conversation_history/0123456789abcdef01234567.jsonl' } }, true]] as const) {
    const f = fixture(undefined, [{ id: 'root', messages: [user('u', 'synthetic'), assistant('a', '', [call('t1', 'read_file', { file_path: 'a.txt' })]), result('r1', 'read_file', 't1', 'synthetic data'), assistant('done', 'done')], contexts: [{ at: 2, state: state(change) }] }]);
    try {
      const b = bound(f);
      const found = b.gaps.filter(g => g.kind === (blocks ? 'summary_projection' : 'offloaded_projection'));
      assert.deepEqual(found.map(g => g.blocking), [blocks], name);
    }
    finally {
      f.close();
    }
  }
});

// The rules that derive the indexes have a version. An index made under earlier rules is not read as if it were the current
// one, and it is not called corrupt either: it is re-indexed into a new bundle, and the old one stays as it is.
function earlier(f: ReturnType<typeof fixture>, change: boolean) {
  const sourceFile = join(f.bundle, 'source.json');
  const source = JSON.parse(readFileSync(sourceFile, 'utf8'));
  delete source.graph;
  if (change) {
    const file = join(f.bundle, 'events.jsonl');
    const events = readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l));
    const first = events.find(e => e.id === 'agent-1-0');
    first.dependsOn = first.dependsOn.filter((d: string) => d !== 'root-1');
    const raw = events.map(e => JSON.stringify(e)).join('\n') + '\n';
    writeFileSync(file, raw);
    source.indexHashes['events.jsonl'] = sha(raw);
  }
  writeFileSync(sourceFile, JSON.stringify(source));
  return sourceFile;
}
test('an index of earlier binding rules is re-indexed into a new bundle with the same rows, and the old bundle is left alone', async () => {
  const f = workflowFixture(undefined);
  try {
    capture({ home: f.home, session: 'root', app: f.app, out: f.bundle });
    const current = inspectBundle(f.bundle);
    assert.equal(current.source.graph, GRAPH_VERSION);
    const sourceFile = earlier(f, true);
    assert.throws(() => inspectBundle(f.bundle), (e: unknown) => e instanceof ReplayError && e.exit === 2);
    const lines: string[] = [];
    assert.equal(await main(['inspect', '--bundle', f.bundle], line => lines.push(line)), 2);
    assert.equal(typeof JSON.parse(lines[0]).next, 'string');
    const before = sha(readFileSync(sourceFile));
    assert.equal(await main(['reindex', '--bundle', f.bundle, '--out', join(f.dir, 'again'), '--source-sha', before], () => { }), 0);
    const again = inspectBundle(join(f.dir, 'again'));
    assert.equal(again.source.graph, GRAPH_VERSION);
    assert.deepEqual(again.source.reindexed, { from: before, graph: 1 });
    assert.equal(again.source.rowsSha256, current.source.rowsSha256);
    assert.deepEqual(again.counts, current.counts);
    assert.deepEqual(again.gaps, current.gaps);
    assert.equal(canonical(again.events), canonical(current.events));
    assert.equal(sha(readFileSync(sourceFile)), before);
    assert.throws(() => inspectBundle(f.bundle));
  }
  finally {
    f.close();
  }
});
test('an index of earlier rules that the current rules derive unchanged is read as it is', () => {
  const f = workflowFixture(undefined);
  try {
    capture({ home: f.home, session: 'root', app: f.app, out: f.bundle });
    earlier(f, false);
    assert.equal(inspectBundle(f.bundle).counts.sessions, 6);
  }
  finally {
    f.close();
  }
});
test('the gaps of an index are compared by their registered fields: another text beside them does not make it old', () => {
  const f = workflowFixture(undefined);
  try {
    capture({ home: f.home, session: 'root', app: f.app, out: f.bundle });
    const file = join(f.bundle, 'gaps.json');
    const gaps = JSON.parse(readFileSync(file, 'utf8')).map((g: { fact: string; next: string; blocking?: boolean }) => g.blocking === undefined ? g : { ...g, fact: 'another text', next: 'another text' });
    const raw = JSON.stringify(gaps);
    writeFileSync(file, raw);
    const source = JSON.parse(readFileSync(join(f.bundle, 'source.json'), 'utf8'));
    source.indexHashes['gaps.json'] = sha(raw);
    writeFileSync(join(f.bundle, 'source.json'), JSON.stringify(source));
    const b = inspectBundle(f.bundle);
    assert.ok(b.gaps.some(g => g.kind === 'offloaded_projection' && g.fact !== 'another text'), 'the gaps a bundle shows are the ones its rows derive now');
    assert.equal(gaps.find((g: { kind?: string }) => g.kind === 'offloaded_projection').fact, 'another text');
  }
  finally {
    f.close();
  }
});
test('an index of the current rules that the rows do not derive is corrupt, not old', () => {
  const f = workflowFixture(undefined);
  try {
    capture({ home: f.home, session: 'root', app: f.app, out: f.bundle });
    const file = join(f.bundle, 'events.jsonl');
    const events = readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l));
    events.find(e => e.id === 'root-4').dependsOn = ['root-3'];
    const raw = events.map(e => JSON.stringify(e)).join('\n') + '\n';
    writeFileSync(file, raw);
    const source = JSON.parse(readFileSync(join(f.bundle, 'source.json'), 'utf8'));
    source.indexHashes['events.jsonl'] = sha(raw);
    writeFileSync(join(f.bundle, 'source.json'), JSON.stringify(source));
    assert.throws(() => inspectBundle(f.bundle), (e: unknown) => e instanceof ReplayError && e.exit === 1);
  }
  finally {
    f.close();
  }
});

// What a release says about an app. An installed app has a release.json beside it that lists the hash of each file.
function release(version: string) {
  const dir = mkdtempSync(join(tmpdir(), 'circle-replay-release-'));
  const app = join(dir, 'app');
  mkdirSync(join(app, 'dist'), { recursive: true });
  writeFileSync(join(app, 'package.json'), JSON.stringify({ version }));
  writeFileSync(join(app, 'dist', 'harness.js'), 'export class Harness {}');
  const list = (extra: Record<string, unknown> = {}) => {
    const files = Object.fromEntries(Object.entries(appFingerprint(app).files).map(([name, sha256]) => [`app/${name}`, { sha256 }]));
    writeFileSync(join(dir, 'release.json'), JSON.stringify({ schema: 'circle-release/v1', version, commit: 'c'.repeat(40), files, ...extra }));
  };
  return { dir, app, list, close: () => rmSync(dir, { recursive: true, force: true }) };
}
test('an app is a release when its release.json lists every file it holds, with the hash it has', () => {
  const r = release('1.26.0');
  try {
    assert.equal(releaseIdentity(r.app, appFingerprint(r.app)), undefined);
    r.list();
    assert.deepEqual(releaseIdentity(r.app, appFingerprint(r.app)), { commit: 'c'.repeat(40), files: 2 });
    writeFileSync(join(r.app, 'dist', 'extra.js'), 'export {}');
    assert.throws(() => releaseIdentity(r.app, appFingerprint(r.app)), (e: unknown) => e instanceof ReplayError && e.exit === 2);
    rmSync(join(r.app, 'dist', 'extra.js'));
    writeFileSync(join(r.app, 'dist', 'harness.js'), 'export class Harness { changed() {} }');
    assert.throws(() => releaseIdentity(r.app, appFingerprint(r.app)), (e: unknown) => e instanceof ReplayError && e.exit === 2);
    r.list({ version: '1.25.0' });
    assert.throws(() => releaseIdentity(r.app, appFingerprint(r.app)), (e: unknown) => e instanceof ReplayError && e.exit === 2);
  }
  finally {
    r.close();
  }
});
for (const version of ['1.26.0', '1.26.1', '1.26.2']) test('a replay with Circle ' + version + ' requires the recorded bytes or a verified release and reports both versions', async () => {
  const f = fixture(undefined, [{ id: 'root', messages: [user('u', 'synthetic'), assistant('done', 'done')] }]);
  const r = release(version);
  try {
    capture({ home: f.home, session: 'root', app: f.app, out: f.bundle });
    const refused = await runReplay({ bundle: f.bundle, app: r.app, out: join(f.dir, 'refused') });
    assert.equal(refused.exit, 2);
    assert.equal(refused.coverage.replayedWith, version);
    assert.equal(refused.coverage.recordedWith, '1.17.0');
    assert.equal(refused.actual!.messages, 0);
    r.list();
    const identified = await runReplay({ bundle: f.bundle, app: r.app, out: join(f.dir, 'identified') });
    assert.equal(identified.exit, 2, 'the stub app has no harness to run');
    assert.deepEqual(identified.coverage.appIdentity, { by: 'release.json', commit: 'c'.repeat(40), files: 2 });
    assert.equal(identified.coverage.crossVersion, true);
    assert.equal(typeof identified.firstDifference!.module, 'string');
  }
  finally {
    r.close();
    f.close();
  }
});
