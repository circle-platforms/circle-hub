// A member's full workflow resumes previously recorded scopes, with the real compile tools and the Hub's jobs.
// The gateway and subagents use the same synthetic observations as the other compile stories.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { sha256Hex } from '../../hub/records/api.ts';
import { xlsxParser } from '../../packs/skill/workbook-format/functions/xlsx.ts';
import { COMPILE_SKIP, SMALL_BATCH, autoids, standardCases, type Submission } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow, type FlowRun } from './support/flow.ts';
import { assertRuns } from './support/runs.ts';

const skip = COMPILE_SKIP;
const index = (run: FlowRun) => json(join(run.folder, 'compile-scopes', 'index.json'));
const finalDir = (run: FlowRun) => join(run.folder, 'delivery-final');

function workbookCases(path: string, ids: readonly string[]): string[] {
  const model = xlsxParser.parse(readFileSync(path)).model;
  const wanted = new Set(ids);
  return model.sheets[0]!.rows.flatMap(row => row.cells.flatMap(cell => wanted.has(cell.text) ? [cell.text] : []));
}

interface Part {
  source: { scope: number; delivery: string; file: string };
  file: string;
  sha256: string;
  job: string;
  run: string;
  items: string[];
}

async function verifyFinal(run: FlowRun, ids: string[], accepted: string[], submissions: Submission[]): Promise<void> {
  assert.equal(run.result.status, 'done', JSON.stringify(run.result).slice(0, 1500));
  const schedule = index(run), directory = finalDir(run), receipt = json(join(directory, 'delivery.json'));
  assert.equal(schedule.complete, true);
  assert.equal(schedule.final.sha256, sha256Hex(readFileSync(join(directory, 'delivery.json'))));
  assert.deepEqual(receipt.totals, run.result.totals);
  // Every workbook of the final delivery is one that ran, byte for byte, as the delivery of its scope has it.
  const parts = (receipt.pass_volume.workbooks ?? [receipt.pass_volume]) as Part[];
  assert.deepEqual(parts.flatMap(part => part.items).sort(), [...accepted].sort());
  for (const part of parts) {
    const original = readFileSync(join(run.folder, part.source.delivery, part.source.file));
    const submitted = submissions.find(one => one.digest === part.sha256);
    assert.ok(submitted);
    assert.equal(sha256Hex(original), part.sha256);
    assert.deepEqual(original, submitted.payload);
    assert.deepEqual(readFileSync(join(directory, part.file)), submitted.payload);
    assert.deepEqual(workbookCases(join(directory, part.file), ids), part.items);
    assert.deepEqual(submitted.ids, part.items);
    const job = (await bed.jobs(part.run)).find(one => one.job === part.job);
    assert.ok(job);
    assert.equal(job.ended, 'done');
    assert.ok(job.rows?.length);
    assert.ok(job.rows.every(row => row.verdict === 'pass'), '每份 Excel 的作业都通过了');
  }
  assert.deepEqual(schedule.scopes.map((row: { cases: string[] }) => row.cases).flat(), ids);
  assert.deepEqual(readdirSync(directory).filter(name => name.endsWith('.xlsx')).sort(), [...parts.map(part => part.file), ...(accepted.length === ids.length ? [] : ['unsuccessful_cases.xlsx'])].sort());
  assert.deepEqual(await bed.held(), []);
}

// The legacy opener records the six-and-one selection. The current workflow resumes it
// from the first scope after an interruption before any subagent is sent.
test('S12 恢复旧版按六加一切分的七条用例并交付全部范围', { skip, timeout: 900_000 }, async () => {
  const ids = autoids(7), cases = standardCases(ids);
  const first = await runCompileFlow(bed, { cases, legacyScopes: true, interrupt: { scope: 1, tool: 'download-run.ts' } });
  assert.deepEqual([first.result.status, first.agents, first.submissions], ['stopped', [], []]);
  assert.deepEqual(index(first).scopes.map((row: { cases: string[] }) => row.cases), [ids.slice(0, 6), ids.slice(6)]);
  const result = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking });
  assert.deepEqual([result.result.totals, result.submissions], [all(7), [6, 1]]);
  await verifyFinal(result, ids, ids, result.sent);
});

test('S12 编译范围各自测试执行与失败分析，含反复失败和返工后一例成功的七条一次交付', { skip, timeout: 1_500_000 }, async () => {
  const ids = autoids(7), cases = standardCases(ids);
  const run = await runCompileFlow(bed, { cases, width: 3, legacyScopes: true, fail: [
    { scope: 1, batch: 1, at: 1, rounds: 9 },
    { scope: 2, batch: 1, at: 0, rounds: 1 },
  ] });
  assert.deepEqual(run.result.totals, { cases: 7, accepted: 6, failed: 1, unsettled: 0, unrun: 0 });
  const accepted = ids.filter(id => id !== ids[1]);
  assert.deepEqual(index(run).scopes.map((row: { cases: string[] }) => row.cases), [ids.slice(0, 3), ids.slice(3, 6), ids.slice(6)]);
  await verifyFinal(run, ids, accepted, run.sent);
  const directory = finalDir(run), receipt = json(join(directory, 'delivery.json'));
  assert.deepEqual(workbookCases(join(directory, 'unsuccessful_cases.xlsx'), ids), [ids[1]]);
  assert.deepEqual(receipt.unsuccessful_volume.items.map((one: { autoid: string }) => one.autoid), [ids[1]]);
  assert.equal(receipt.unsuccessful_volume.dispatched, false);
  assert.equal(run.agents.filter(label => label.startsWith('编写 ') && label.endsWith(ids[3]!)).length, 2);
});

