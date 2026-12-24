// The final step of a compile that was cut into scopes (编译范围): one delivery over the deliveries of all its scopes. Each scope was delivered by assemble-delivery.ts into a
// delivery directory of its own, with its report input kept (--keep-input yes). This tool reads them, checks each executed workbook against the Hub's own record of its test
// execution, and writes delivery-final: case.xlsx, unsuccessful_cases.xlsx and the report files, and no copy of any scope's file (the report says where each executed workbook
// stays). The decisions are in functions/scope-delivery.ts; this file reads and writes.
//
//   node tools/assemble-scopes.ts --hub <MCP address> --index compile-scopes/index.json --open open-compile.json --state pipeline.json --out delivery-final
//        [--keep-booking yes | --release-booking yes] [--booking <run> [--booking-acquired yes]]      (the token on standard input)
//
// It runs in the work folder of the compile. It refuses until every scope has its delivery. Only the Hub is trusted: the digests of delivery.json and delivery-input.json are
// checked against the index and against delivery.json, but what an executed workbook is, which cases it ran and that they passed is read from the Hub's job of that workbook.
// case.xlsx is the one executed workbook byte for byte, or, for several, the merge of them: each regenerated from the Hub's plan run and compared with the digest of what ran,
// then written as one workbook that is not executed as a whole (the report says so). What the generator or the Hub refuses is not caught.
//
// The command ends at 600 seconds and the reads of a part are long, so what was read of each part is kept in compile-scopes/final-reads: a call that ended early goes on from there.
// delivery-final is written under final-reads and renamed only after a recovery record has been saved, so a killed call can return the original files without overwriting them.
import { realpathSync } from 'node:fs';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, normalize, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { answerLine } from '../functions/answer.ts';
import { bookingJson, bookingLines, bookingNext, bookingsToSettle, carryOut, decide, inventoryOrDefault, recordReleased, releasedBookings, requireInventories } from '../functions/booking.ts';
import { refuse } from '../functions/compile-scopes.ts';
import { FINAL_DELIVERY, INDEX, SCOPES, readSchedule, recordFinal, saveSchedule, scopeDirectory, type Schedule } from '../functions/compile-schedule.ts';
import { STATUS, CLOSING, REPORT_FILES, WRITTEN_REPORT_FILES, auditNotes, deliveryReport, junitXmlReport, openedJudge, parseRunJobs, settledDispatch, unsuccessfulReport, type Dispatch } from '../functions/delivery.ts';
import { formatClientCallError, parseHubOrigin } from '../functions/client-cli.ts';
import { fetchRunInputs, packRunInputs, unpackRunInputs, type RunInputs } from '../functions/fetch-run.ts';
import { satisfiedRecipes } from '../functions/generate-workbook.ts';
import type { GenerationInput } from '../functions/generate.ts';
import { sha256 } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { downloadRetryControl, getRetrying, readSubmittedFileBytes, readTokenFromStdin, requireBearerToken, type RetryControl } from '../functions/hub-retry.ts';
import {
  choosePassVolume, compositionLines, compositionOf, finalSummary, mergeReportInputs, partProblems, planMergedVolume, planUnsuccessfulVolume, readScopeInput, readScopeReceipt, refusePart,
  selectionWords, type DeliveredScope, type PartRecipes, type ScopeListing, type ScopeReceipt, type UnsuccessfulFile, type UnwrittenScope, type VerifiedPart,
} from '../functions/scope-delivery.ts';
import { SYSEXITS, clientErrorExitCode, failExit } from '../functions/sysexits.ts';
import { failCall, isRecord, localMinute } from '../functions/text.ts';
import { BOOKING_OPTIONS, RELEASE_TIMEOUT_MS, hubDocument, replyText } from './assemble-delivery.ts';
import { givenBookingOf, hubTools, openedBooking, releaseBooking, type GivenBooking } from './open-compile.ts';
import { parsedPlanFile } from './submit-plans.ts';

