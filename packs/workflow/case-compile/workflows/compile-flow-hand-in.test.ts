// A launch that ends while the Hub has the records of a hand-in (tools/pipeline.ts, submitRecomposed and handInAgain).
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { power } from '../testing/power.ts';
import { makeWorld, startArgs } from '../testing/flow-bench.ts';

interface Row { stage: string; stopped?: string; stop_kind?: string; hand_in?: { directory: string; again?: true } }
const cases = (): Row[] => (JSON.parse(readFileSync('pipeline.json', 'utf8')) as { cases: Row[] }).cases;
/** What the Hub answers for the records of these cases. */
const answerOf = (of: readonly number[]): string => '合成答复\n供模型引用\n' + JSON.stringify({ call_result: 'ok', acceptance: 'accepted', result: { partitions: { accepted: of.map((n) => ({ item: 'n/r0' + n, requirements: [{ requirement: 'record', status: 'satisfied', claims: [] }] })) } } });

// On 2026-12-24 a compile was stopped while 24 records were with the Hub. The state had the 24 cases as stopped, "Hub 尚未确认收到", from before the Hub was called, and so they stood at the next start, which asked for them again and said nothing of it.
test('a launch that ends while records are with the Hub leaves their cases at work; the next one says for how many it asks again, takes the answer that has come since or hands the same records in, and sends no recomposer for them', async () => {
  for (const come of [false, true]) {
    const during: Array<Array<[string, string | undefined, true | undefined]>> = [], handedIn: string[][] = [];
    const w = await makeWorld({ cases: 4, batchSize: 2, gate: (tool, args) => {
      if (tool !== 'submit-records.ts') return undefined;
      const dir = args[args.indexOf('--records') + 1]!, now = cases();
      handedIn.push(now.flatMap((c, n) => (c.hand_in?.directory === dir ? [String(n)] : []))); during.push(now.map((c) => [c.stage, c.stopped, c.hand_in?.again]));
      if (handedIn.length > 1) return undefined;
      if (come) writeFileSync(join(dir, 'answer-1-1.txt'), answerOf(handedIn[0]!.map(Number)));
      power.off = true;
      return { code: 1, stdout: '', stderr: '' };
    } });
    await w.run(startArgs());
    power.off = false; await new Promise((done) => setTimeout(done, 30));
    const cut = handedIn[0]!.map(Number), first = cases();
    assert.ok(cut.length > 0 && cut.every((n) => first[n]!.stage === 'recomposing' && first[n]!.stopped === undefined), JSON.stringify([during[0], first.map((c) => [c.stage, c.stopped])]));
    const mark = w.logs.length, done = await w.run(startArgs());
    assert.equal(done.status, 'done', String(done.reason ?? ''));
    assert.ok(w.logs.slice(mark).some((line) => line.includes(`，其中 ${cut.length} 条的重组结果上次停下时还没有收到 Hub 的答复，正在重新确认`)), w.logs.slice(mark).join('\n'));
    // The records are finished: each of these cases has had one recomposer. Where the answer lay in the folder the Hub was not asked, and else it was, with the same cases.
    assert.deepEqual([cut.map((n) => w.started.filter((label) => label.startsWith('重组 0' + n)).length), handedIn.slice(1).some((of) => cut.every((n) => of.includes(String(n))))], [cut.map(() => 1), !come]);
    if (!come) assert.deepEqual(cut.map((n) => during[1]![n]), cut.map(() => ['recomposing', undefined, true]), 'the state says that they are asked for again');
  }
});