// The historical scope story proves a previously delivered scope survives a lost return in
// the next one: b9cba5d692 and e4b1f50508. It also checks a different subsequent selection.
test('S12 第二个编译范围等待设备输出时中断，恢复只读回传，先前的交付原件保留', { skip, timeout: 1_200_000 }, async () => {
  const ids = autoids(5), cases = standardCases(ids);
  const first = await runCompileFlow(bed, { cases, width: 2, legacyScopes: true, interrupt: { scope: 2, tool: 'download-returns.ts', afterDeviceSubmission: true } });
  assert.equal(first.result.status, 'stopped');
  const before = index(first);
  assert.equal(before.complete, false);
  assert.ok(before.scopes[0].delivery);
  assert.equal(before.scopes[1].delivery, undefined);
  assert.deepEqual(first.sent.map(one => one.ids), [ids.slice(0, 2), ids.slice(2, 4)]);
  const original = readFileSync(join(first.folder, before.scopes[0].delivery, 'case.xlsx'));
  assert.ok((await bed.held()).some(row => row.run === first.booking));
  const stopped = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking, width: 2, stop: true, keepBooking: true });
  assert.deepEqual([stopped.result.status, stopped.result.stopped_by_user, stopped.result.environment_released], ['stopped', true, false]);
  assert.equal(json(join(first.folder, 'compile-scopes', '2', 'compile-checkpoint.json')).stopped_by_user, true);
  const second = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking, width: 2 });
  assert.deepEqual([second.result.status, second.result.totals, second.sent.map(one => one.ids)], ['done', all(5), [ids.slice(4)]]);
  assert.ok(second.agents.every(label => label.endsWith(ids[4]!)));
  assert.deepEqual(index(second).scopes[0], before.scopes[0]);
  assert.deepEqual(original, readFileSync(join(first.folder, before.scopes[0].delivery, 'case.xlsx')));
  assert.equal(existsSync(join(first.folder, 'previous-compile-1')), false);
  await verifyFinal(second, ids, ids, [...first.sent, ...second.sent]);
  const last = await runCompileFlow(bed, { cases, only: [ids[4]!], folder: first.folder, width: 2 });
  assert.deepEqual([last.result.status, last.result.totals, last.submissions], ['done', all(1), [1]]);
  assert.ok(existsSync(join(first.folder, 'previous-compile-1', 'compile-scopes', 'index.json')));
  assert.ok(existsSync(join(first.folder, 'previous-compile-1', 'delivery-final', 'case.xlsx')));
});

test('S12 最终交付前中断，已执行的 Excel 被改动时拒绝交付，恢复文件后不再上机', { skip, timeout: 1_200_000 }, async () => {
  const ids = autoids(3), cases = standardCases(ids);
  const first = await runCompileFlow(bed, { cases, width: 2, legacyScopes: true, interrupt: { scope: 2, tool: 'assemble-scopes.ts' } });
  assert.equal(first.result.status, 'stopped');
  const schedule = index(first);
  assert.equal(schedule.complete, true);
  assert.equal(schedule.final, undefined);
  assert.equal(existsSync(finalDir(first)), false);
  const original = join(first.folder, schedule.scopes[0].delivery, 'case.xlsx');
  const bytes = readFileSync(original);
  writeFileSync(original, Buffer.concat([bytes, Buffer.from('synthetic alteration')]));
  const refused = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking, width: 2 });
  assert.deepEqual([refused.result.status, refused.submissions, existsSync(finalDir(first))], ['stopped', [], false]);
  writeFileSync(original, bytes);
  const resumed = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking, width: 2 });
  assert.deepEqual([resumed.result.status, resumed.result.totals, resumed.submissions, resumed.agents], ['done', all(3), [], []]);
  await verifyFinal(resumed, ids, ids, first.sent);
});

test('S12 一个编译范围内部有两个批次：这个范围的用例再合成一份执行，最终交付是两个范围各自执行过的 Excel', { skip, timeout: 1_500_000 }, async () => {
  const width = SMALL_BATCH + 2, ids = autoids(width + 2), cases = standardCases(ids);
  const run = await runCompileFlow(bed, { cases, width, legacyScopes: true });
  assert.deepEqual([run.result.status, run.result.totals], ['done', all(ids.length)]);
  assert.deepEqual(index(run).scopes.map((row: { cases: string[] }) => row.cases), [ids.slice(0, width), ids.slice(width)]);
  // The first scope is done before the second begins, which is one batch and runs once.
  assertRuns(run.runs.slice(0, -1), { batches: [ids.slice(0, SMALL_BATCH), ids.slice(SMALL_BATCH, width)], delivered: ids.slice(0, width) });
  assert.deepEqual(run.runs.at(-1), { ids: ids.slice(width), failed: [] });
  await verifyFinal(run, ids, ids, run.sent);
  assert.equal(json(join(finalDir(run), 'delivery.json')).pass_volume.workbooks.length, 2);
});