const OPTIONS = { hub: true, index: true, open: true, state: true, out: true, 'keep-booking': false, 'release-booking': false, booking: false, 'booking-acquired': false } as const;
const USAGE = `参数写法：--hub --index --open --state --out 必填，每个只写一次${BOOKING_OPTIONS}`;
const NEXT = '请使用 --hub、--index、--open、--state 和 --out 的合法写法重试';
function options(argv: string[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.startsWith('--') ? argv[i].slice(2) : '';
    if (!Object.hasOwn(OPTIONS, key) || !argv[i + 1] || Object.hasOwn(values, key)) failExit('invalid_parameters', USAGE, NEXT, { exitCode: SYSEXITS.EX_USAGE });
    values[key] = argv[i + 1];
  }
  const missing = Object.entries(OPTIONS).filter(([key, required]) => required && !values[key]).map(([key]) => '--' + key);
  if (missing.length) failExit('invalid_parameters', `缺少参数：${missing.join('、')}。${USAGE}`, NEXT, { exitCode: SYSEXITS.EX_USAGE });
  if (values['keep-booking'] !== undefined && values['release-booking'] !== undefined) failExit('invalid_parameters', '--keep-booking 和 --release-booking 不能一起写：一个要保留预订，一个要释放它', '只写其中一个后重试', { exitCode: SYSEXITS.EX_USAGE });
  for (const key of ['keep-booking', 'release-booking']) if (values[key] !== undefined && values[key] !== 'yes') failExit('invalid_parameters', `--${key} 收到 ${JSON.stringify(values[key]).slice(0, 40)}，只能写 yes`, `要${key === 'keep-booking' ? '保留' : '释放'}预订就写 --${key} yes，不要就不写这个选项`, { exitCode: SYSEXITS.EX_USAGE });
  givenBooking(values);
  return values;
}
/** The booking this launch was given, as the options name it: refused before anything is read when they do not say one coherently. */
function givenBooking(values: Record<string, string>): GivenBooking | null {
  const read = givenBookingOf(values);
  if ('problem' in read) failExit('invalid_parameters', read.problem, read.fix, { exitCode: SYSEXITS.EX_USAGE });
  return read.given;
}

/** Where what was read of each part is kept, in the work folder: it is part of the compile and is set aside with it. */
const KEPT = join(SCOPES, 'final-reads');
async function kept(name: string): Promise<unknown> {
  try { return JSON.parse(await readFile(join(KEPT, name), 'utf8')) as unknown; } catch { return undefined; }
}
/** Written whole, through a sibling file and a rename: a call killed in the middle leaves the old file or the new one. */
async function keep(name: string, value: unknown): Promise<void> {
  await mkdir(KEPT, { recursive: true, mode: 0o700 });
  const temp = join(KEPT, `${randomUUID()}.tmp`);
  try { await writeFile(temp, JSON.stringify(value), { flag: 'wx', mode: 0o600 }); await rename(temp, join(KEPT, name)); } catch (error) { await rm(temp, { force: true }); throw error; }
}

const FILE_HINT = '重新交付这个编译范围，或把这份文件恢复成交付时的样子';
/** A file of a delivery: its bytes, or a refusal naming the scope and the file. */
async function readDelivered(scope: number, path: string): Promise<Buffer> {
  try { return await readFile(path); }
  catch { return failCall('not_found', `编译范围 ${scope} 的 ${path} 读不到`, FILE_HINT, { path }); }
}
function jsonOf(scope: number, path: string, bytes: Uint8Array): unknown {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown; }
  catch { return failCall('invalid_parameters', `编译范围 ${scope} 的 ${path} 不是完整的 UTF-8 JSON`, FILE_HINT, { path }); }
}

const inputsOf = (plan: RunInputs) => ({ run: plan.run, result: plan.result, submission: plan.submission, contract: plan.originals.contract, profile: plan.originals.profile, inventory: plan.originals.inventory });
/** The report files and the workbooks the delivery directory holds, as the files written into it. */
interface Output { name: string; bytes: Uint8Array }

/** A completed set of files, before the booking is settled and the final result is recorded in the index. */
interface PreparedDelivery {
  index: string;
  sha256: string;
  answer: Record<string, unknown> & { files: Record<string, string>; reply: string };
}
const PREPARED = 'output.json';
const outputNames = new Set<string>(['case.xlsx', 'unsuccessful_cases.xlsx', ...WRITTEN_REPORT_FILES]);

