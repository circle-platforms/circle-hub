// Random compiles in which the user adds and takes back, at any moment, the line of scope.md by which the failure of a case is a defect of the device. Several steps read it, each at a time of its own, and the
// stories that are written out hold only a few of the orders these can come in. The devices fail, audits send plans back, subagents bring no answer, writes are cut, and the pack is published anew under a compile.
// Each compile is drawn from its number: RANDOM_COMPILES=<first>-<last> runs others than those that stand here.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cutAt, power } from '../testing/power.ts';
import { autoidOf, makeWorld, startArgs } from '../testing/flow-bench.ts';
import { assemble, CLOSING, CONFLICT_CLOSINGS_BEFORE, leftForConflict, parseRunJobs, settledDispatch, UNSUPPORTED_CLOSING_BEFORE } from '../functions/delivery.ts';
import { finalNotes } from '../tools/assemble-delivery.ts';

interface Case { k: string; autoid: string; stage: string; excluded?: string; defect_ruled?: string[]; plan: { index: string } }
interface Kept { cases?: Case[]; plan_run?: string; plan_dir?: string; volume?: { n: number; result?: string } }
const readJson = (path: string): any => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
const kept = (): Kept => readJson('pipeline.json') ?? {};
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const labelOf = (n: number): string => String(n).padStart(2, '0'), caseOf = (autoid: string): string => labelOf(Number(autoid.slice(-4)) - 1000);
const flagOf = (words: readonly string[], name: string): string => words[words.indexOf(name) + 1]!;
/** Which writer of a case a plan is of. */
const writerOf = (plan: string): number => Number(/written again (\d+)/.exec(plan)?.[1] ?? 1);
const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

// What the author asks for and what the manual says of it. The device refuses the first in the manual's sense; of the second it says nothing; the third is an ordinary conflict.
const ROOT = 'c'.repeat(64), AUTHOR = '配置合成间隔 61', NOT_SUPPORTED = '目前不支持这个取值', RANGE = '间隔只可取 1 到 60', REFUSED = 'This value is not supported.';
const entryOf = (statement: string) => ({ statement, reference: `tree:${ROOT}/manual/synthetic@${sha256(statement)}` });
type Asked = 'refused' | 'only the manual says so' | 'conflict' | null;