function preparedDelivery(value: unknown): PreparedDelivery | null {
  if (!isRecord(value) || typeof value.index !== 'string' || typeof value.sha256 !== 'string' || !isRecord(value.answer) ||
      !isRecord(value.answer.files) || typeof value.answer.reply !== 'string') return null;
  return value as unknown as PreparedDelivery;
}

/** The final directory is recorded with the digest of every file. Its answer must not claim that changed or missing files are still delivered. */
async function confirmFiles(directory: string, summaryDigest: string, files: unknown): Promise<void> {
  if (!isRecord(files) || files[REPORT_FILES.summary] !== summaryDigest) failCall('invalid_parameters', `${directory} 的最终交付记录缺少文件摘要`, '检查编译记录', { path: directory });
  for (const [name, digest] of Object.entries(files)) {
    if (!outputNames.has(name) || typeof digest !== 'string') failCall('invalid_parameters', `${directory} 的最终交付记录含无效的文件名或摘要`, '检查编译记录', { path: directory });
    const path = join(directory, name);
    const bytes = await readFile(path).catch(() => null);
    if (bytes === null || sha256(bytes) !== digest) failCall('invalid_parameters', `${path} 读不到，或与编译记录里登记的最终交付的摘要不同`, '把这份文件恢复成最终交付时的样子', { path });
  }
}

export async function main(argv: string[], readToken: () => Promise<string> = readTokenFromStdin, now: () => Date = () => new Date(), retry?: RetryControl): Promise<number> {
  try {
    const args = options(argv);
    // The index and the final directory are named by the compile (functions/compile-schedule.ts); another name would be a file the compile does not know.
    if (normalize(args.index) !== INDEX) refuse('--index', args.index, `“${INDEX}”`);
    const out = normalize(args.out).replace(/\/+$/, '');
    if (out !== FINAL_DELIVERY) refuse('--out', args.out, `“${FINAL_DELIVERY}”`);
    const openRecord = parsedPlanFile(`创建运行记录 ${basename(args.open)}`, await readSubmittedFileBytes(args.open, 'open'));
    const judge = openedJudge(openRecord);
    const bookings = bookingsToSettle(openedBooking(openRecord), givenBooking(args));
    if (args['release-booking'] !== undefined && !bookings.length) failCall('invalid_parameters', '--release-booking 没有预订可释放：--open 的创建运行记录里没有预订的运行编号（booking）', '--open 写这一轮用的 open-compile.json（pipeline.json 的 open），不手改');
    const origin = parseHubOrigin(args.hub);
    const bearer = await requireBearerToken(readToken);
    const index = await readSchedule(args.open);
    if (index === null) return failCall('invalid_parameters', `${args.open} 记的编译没有分成几个编译范围`, '只有分了编译范围的编译才做最终交付', { path: '--open' });
    // The record names who judged the compile and which booking it ran on: another compile's record would put another compile's judge into this report and settle another compile's booking.
    if (!isRecord(openRecord) || openRecord.plan_run !== index.first) refuse('--open', basename(args.open), '这次编译开始时的创建运行记录（它写的第一个脚本编写运行是编译记录里的第一个）');
    const waiting = index.scopes.find((row) => row.delivery === undefined);
    if (waiting !== undefined) return failCall('invalid_parameters', `第 ${waiting.slot + 1} 个编译范围还没有交付，最终交付要等全部编译范围交付以后再做`, '先做完这个编译范围的交付', { path: `${INDEX} scopes[${waiting.slot}]` });
    const indexDigest = sha256(Buffer.from(JSON.stringify(index)));
    // What is to be released needs its inventory before anything is written. The flow checkpoint and the earlier final receipt
    // both record completed releases, which must not be sent again if the user launches the compile again with a new booking.
    const released = new Set(await releasedBookings(args.state));
    const recorded = index.final?.answer.bookings;
    if (Array.isArray(recorded)) for (const one of recorded) {
      if (isRecord(one) && typeof one.run === 'string' && (one.state === 'released' || one.state === 'released_before')) released.add(one.run);
    }
    const decisions = bookings.length ? decide(bookings, { keep: args['keep-booking'] !== undefined, release: args['release-booking'] !== undefined }, released) : [];
    requireInventories(decisions);
    const finish = async (prepared: PreparedDelivery): Promise<number> => {
      const bookingOutcomes = await carryOut(decisions, (run, inventory) => releaseBooking(hubTools(origin, bearer, RELEASE_TIMEOUT_MS), run, inventory), inventoryOrDefault);
      await recordReleased(args.state, bookingOutcomes.filter(({ settled }) => settled.state === 'released').map(({ settled }) => settled.run)).catch(() => undefined);
      const answer = {
        ...prepared.answer,
        ...(bookingOutcomes.length ? { booking: bookingJson(bookingOutcomes.at(-1)!.settled), bookings: bookingOutcomes.map(({ role, settled }) => ({ role, ...bookingJson(settled) })) } : {}),
        delivery_reply: prepared.answer.reply,
        reply: [prepared.answer.reply, ...bookingLines(bookingOutcomes)].join('\n'),
        message: ['最终交付目录已组好', ...bookingOutcomes.flatMap(({ settled }) => bookingNext(settled))].join('。'),
      };
      await saveSchedule(recordFinal(index, { delivery: FINAL_DELIVERY, sha256: prepared.sha256, answer }));
      await rm(KEPT, { recursive: true, force: true }).catch(() => undefined);
      process.stdout.write(await answerLine(answer, 'delivery') + '\n');
      return SYSEXITS.EX_OK;
    };
    if (index.final !== undefined) {
      const { answer, sha256: digest } = index.final;
      await confirmFiles(index.final.delivery, digest, answer.files);
      const reply = typeof answer.delivery_reply === 'string' ? answer.delivery_reply : answer.reply;
      if (!isRecord(answer.files) || typeof reply !== 'string') failCall('invalid_parameters', '最终交付记录缺少文件摘要或答复', '检查编译记录', { path: INDEX });
      return await finish({ index: indexDigest, sha256: digest, answer: { ...answer, files: answer.files as Record<string, string>, reply } });
    }
    // A stop between the rename and the index update leaves a complete directory, with a record saved for precisely this compile.
    // It can be finished without replacing those files or regenerating anything. An unrelated delivery must never be removed.
    if (await lstat(out).then(() => true, () => false)) {
      const prepared = preparedDelivery(await kept(PREPARED));
      if (prepared === null || prepared.index !== indexDigest) failCall('occupied', `${out} 已经存在，缺少与这次编译对应的交付记录`, '保留已有交付目录', { path: out });
      await confirmFiles(out, prepared.sha256, prepared.answer.files);
      return await finish(prepared);
    }
    const readRetry = downloadRetryControl(args.out, retry);

    // What the Hub says of an executed workbook, and of the plan run that wrote it: read once for each, kept for the next call.
    const dispatches = new Map<string, Dispatch>();
    const settledOf = async (run: string, job: string): Promise<Dispatch> => {
      const key = sha256(Buffer.from(JSON.stringify([run, job])));
      let known = dispatches.get(key);
      if (known === undefined) {
        // Re-read each selected job from the Hub on each merge. A kept local report cannot witness a device pass.
        known = settledDispatch(run, parseRunJobs(hubDocument(await getRetrying(`${origin}/run-export/${run}/jobs`, bearer, retry)), run).filter((entry) => entry.job === job));
        dispatches.set(key, known);
      }
      return known;
    };
    const plans = new Map<string, RunInputs>();
    const planOf = async (run: string): Promise<RunInputs> => {
      let known = plans.get(run);
      if (known === undefined) {
        const name = `plan-${sha256(Buffer.from(run))}.json`;
        const earlier = unpackRunInputs(await kept(name));
        known = earlier !== null && earlier.run.run === run && earlier.submission.run === run && earlier.result.run === run ? earlier : undefined;
        if (known === undefined) {
          known = await fetchRunInputs(origin, bearer, run, readRetry);
          await keep(name, packRunInputs(known));
        }
        plans.set(run, known);
      }
      return known;
    };

    const receipts: ScopeReceipt[] = [], scopes: Array<DeliveredScope | UnwrittenScope> = [], listings: ScopeListing[] = [], verified: VerifiedPart[] = [];
    const delivered = new Map<string, Buffer>();
    for (const row of index.scopes) {
      const scope = row.slot + 1;
      if (row.delivery === null) {
        scopes.push({ scope, cases: row.cases, reasons: row.reasons ?? [], excluded: row.excluded ?? [] });
        listings.push({ scope, cases: row.cases, delivery: null, sha256: null, input_sha256: null, reasons: row.reasons ?? [], excluded: row.excluded ?? [] });
        continue;
      }
      const ref = { scope, directory: scopeDirectory(row.slot), delivery: basename(row.delivery!) };
      const summaryPath = join(row.delivery!, REPORT_FILES.summary), inputPath = join(row.delivery!, REPORT_FILES.input);
      const summaryBytes = await readDelivered(scope, summaryPath);
      // The digest the index recorded when the scope was delivered: another file is not the delivery the scope's result was counted from.
      if (sha256(summaryBytes) !== row.sha256) failCall('invalid_parameters', `编译范围 ${scope} 的 ${summaryPath} 与交付时记下的摘要不同`, FILE_HINT, { path: summaryPath });
      const receipt = readScopeReceipt(jsonOf(scope, summaryPath, summaryBytes), ref);
      // Without the report input the report of the whole cannot be made from this scope: it was delivered without --keep-input.
      if (receipt.input === null) failCall('invalid_parameters', `编译范围 ${scope} 的 ${summaryPath} 没有记下报告输入（交付时没有写 --keep-input yes）`, FILE_HINT, { path: summaryPath });
      const inputBytes = await readDelivered(scope, inputPath);
      if (sha256(inputBytes) !== receipt.input.sha256) failCall('invalid_parameters', `编译范围 ${scope} 的 ${inputPath} 与 ${REPORT_FILES.summary} 记下的摘要不同`, FILE_HINT, { path: inputPath });
      receipts.push(receipt);
      scopes.push({ scope, input: readScopeInput(jsonOf(scope, inputPath, inputBytes), ref), dispatches: receipt.dispatches.length });
      listings.push({ scope, cases: row.cases, delivery: row.delivery!, sha256: row.sha256 ?? null, input_sha256: receipt.input.sha256 });
      for (const part of receipt.parts) {
        const job = await settledOf(part.run, part.job);
        const bytes = await readDelivered(scope, part.path);
        const problems = partProblems(part, job, sha256(bytes));
        if (problems.length) refusePart(part, problems);
        delivered.set(part.path, bytes);
        verified.push({ part, dispatch: job });
      }
    }

    // The pass volume, then the report input with it, then the unsuccessful volume that input names, then the report input again with both files named.
    const recipes = new Map<string, Promise<GenerationInput[]>>();
    const recipesOf = (planRun: string): Promise<GenerationInput[]> => recipes.get(planRun) ?? recipes.set(planRun, planOf(planRun).then((plan) => satisfiedRecipes(inputsOf(plan)))).get(planRun)!;
    const partRecipes: PartRecipes[] = [];
    // One workbook is written as it ran and needs no plan run; the merge of several regenerates each of them from the Hub's plan run (never from the one a delivery.json names).
    if (verified.length > 1) for (const part of verified) partRecipes.push({ verified: part, recipes: await recipesOf(part.dispatch.plan_run) });
    const choice = choosePassVolume(verified, () => planMergedVolume(partRecipes, index.cases));
    const composition = compositionOf(choice);
    const pass = choice.kind === 'single' ? { sha256: choice.part.dispatch.sha256, bytes: delivered.get(choice.part.part.path)! } : choice.kind === 'merged' ? { sha256: choice.merged.sha256, bytes: choice.merged.bytes } : null;
    const merge = (unsuccessful: UnsuccessfulFile | null, artifacts?: string[]) => mergeReportInputs({
      name: basename(out), generatedAt: localMinute(now()), build: index.build, judge, selection: { words: selectionWords(index), cases: index.cases }, scopes, parts: verified.map((part) => part.dispatch),
      files: { pass: pass === null ? null : { sha256: pass.sha256 }, unsuccessful: unsuccessful === null ? null : { sha256: unsuccessful.sha256 } }, ...(artifacts === undefined ? {} : { artifacts }),
      placed: { ...(choice.kind === 'merged' ? { pass: choice.merged.moved } : {}), unsuccessful: unsuccessful?.moved ?? [] }, ...(composition === null ? {} : { composedHead: compositionLines(composition) }),
    });
    const lost = merge(null).assembly.unsuccessful;
    let written: UnsuccessfulFile | null = null;
    if (lost !== null) {
      const sources = lost.items.map((autoid) => ({ autoid, plan_run: lost.sources[autoid].plan_run }));
      const byRun = new Map<string, readonly GenerationInput[]>();
      for (const { plan_run } of sources) if (!byRun.has(plan_run)) byRun.set(plan_run, await recipesOf(plan_run));
      written = planUnsuccessfulVolume(sources, byRun);
    }
    const outputs: Output[] = [...(pass === null ? [] : [{ name: 'case.xlsx', bytes: pass.bytes }]), ...(written === null ? [] : [{ name: 'unsuccessful_cases.xlsx', bytes: written.bytes }])];
    const artifacts = [...outputs.map((output) => output.name), ...WRITTEN_REPORT_FILES];
    const input = merge(written, artifacts);
    outputs.push(
      { name: REPORT_FILES.report, bytes: Buffer.from(deliveryReport(input)) },
      { name: REPORT_FILES.audit, bytes: Buffer.from(auditNotes(input)) },
      { name: REPORT_FILES.unsuccessful, bytes: Buffer.from(unsuccessfulReport(input)) },
      { name: REPORT_FILES.junit, bytes: Buffer.from(junitXmlReport({ ...input, suiteName: input.name, secrets: bearer ? [bearer] : [] })) },
    );
    const summary = finalSummary({ input, judge, generatedAt: now().toISOString(), receipts, scopes: listings, choice, written });
    const summaryBytes = Buffer.from(JSON.stringify(summary, null, 2) + '\n');
    outputs.push({ name: REPORT_FILES.summary, bytes: summaryBytes });

    const absolute = resolve(out);
    const temp = join(KEPT, 'output.tmp'), files: Record<string, string> = {};
    await rm(temp, { recursive: true, force: true });
    await mkdir(temp, { recursive: true, mode: 0o700 });
    try {
      for (const { name, bytes } of outputs) { await writeFile(join(temp, name), bytes, { flag: 'wx', mode: 0o600 }); files[name] = sha256(bytes); }
      if (Object.keys(files).sort().join('\n') !== artifacts.slice().sort().join('\n')) failCall('invalid_parameters', '实际写出的文件与报告清单不一致，最终交付没有留下', '请检查各编译范围的交付后重试');
      const prepared: PreparedDelivery = {
        index: indexDigest, sha256: sha256(summaryBytes),
        answer: {
          out: absolute, totals: input.assembly.totals, progress: summary.progress,
          scope: summary.scope, in_scope_total: summary.in_scope_total, out_of_scope_total: summary.out_of_scope_total,
          files,
          runs: receipts.flatMap((receipt) => receipt.dispatches.map((d) => d.run)),
          added_runs: receipts.flatMap((receipt) => receipt.addedRuns),
          cases: input.assembly.cases.map((c) => ({ autoid: c.autoid, title: input.originals[c.autoid]?.title ?? null, status: c.status, label: STATUS[c.status], ...(c.closing ? { closing: c.closing, closing_label: CLOSING[c.closing] } : {}) })),
          ...(input.clarificationBatch ? { clarification_batch: input.clarificationBatch } : {}),
          hints: [],
          reply: replyText(absolute, Object.keys(files), input.assembly.cases, input),
        },
      };
      await keep(PREPARED, prepared);
      await rename(temp, out);
      return await finish(prepared);
    } catch (error) { await rm(temp, { recursive: true, force: true }); throw error; }
  } catch (error) { process.stderr.write(formatClientCallError(error) + '\n'); return clientErrorExitCode(error); }
}
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