/** One compile, by its number: what was wrong with it, and what it went through. */
async function compile(seed: number): Promise<{ wrong: string[]; met: Set<string> }> {
  const drawn = (...what: unknown[]): number => parseInt(sha256(JSON.stringify([seed, ...what])).slice(0, 8), 16) / 0xffffffff;
  const of = <T,>(list: readonly T[], ...what: unknown[]): T => list[Math.floor(drawn('of', ...what) * list.length)]!, int = (from: number, to: number, what: string): number => from + Math.floor(drawn(what) * (to - from + 1));
  const n = int(2, 6, 'cases'), fails = of([0.2, 0.5, 0.7], 'fails'), sentBack = of([0, 0.3], 'sent back'), silent = of([0, 0.2], 'silent'), quotes = of([0, 0.4, 0.7], 'quotes'), often = of([0.1, 0.25, 0.4], 'often');
  const older = seed % 3 === 0, renewals = int(older ? 1 : 0, 2, 'renewals'), cuts = [1, 2, 3].map((launch) => (drawn('cut', launch) < 0.3 ? int(1, 40 + 20 * n, 'cut at ' + launch) : 0));
  const wrong: string[] = [], met = new Set<string>(), all = Array.from({ length: n }, (_, at) => labelOf(at)), last = new Map<string, string>(), counted = new Map<string, number>();
  let version = 1, launch = 0;
  const askedOf = (k: string): Asked => (drawn('quotes', k) >= quotes ? null : of(['refused', 'refused', 'only the manual says so', 'conflict'] as const, 'asked', k));
  const causeOf = (k: string): string => of(['author_input', 'author_input', 'target_side', 'producer_error'], 'cause', k);

  // The user's lines, by the case each stands under, and since when a case has had none.
  let card: Array<{ k: string; words: string }> = [];
  const without = new Set(all), stoodAtStart = new Set<string>(), lineFor = (k: string): boolean => card.some((line) => line.k === k);
  const headingOf = (k: string): string => { const autoid = k === '?' ? '99000000000009999' : autoidOf(Number(k)); return of([`## 用例 ${autoid}`, `## ${autoid}（合成用例）`, `## Case ${autoid}`, `## doc:${k}`], 'heading', k); };
  /** At this moment the user may write a line for a case, whatever became of it, or take one back. */
  function user(moment: string, p = often): void {
    const at = `${moment} ${counted.get(moment) ?? 0}`;
    counted.set(moment, (counted.get(moment) ?? 0) + 1);
    if (launch > 6 || older && version === 1 || drawn('user', at) >= p) return;
    if (card.length && drawn('takes back', at) < 0.45) { const { k, words } = of(card, 'line', at), whole = drawn('all', at) < 0.7; card = card.filter((line) => line.k !== k || !whole && line.words !== words); met.add('a line is taken back'); }
    else {
      const failed = all.filter((k) => last.get(k) === 'fail'), k = of(failed.length && drawn('failed', at) < 0.6 ? failed : [...all, '?'], 'case', at);
      met.add(`a line for a case that ${lineFor(k) ? 'has one' : k === '?' ? 'is not there' : last.get(k) === undefined ? 'has not run' : last.get(k) === 'fail' ? 'failed' : 'passed'}`);
      card.push({ k, words: `合成决定 ${at}` });
    }
    for (const k of all) if (!lineFor(k)) { without.add(k); stoodAtStart.delete(k); }
    writeFileSync('scope.md', '# 使用者原话，由主会话记录\n\n整份脑图。\n' + [...Map.groupBy(card, (line) => line.k)].map(([k, lines]) => `\n${headingOf(k)}\n\n${lines.map((line, i) => (i % 2 ? `- User decision (device defect): ${line.words}` : `用户决定（设备缺陷）：${line.words}`)).join('\n')}\n`).join(''));
  }

  // The cases that are out for a ruling, as the state has had them before each command.
  const out = new Set<string>();
  function look(): void {
    for (const c of kept().cases ?? []) {
      const ruled = c.stage === 'excluded' && c.excluded === CLOSING.ruled_defect;
      if (ruled && !out.has(c.k)) { out.add(c.k); met.add('a case leaves for a ruling'); if (lineFor(c.k)) without.delete(c.k); if (last.get(c.k) !== 'fail') wrong.push(`${c.k} left for a ruling, and its last run says ${last.get(c.k) ?? 'nothing: it has not run'}`); }
      if (!ruled && out.delete(c.k)) { if (c.stage !== 'excluded') met.add('a case goes on when its line is gone'); if (!without.has(c.k)) wrong.push(`${c.k} was out for a ruling whose line stood all the time, and it is ${c.stage}`); }
    }
  }

  const w = await makeWorld({
    cases: n, batchSize: int(1, 3, 'batch'), meanwhile: true, pack: () => `x@${version}`, quoted: { author: AUTHOR, root: ROOT, entries: [entryOf(NOT_SUPPORTED), entryOf(RANGE)] },
    // From the fifth writer of a case on every plan holds, so that each compile comes to its end.
    verdict: (_run, autoid, plan) => { const k = caseOf(autoid), writer = writerOf(plan); return writer < 5 && drawn('fails', k, writer) < (askedOf(k) ? 0.85 : fails) ? 'fail' : 'pass'; },
    says: (autoid) => (askedOf(caseOf(autoid)) === 'refused' ? REFUSED : undefined),
    handedIn: (cases) => { look(); for (const c of kept().cases ?? []) if (cases.includes(c.autoid) && c.stage !== 'ready') wrong.push(`${c.k} is ${c.stage}${c.excluded ? ` (${c.excluded})` : ''} and goes to the devices`); },
    ran: (rows) => { for (const row of rows) last.set(caseOf(row.item), row.verdict); },
    ends: async (label, start) => {
      const mine = launch, [kind, k] = label.split(' ') as [string, string];
      user(kind, often / 2); await wait(drawn('slow', label, start) < 0.2 ? 15 : 1);
      if (mine !== launch || power.off || launch < 3 && drawn('silent', label, start, launch) < silent) return false;
      // What an auditor finds is by the plan alone: the same plan is judged alike.
      const at = join('cases', k, 'audit'), brief = kind === '审计' ? readdirSync(at).find((name) => name.endsWith('.brief.json') && !existsSync(join(at, name.replace('.brief.', '.verdict.')))) : undefined;
      if (brief) { const writer = writerOf(readFileSync(join('cases', k, 'plan', brief.split('.')[0]! + '.json'), 'utf8')); writeFileSync(join(at, brief.replace('.brief.', '.verdict.')), JSON.stringify({ back: writer < 5 && drawn('sent back', k, writer) < sentBack })); }
      return true;
    },
    attributor: ({ autoid }) => {
      const k = caseOf(autoid), asked = askedOf(k), statement = asked === 'conflict' ? RANGE : NOT_SUPPORTED;
      user('analysis', often / 2);
      return { judged: '合成', cause: '合成', remedy: '合成', ...(asked === 'refused' ? { evidence: REFUSED } : {}), attribution: asked ? causeOf(k) : 'producer_error', ...(asked ? { author_conflict: { author: AUTHOR, manual: statement, reference: entryOf(statement).reference } } : {}) };
    },
    gate: (tool, args) => {
      const done = (value: object) => ({ code: 0, stdout: JSON.stringify(value), stderr: '' });
      if (tool === 'fidelity-plumb.ts') { const plans = flagOf(args, '--plans'); for (const name of readdirSync(plans)) if (name.endsWith('.json') && !readJson(join(plans, name))?.fidelity) writeFileSync(join(flagOf(args, '--briefs'), name.replace('.json', '.12345678.brief.json')), '{}'); return done({ ok: true }); }
      if (tool === 'fidelity-apply.ts') {
        const plans = flagOf(args, '--plans'), briefs = flagOf(args, '--briefs'), verdict = readdirSync(briefs).find((name) => name.endsWith('.verdict.json')), name = verdict?.replace(/\..*$/, '.json');
        if (name === undefined) return done({ ok: true });
        if (readJson(join(briefs, verdict!)).back) return done({ ready: false, attention: [{ file: name, state: '未确认', message: '合成', english: 'synthetic finding' }], rows: [{ n: 'a1', verdict: 'changed', step_indices: [1], rationale: '合成' }] });
        writeFileSync(join(plans, name), JSON.stringify({ ...readJson(join(plans, name)), fidelity: { by: `x@${version}` } }));
        return done({ ok: true });
      }
      if (tool !== 'carry-plans.ts') return undefined;
      // A carried plan is the plan it was.
      const from = flagOf(args, '--source-plans'), into = flagOf(args, '--plans'), again = (args.includes('--rework') ? flagOf(args, '--rework') : args.includes('--exclude') ? flagOf(args, '--exclude') : '').split(',');
      mkdirSync(into, { recursive: true });
      const carried = readdirSync(from).filter((name) => name.endsWith('.json') && !again.includes(autoidOf(Number(name.slice(0, -5))))).map((name) => { const text = readFileSync(join(from, name), 'utf8'), file = join(into, name); writeFileSync(file, text); return { autoid: autoidOf(Number(name.slice(0, -5))), file, sha256: sha256(text) }; });
      return done({ schema: 'carry-plans@1', carried, needs_recheck: [], skipped: { rework: again } });
    },
    intercept: (tool, words) => {
      look();
      const step = tool === 'pipeline.ts' ? words[0]! : tool;
      if (['download-returns.ts', 'assemble-delivery.ts', 'rework', 'reopen', 'renew'].includes(step)) user(step);
      return step === 'inputs' ? { code: 0, output: JSON.stringify({ schema: 'compile-inputs@1', changed: readJson(join(kept().plan_dir ?? 'plan-run', 'run.json'))?.pack === `x@${version}` ? [] : [{ run: kept().plan_run, what: 'pack' }], unknown: [] }) } : undefined;
    },
  });
  globalThis.fetch = async (url) => { const body = w.exported(new URL(String(url)).pathname); return new Response(body ?? '{}', { status: body === undefined ? 404 : 200, headers: body === undefined ? {} : { 'content-digest': `sha-256=:${createHash('sha256').update(body).digest('base64')}:` } }); };

  /** What a delivery holds of the cases, against what the state says of them. */
  async function delivered(): Promise<void> {
    const words = w.delivered.at(-1)!.words, state = kept(), dispatches = flagOf(words, '--runs').split(',').map((run) => settledDispatch(run, parseRunJobs(JSON.parse(w.exported(`/run-export/${run}/jobs`)!), run)));
    const assembly = assemble(all.map((k) => autoidOf(Number(k))), dispatches, { combineDisjointPasses: dispatches.length > 1 }), accepted = assembly.cases.filter((one) => one.status === 'accepted').map((one) => one.autoid), others = assembly.cases.filter((one) => one.status !== 'accepted').map((one) => one.autoid);
    const made = await finalNotes({ state: 'pipeline.json', ...(words.includes('--returns') ? { returns: flagOf(words, '--returns') } : {}), add: others, drop: accepted }), parts = [...accepted, ...made.undelivered.map((row) => row.autoid)];
    if (parts.length !== n || new Set(parts).size !== n || assembly.totals.accepted !== accepted.length || assembly.totals.cases !== n) wrong.push(`launch ${launch} delivers ${accepted.length} cases and accounts for ${made.undelivered.length} others, of ${n}`);
    for (const c of state.cases!) {
      const ruling = made.rulings[c.autoid], ruled = c.stage === 'excluded' && c.excluded === CLOSING.ruled_defect && lineFor(c.k);
      if (c.stage === 'ready' && state.volume?.result !== 'failed' && !accepted.includes(c.autoid)) wrong.push(`${c.k} is ready and not delivered`);
      if (c.stage !== 'ready' && !c.excluded) wrong.push(`${c.k} is ${c.stage}, and nothing says why it is not delivered`);
      if (ruled !== (ruling !== undefined) || ruled && ruling!.words.join() !== c.defect_ruled!.join()) wrong.push(`${c.k} is ${c.stage} (${c.excluded}), and the report has the ruling ${JSON.stringify(ruling)}`);
      // A line that stood when the launch began: only where a step that opens a run, or the end of the compile, came after it can it have been read.
      if (c.stage === 'excluded' && stoodAtStart.has(c.k) && last.get(c.k) === 'fail' && !ruling) wrong.push(`${c.k} is out for “${c.excluded}”, and the report does not have the ruling that stood since the launch began`);
    }
  }

  const folder = process.cwd();
  let ended = '';
  for (let more = int(0, 2, 'launches after the end'); launch < 24;) {
    if (launch) user('between', 0.5);
    launch++; stoodAtStart.clear(); for (const { k } of card) stoodAtStart.add(k);
    cutAt(cuts[launch - 1] ?? 0);
    const said: Record<string, unknown> = await w.run(startArgs()).catch((error: Error) => ({ status: 'threw', reason: String(error.stack) }));
    const cut = power.off;
    power.off = false;
    if (cut) { met.add('a launch is cut'); await wait(30); }
    else if (said.status === 'done') {
      look(); ended = 'done';
      if (said.delivery !== null) await delivered();
    } else { ended = `${said.status}: ${String(said.reason)}`; if (!/子代理|没有得到回答|没有可以交付的用例/.test(ended)) wrong.push(`launch ${launch} ${ended}`); }
    const goneOn = version <= renewals && launch > version && kept().cases !== undefined;
    if (goneOn) {
      // An older version had other words for these closings, and left to a ruling what is not supported.
      const state = readJson('pipeline.json');
      if (older && version === 1) for (const c of state.cases as Case[]) if (c.stage === 'excluded' && (c.excluded === CLOSING.unsupported || leftForConflict(c.excluded))) { c.excluded = of([CLOSING.author_conflict, ...CONFLICT_CLOSINGS_BEFORE, ...(c.excluded === CLOSING.unsupported ? [UNSUPPORTED_CLOSING_BEFORE] : [])], 'older', c.k); met.add('a closing of an older version'); }
      writeFileSync('pipeline.json', JSON.stringify(state));
      version++; met.add('the pack is published anew');
    } else if (!cut && ended === 'done' && more-- <= 0) break;
  }
  for (const c of kept().cases ?? []) {
    if (c.stage === 'excluded' && c.excluded === CLOSING.ruled_defect && !lineFor(c.k) && kept().volume?.result !== 'failed') { if (launch < 24) continue; wrong.push(`${c.k} is still out for a ruling whose line is gone`); }
    if (c.stage === 'excluded' && leftForConflict(c.excluded) && askedOf(c.k) === 'refused' && version > 1) wrong.push(`${c.k} waits for a ruling, and the manual and the device both say that it is not supported`);
    if (c.excluded) met.add(`out: ${c.excluded}`);
  }
  if (ended !== 'done') wrong.push(`after ${launch} launches: ${ended}`);
  if ((kept().cases ?? []).length !== n) wrong.push(`${(kept().cases ?? []).length} of ${n} cases are left in the state`);
  process.chdir('/'); rmSync(folder, { recursive: true, force: true });
  return { wrong, met };
}

const [first, end] = (process.env.RANDOM_COMPILES ?? '1-24').split('-').map(Number) as [number, number];
test('whatever the user writes in scope.md of the failure of a case, and whenever, a compile ends with every case delivered or left out for a reason, and no case that is out goes to the devices', { timeout: 60_000 * Math.max(5, (end - first) / 10) }, async () => {
  const wrong: string[] = [], met = new Set<string>();
  for (let seed = first; seed <= end; seed++) {
    const one = await compile(seed);
    for (const what of one.met) met.add(what);
    wrong.push(...one.wrong.map((what) => `${seed}: ${what}`));
  }
  assert.deepEqual(wrong, []);
  for (const what of ['a case leaves for a ruling', 'a case goes on when its line is gone', 'a line for a case that passed', 'a line for a case that has not run', 'a line for a case that is not there', 'a line for a case that has one', 'a closing of an older version', `out: ${CLOSING.unsupported}`]) assert.ok(met.has(what), `none of these compiles met this: ${what}; ${[...met].join(', ')}`);
});
