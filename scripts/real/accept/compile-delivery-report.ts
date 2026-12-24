// How many distinct test cases passed their test execution and were delivered inside a rolling 24 hours, counted from the deliveries of a compile that was cut into
// scopes (编译范围). Owner-run and read-only: it reads the delivery files you name and the Hub's run exports, and writes nothing.
//
//   node scripts/real/accept/compile-delivery-report.ts --hub <MCP URL> --product <pack id> --from <UTC ISO> --until <UTC ISO>
//       [--devices <reviewed JSON file>] [--index <compile-scopes/index.json>]... [<delivery directory>...]      (member token on stdin)
//
// What it reads, and the fields it relies on. The index and the final step are still being built, so these are the shapes of the design, not of one commit.
//   index             compile-scopes/index.json (compile-scopes@1): cases, scopes[].{cases, delivery, sha256} and final.{delivery, sha256}. Paths are relative to the work folder,
//                     the parent of compile-scopes/. A scope without delivery has not been delivered; delivery null means no automated-case Excel was made for it.
//   scope delivery    <scope folder>/delivery-N/delivery.json (case-delivery@1): generated_at, incomplete, cases[].{autoid, status, verdict, disposition, dispatches[], not_executed},
//                     pass_volume = one workbook {file, sha256, run, job, plan_run, items} or {workbooks: [{file, sha256, run, job, plan_run, items}], items}. Each workbook is bound
//                     to the test execution (the verification run and its job) that ran those very bytes. Workbooks of batches that passed apart are put together, in the form of the final delivery.
//   final delivery    delivery-final/delivery.json: the same fields, with pass_volume = {file, sha256, items, composed_of: [{run, job, plan_run, sha256, items, ...}]} for the merged
//                     case.xlsx, which was not executed as a whole, or the one-workbook form of a scope delivery when the compile had one part.
// Everything counted is proved by the Hub, never by the local files alone: the Hub's job for each workbook must be settled, effective and all passed, and carry the end time and the
// executor's evidence. The local clock is not a signed delivery receipt, so a delivery counts only when its own time and the Hub's job end both fall inside the range, and the rolling
// day needs both inside one day. A workbook is one test execution however many deliveries list it: the final delivery lists again the workbooks of the scope deliveries, so each is proved
// once and its delivery time is the earliest delivery that holds it (the final delivery's own time counts only for a workbook that no scope delivery given here holds). --devices is how you say which test environments are physical: a JSON array of {origin, product, operation_definition_sha256, profile_sha256,
// inventory_sha256} (origin includes the port). The executor digest is the one the Hub sealed at dispatch; a declaration never overrides a synthetic profile.
// It prints Chinese lines for a person and exits 1 when something that can be mended was left uncounted (the lines say what and where); a delivery outside the range or a repeat is not one.
import { parseArgs } from 'node:util';
import { basename, dirname, join, resolve } from 'node:path';
import { lstat, readFile } from 'node:fs/promises';
import { z } from 'zod';
import { IsoTime, PackId, RunId, Sha256 } from '../../../contracts/src/common.ts';
import { RUN_HISTORY_MAX_RUNS, RunHistoryExport } from '../../../contracts/src/run.ts';
import { IntegrityError, parseStrictJson, sha256Hex as sha } from '../../../hub/records/api.ts';
import { parseRunJobs, settledDispatch, type Dispatch, type ExportedJob } from '../../../packs/workflow/case-compile/functions/delivery.ts';
import { fetchBytesOnce, KNOWLEDGE_MAX_BYTES, requireBearerToken } from '../../../packs/workflow/case-compile/functions/hub-retry.ts';
import { HubReplyError } from '../../../packs/workflow/case-compile/functions/generated/skills/run-tools/hub-client/index.ts';
import { isRecord, localMinute } from '../../../packs/workflow/case-compile/functions/text.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
export const CATEGORIES = ['operator_declared_device', 'synthetic', 'device_unconfirmed'] as const;
export type Category = typeof CATEGORIES[number];
/** Why a delivery, or one of its workbooks, was not counted. The first six are things you can mend; the last two are the range and a repeat, which are by design. */
export const REASONS = ['index', 'delivery', 'hub', 'binding', 'job_end', 'device', 'outside', 'repeat'] as const;
export type Reason = typeof REASONS[number];
type Failure = Exclude<Reason, 'outside' | 'repeat'>;

/** A check that failed: what the local files or the Hub's records show is not what the delivery says. The reason says which kind of evidence it was. */
class Unproven extends IntegrityError {
  readonly reason: Failure;
  constructor(reason: Failure) { super('交付与测试执行的记录不一致', { code: 'SOURCE_INTEGRITY_UNPROVEN' }); this.reason = reason; }
}
function check(ok: unknown, reason: Failure = 'binding'): asserts ok {
  if (!ok) throw new Unproven(reason);
}
/** A read of the Hub that did not give a usable answer: the status when the Hub answered, none when it could not be reached. */
class HubRead extends Error {
  readonly status: number | null;
  constructor(cause: unknown) { super('Hub 读取失败', { cause }); this.status = cause instanceof HubReplyError ? cause.status : null; }
}

const utc = IsoTime.refine((s) => s.endsWith('Z') && Number.isFinite(Date.parse(s)));
const source = z.string().regex(/^src:[0-9a-f]{64}$/);
const device = z.strictObject({ origin: z.string().min(1), product: PackId, operation_definition_sha256: Sha256, profile_sha256: Sha256, inventory_sha256: Sha256 });
const json = (bytes: Uint8Array) => parseStrictJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sameIds = (a: readonly string[], b: readonly string[]) => same([...a].sort(), [...b].sort());

// ---------------------------------------------------------------------------------------------------------------------------------------------
// What a delivery binds: the executed workbooks
// ---------------------------------------------------------------------------------------------------------------------------------------------

/** One executed workbook of a delivery, bound to the test execution that ran those bytes: the verification run, its job, the plan run it verified, the digest and the cases. */
const part = z.looseObject({
  run: RunId, job: Sha256, plan_run: RunId, sha256: Sha256, items: z.array(z.string().min(1)).min(1), file: z.string().regex(/^case(?:-[1-9][0-9]*)?\.xlsx$/).optional(),
});
export type Part = z.infer<typeof part>;

/**
 * The executed workbooks a pass_volume binds, whatever form the delivery wrote it in. filesHere says whether the workbooks are files of the delivery's own directory:
 * a merged case.xlsx is not an executed workbook, it lists the executed workbooks it was put together from (composed_of), and those files stay in their scopes or in the folders of their merges.
 */
export function bindingsOf(volume: unknown): { parts: Part[]; items: string[]; filesHere: boolean } {
  if (volume === null || volume === undefined) return { parts: [], items: [], filesHere: true };
  check(isRecord(volume) && Array.isArray(volume.items) && volume.items.every((id) => typeof id === 'string'), 'delivery');
  const composed = Array.isArray(volume.composed_of), listed: unknown[] = composed ? volume.composed_of as unknown[] : Array.isArray(volume.workbooks) ? volume.workbooks : [volume];
  return { parts: listed.map((one) => part.parse(one)), items: [...volume.items as string[]], filesHere: !composed };
}

const caseRow = z.looseObject({
  autoid: z.string().min(1), status: z.string(), verdict: z.string(), disposition: z.string(),
  dispatches: z.array(z.looseObject({ run: RunId, job: Sha256, verdict: z.string(), audit: z.unknown().optional() })),
  not_executed: z.array(z.looseObject({ run: RunId, job: Sha256 })).optional(),
});
const deliveryFile = z.looseObject({ schema: z.literal('case-delivery@1'), generated_at: utc, incomplete: z.literal(false), cases: z.array(caseRow), pass_volume: z.unknown() });
export type DeliveryFile = z.infer<typeof deliveryFile>;
/** A finished delivery as the flow wrote it (case-delivery@1, no hints left). */
export const parseDelivery = (value: unknown): DeliveryFile => deliveryFile.parse(value);

/**
 * The delivery hands over exactly the cases it reports as delivered, each from the workbook whose test execution was its last one and passed.
 * Catches: a case in a workbook that the delivery does not report as delivered, or reported as delivered with no workbook; a case whose last test execution is another job
 * or did not pass; a pass volume that lists cases the workbooks do not hold. Any of them would count a case that was not handed over as tested.
 */
export function deliveredParts(report: DeliveryFile, volume: ReturnType<typeof bindingsOf>): Part[] {
  const byId = new Map(report.cases.map((c) => [c.autoid, c]));
  const held = volume.parts.flatMap((p) => p.items);
  check(byId.size === report.cases.length && sameIds(held, volume.items), 'delivery');
  check(sameIds(report.cases.filter((c) => c.status === 'accepted').map((c) => c.autoid), held), 'delivery');
  for (const p of volume.parts) {
    for (const id of p.items) {
      const c = byId.get(id);
      check(c?.status === 'accepted' && c.verdict === 'pass' && c.disposition === 'accepted', 'delivery');
      const last = c.dispatches.at(-1);
      check(last?.job === p.job && last.run === p.run && last.verdict === 'pass' && !last.audit, 'delivery');
      check(!c.not_executed?.some((n) => n.job === p.job || n.run === p.run), 'delivery');
    }
  }
  return volume.parts;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// The index of the scopes
// ---------------------------------------------------------------------------------------------------------------------------------------------

/** Where the flow writes a scope's delivery, relative to the work folder: scope 1 in the folder itself, scope n in compile-scopes/n. */
const DELIVERY_PATH = /^(?:compile-scopes\/[1-9][0-9]*\/)?delivery-[1-9][0-9]*$/;
const scopeIndex = z.looseObject({
  schema: z.literal('compile-scopes@1'),
  cases: z.array(z.string().min(1)),
  scopes: z.array(z.looseObject({ cases: z.array(z.string().min(1)).min(1), delivery: z.string().regex(DELIVERY_PATH).nullable().optional(), sha256: Sha256.nullable().optional() })).min(1),
  final: z.looseObject({ delivery: z.literal('delivery-final'), sha256: Sha256 }).optional(),
});

/** A delivery directory to read, with what the index recorded of it. kind says where it came from; label is what the person is told when it is not counted. */
export type Folder = { directory: string; label: string; kind: 'scope' | 'final' | 'other'; sha256?: string; cases?: readonly string[] };
export type Indexed = { folders: Folder[]; scopes: { total: number; delivered: number; unwritten: number; pending: number } };

/**
 * The deliveries an index names, in scope order and the final one last, with the counts of its scopes. file is where the flow wrote the index. The labels start with whose they are
 * when several indexes are read together (the work folder's name), so that scope 3 of one compile is not taken for scope 3 of another.
 */
export function readIndex(bytes: Uint8Array, file: string, whose = ''): Indexed {
  const path = resolve(file);
  // Catches: another json file given as an index; the paths in it are relative to the work folder that holds compile-scopes/.
  check(basename(path) === 'index.json' && basename(dirname(path)) === 'compile-scopes', 'index');
  const index = scopeIndex.parse(json(bytes)), work = dirname(dirname(path));
  // Catches: an index that lost or doubled a scope (a half-written file, a hand edit): the counts below would read as if the compile were whole.
  check(sameIds(index.scopes.flatMap((s) => s.cases), index.cases) && new Set(index.cases).size === index.cases.length, 'index');
  const folders: Folder[] = [], scopes = { total: index.scopes.length, delivered: 0, unwritten: 0, pending: 0 };
  for (const [i, scope] of index.scopes.entries()) {
    if (scope.delivery === undefined) scopes.pending++;
    else if (scope.delivery === null) scopes.unwritten++;
    else {
      check(typeof scope.sha256 === 'string', 'index');
      scopes.delivered++;
      folders.push({ directory: join(work, scope.delivery), label: whose + '编译范围 ' + (i + 1), kind: 'scope', sha256: scope.sha256, cases: scope.cases });
    }
  }
  if (index.final) folders.push({ directory: join(work, index.final.delivery), label: whose + '最终交付', kind: 'final', sha256: index.final.sha256 });
  return { folders, scopes };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// The Hub's records of a test execution
// ---------------------------------------------------------------------------------------------------------------------------------------------

const controls = { fetch: (url: string | URL | Request, init?: RequestInit) => fetch(url, { ...init, redirect: 'error' }) };
function reader(origin: string, bearer: string) {
  return async (run: string, suffix: string, limit = KNOWLEDGE_MAX_BYTES) => {
    try {
      const reply = await fetchBytesOnce(origin + '/run-export/' + RunId.parse(run) + suffix, bearer, limit, controls);
      // Catches: bytes changed on the way or in the store. The record of a run carries no digest header; everything else the Hub answers with one.
      if (suffix !== '/run') check(reply.digest && reply.digest === sha(reply.bytes));
      return reply.bytes;
    } catch (error) { throw error instanceof IntegrityError ? error : new HubRead(error); }
  };
}
type Read = ReturnType<typeof reader>;

const run = z.looseObject({ run: RunId, started_at: utc, product: PackId, build: z.string().nullable().optional(), sources: z.array(z.looseObject({ slot: z.string().optional(), reference: z.string() })) });
type Run = z.infer<typeof run>;
function ref(r: Run, slot: string) {
  const entries = r.sources.filter((s) => s.slot === slot);
  // Catches: a run that binds two sources to one slot, where it is not known which profile or inventory the test execution ran on.
  check(entries.length === 1);
  return source.parse(entries[0].reference);
}

export type TimedJob = ExportedJob & { ended_at: string | null | undefined };
const timedJobs = z.object({ run: RunId, schema: z.literal('run-jobs@2'), jobs: z.array(z.looseObject({ job: Sha256, ended_at: utc.nullable() })) });
/** The jobs of a run with the end time the Hub recorded for each, from the timed list (run-jobs@2). */
export function timedJobsOf(value: unknown, id: string): TimedJob[] {
  const payload = timedJobs.parse(value);
  // run-jobs@2 keeps every field of the plain list, so the shared reader checks them; the end times are read from the same entries by position.
  const common = parseRunJobs({ ...payload, schema: 'run-jobs@1' }, id);
  return common.map((job, i) => ({ ...job, ended_at: payload.jobs[i].ended_at }));
}

async function readJobs(read: Read, id: string): Promise<TimedJob[]> {
  let bytes: Uint8Array;
  try { bytes = await read(id, '/jobs?version=2'); }
  catch (error) {
    // A Hub without the timed list answers 404 to this query, as it does to a run the caller may not read: the plain list is read next, and a refusal shows there.
    // Its jobs have no end time: ended_at is undefined.
    if (!(error instanceof HubRead && error.status === 404)) throw error;
    return parseRunJobs(json(await read(id, '/jobs')), id).map((job) => ({ ...job, ended_at: undefined }));
  }
  return timedJobsOf(json(bytes), id);
}

/**
 * The end of a job from the bounded history of its plan run, for a Hub that does not give it in the job list. The entry must be this very run and job.
 * Catches: the end time of another verification run of the same mind map (the history lists every run of that subject, newest first), which would move a pass to the wrong day.
 */
export function endedFromHistory(history: RunHistoryExport, p: Pick<Part, 'run' | 'job'>, started: string, build: string | null, rows: ReadonlyArray<{ item: string; verdict: string }>): string | null {
  const found = history.runs.find((h) => h.run === p.run && h.started_at === started && h.build === build);
  const job = found?.jobs.find((j) => j.job === p.job && j.outcome === 'effective');
  return job && same(job.rows, rows) ? job.ended_at : null;
}

/** What the executor reported for the job: the digest of its operation definition (which test environment ran it), once the Hub has found the identity certified, matched and consistent. */
async function deviceEvidence(read: Read, p: Part, job: TimedJob) {
  // Catches: a test execution with no result projection or device return stored, which cannot show on what it ran.
  check(job.result !== null && job.device_return !== null, 'device');
  const result = source.parse(job.result).slice(4), returned = source.parse(job.device_return).slice(4);
  const bytes = await read(p.run, '/sources/' + result);
  check(sha(bytes) === result, 'device');
  const evidence = z.object({
    job: Sha256, sha256: Sha256, ownership: z.object({ certified: z.literal(true), matched: z.literal(true), consistent: z.literal(true) }),
    executor_declarations: z.object({ operation_definition_sha256: Sha256 }), rows: z.array(z.object({ item: z.string(), verdict: z.literal('pass') })),
  }).safeParse(json(bytes));
  // Catches: evidence of another job or workbook, an identity the Hub did not certify, or a row that did not pass.
  check(evidence.success && evidence.data.job === p.job && evidence.data.sha256 === p.sha256 && same(evidence.data.rows.map((r) => r.item), p.items), 'device');
  check(sha(await read(p.run, '/sources/' + returned)) === returned, 'device');
  return evidence.data.executor_declarations.operation_definition_sha256;
}

export type Verified = { ended: number; category: Category; items: string[] };

/** The classification that decides which count a pass belongs to: a synthetic profile is never a device, whatever is declared. */
export function categoryOf(synthetic: boolean, declared: boolean): Category {
  return synthetic ? 'synthetic' : declared ? 'operator_declared_device' : 'device_unconfirmed';
}

type Context = {
  origin: string; product: string; read: Read; devices: Array<z.infer<typeof device>>;
  histories: Map<string, RunHistoryExport | null>; profiles: Map<string, boolean>; legacy: { reads: number; bounded: number };
};

/**
 * One executed workbook against the Hub: its test execution is settled, effective and passed in every row, it ran those bytes of those cases, and the Hub has its end time and the
 * executor's evidence.
 */
async function verifiedPart(ctx: Context, p: Part): Promise<Verified> {
  const exported = z.object({ schema: z.literal('run-export@1'), run: z.record(z.string(), z.unknown()) }).parse(json(await ctx.read(p.run, '/run'))).run;
  const current = run.parse(exported);
  // Catches: counting the test executions of another product than the one asked for.
  check(current.product === ctx.product);
  const jobs = (await readJobs(ctx.read, p.run)).filter((job) => job.verification_run === p.run);
  const job = jobs.at(-1);
  // Catches: a delivery that binds its workbook to a job that is not the Hub's last job of that run, or that ran other bytes or other cases than the delivery lists.
  check(job && job.job === p.job && job.plan_run === p.plan_run && job.sha256 === p.sha256 && same(job.items, p.items));
  // Catches: a job that is still running, frozen or not effective, or whose rows did not all pass and resolve: the delivery would count a pass the Hub does not have.
  check(job.ended === 'done' && job.outcome === 'effective' && !job.frozen);
  const dispatch: Dispatch = settledDispatch(p.run, jobs);
  check(dispatch.job === p.job && dispatch.rows.every((row) => row.verdict === 'pass' && !row.not_executed && !row.audit && row.report_check?.resolved === true && row.report_check.mapped_verdict === 'pass'));
  let endTime = job.ended_at;
  if (endTime === undefined) {
    // An older Hub: the end comes from the history of the plan run, which holds at most the newest runs of the mind map and says when it holds fewer than there are.
    ctx.legacy.reads++;
    if (!ctx.histories.has(p.plan_run)) {
      try {
        const previous = RunHistoryExport.parse(json(await ctx.read(p.plan_run, '/history')));
        if (!previous.complete || previous.runs.length >= previous.limit) ctx.legacy.bounded++;
        ctx.histories.set(p.plan_run, previous);
      } catch { ctx.histories.set(p.plan_run, null); }
    }
    const history = ctx.histories.get(p.plan_run);
    endTime = history ? endedFromHistory(history, p, current.started_at, current.build ?? null, dispatch.rows.map((r) => ({ item: r.item, verdict: r.verdict }))) : null;
  }
  check(endTime, 'job_end');
  const ended = Date.parse(endTime);
  // Catches: an end time that cannot belong to this job, because it is before its run started.
  check(ended >= Date.parse(current.started_at), 'job_end');
  const executor = await deviceEvidence(ctx.read, p, job);
  const profile = ref(current, 'profile').slice(4);
  if (!ctx.profiles.has(profile)) {
    const bytes = await ctx.read(p.run, '/sources/' + profile);
    check(sha(bytes) === profile, 'device');
    ctx.profiles.set(profile, z.looseObject({ synthetic: z.boolean() }).parse(json(bytes)).synthetic);
  }
  const declared = ctx.devices.some((d) => d.origin === ctx.origin && d.product === ctx.product && d.operation_definition_sha256 === executor && d.profile_sha256 === profile && d.inventory_sha256 === ref(current, 'inventory').slice(4));
  return { ended, category: categoryOf(ctx.profiles.get(profile)!, declared), items: [...dispatch.items] };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// The count
// ---------------------------------------------------------------------------------------------------------------------------------------------

export type TimedVolume = { items: string[]; ended: number; delivered: number };

/**
 * Sweep the possible starts of a rolling day inside the half-open UTC interval [from, until). A workbook counts for a start s when the end of its job and its delivery both lie in
 * [s, s + one day), that is delivered - one day < s <= ended. Several workbooks may hold the same case: it counts once. The best start is the first one that reaches the maximum.
 */
export function maximumInDay(from: number, until: number, volumes: readonly TimedVolume[]) {
  check(Number.isSafeInteger(from) && Number.isSafeInteger(until) && from < until);
  const boundaries: Array<{ at: number; volume: TimedVolume; delta: number }> = [];
  const lastStart = Math.max(from, until - DAY_MS);
  for (const volume of volumes) {
    const { ended, delivered } = volume;
    check(Number.isSafeInteger(ended) && Number.isSafeInteger(delivered) && ended <= delivered);
    if (ended < from || delivered >= until) continue;
    const first = Math.max(from, delivered - DAY_MS + 1);
    if (first > lastStart || first > ended) continue;
    boundaries.push({ at: first, volume, delta: 1 });
    if (ended < lastStart) boundaries.push({ at: ended + 1, volume, delta: -1 });
  }
  boundaries.sort((a, b) => a.at - b.at);
  const active = new Map<string, number>();
  let maximum = 0, start = from;
  for (let i = 0; i < boundaries.length;) {
    const at = boundaries[i].at;
    do {
      const { volume, delta } = boundaries[i++];
      for (const id of volume.items) {
        const n = (active.get(id) ?? 0) + delta;
        if (n) active.set(id, n);
        else active.delete(id);
      }
    } while (i < boundaries.length && boundaries[i].at === at);
    if (active.size > maximum) { maximum = active.size; start = at; }
  }
  return {
    unique_cases: maximum,
    from_inclusive_utc: maximum ? new Date(start).toISOString() : null,
    until_exclusive_utc: maximum ? new Date(Math.min(start + DAY_MS, until)).toISOString() : null,
  };
}
export type Day = ReturnType<typeof maximumInDay>;

/** A workbook whose test execution passed and was proved by the Hub, with the earliest delivery that held it. */
export type Pass = TimedVolume & { category: Category };

/**
 * What the passes add up to inside [from, until): per category the distinct cases over the whole range, and the best rolling day. A pass counts when the end of its job and its
 * delivery both lie in the range and the job did not end after the delivery.
 */
export function countedCases(from: number, until: number, passes: readonly Pass[]): Record<Category, { total: number; day: Day }> {
  const inRange = (ms: number) => ms >= from && ms < until;
  return Object.fromEntries(CATEGORIES.map((category) => {
    const own = passes.filter((p) => p.category === category && inRange(p.ended) && inRange(p.delivered) && p.ended <= p.delivered);
    return [category, { total: new Set(own.flatMap((p) => p.items)).size, day: maximumInDay(from, until, own) }];
  })) as Record<Category, { total: number; day: Day }>;
}

export type Report = {
  from: number; until: number;
  /** The delivery files that were read: those of scopes, the final ones, and the directories given by themselves. */
  read: { scope: number; final: number; other: number };
  /** The scopes of the indexes given, by what became of them; null when no index was given. */
  scopes: { total: number; delivered: number; unwritten: number; pending: number } | null;
  /** The cases that passed and were delivered, by category: distinct inside the range, and the best rolling day. */
  cases: Record<Category, { total: number; day: Day }>;
  /** The cases of the final deliveries' case.xlsx, and how many of them have a passed test execution that the Hub confirmed; null when no final delivery was read. */
  final: { cases: number; confirmed: number } | null;
  /** Where each kind of delivery that was not counted came from: a scope number, "最终交付", or the directory or index as it was given. */
  not_counted: Record<Reason, string[]>;
  /** The Hub refused the token: the deliveries after the refusal were not read. */
  token_refused: boolean;
  /** Test executions whose end time came from the history of an older Hub, and how many of those histories held fewer runs than there are. */
  legacy: { reads: number; bounded: number };
};

export type Inputs = { hub: string; product: string; from: string; until: string; devices?: string; directories: string[]; indexes?: string[] };

async function localFile(path: string) {
  const stat = await lstat(path);
  check(stat.isFile() && stat.size <= KNOWLEDGE_MAX_BYTES, 'delivery');
  return readFile(path);
}

/** The origin of the Hub address: http or https, no account, query or anchor, and the path of the MCP endpoint or none. */
export function hubOrigin(hub: string): string {
  let url: URL;
  try { url = new URL(hub); } catch { return refusal('--hub', hub, 'Hub 的 MCP 地址，如 http://192.0.2.10:8787/mcp'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || !['/', '/mcp'].includes(url.pathname)) refusal('--hub', url.origin + url.pathname, '不带账号、查询和锚点的 http 或 https 地址，路径是 / 或 /mcp');
  return url.origin;
}

export async function reportDeliveries(input: Inputs, bearer: string): Promise<Report> {
  const { product, directories } = input;
  const origin = hubOrigin(input.hub);
  const from = Date.parse(utc.parse(input.from)), until = Date.parse(utc.parse(input.until));
  check(from < until && PackId.parse(product) && (directories.length || input.indexes?.length), 'index');
  const inRange = (ms: number) => ms >= from && ms < until;
  let devices: Context['devices'] = [];
  if (input.devices) {
    try { devices = z.array(device).parse(json(await localFile(input.devices))); }
    catch { refusal('--devices', input.devices, '一个 JSON 文件，内容是 {origin, product, operation_definition_sha256, profile_sha256, inventory_sha256} 的数组'); }
  }
  const ctx: Context = { origin, product, read: reader(origin, bearer), devices, histories: new Map(), profiles: new Map(), legacy: { reads: 0, bounded: 0 } };
  const notCounted = Object.fromEntries(REASONS.map((r) => [r, [] as string[]])) as Record<Reason, string[]>;
  const refuse = (reason: Reason, label: string) => { if (!notCounted[reason].includes(label)) notCounted[reason].push(label); };
  const files = { scope: 0, final: 0, other: 0 };
  const scopes = { total: 0, delivered: 0, unwritten: 0, pending: 0 };
  const folders: Folder[] = [];
  let indexesRead = 0;
  for (const file of input.indexes ?? []) {
    try {
      const indexed = readIndex(await localFile(file), file, (input.indexes?.length ?? 0) > 1 ? basename(dirname(dirname(resolve(file)))) + ' ' : '');
      folders.push(...indexed.folders);
      for (const key of Object.keys(scopes) as Array<keyof typeof scopes>) scopes[key] += indexed.scopes[key];
      indexesRead++;
    } catch { refuse('index', file); }
  }
  folders.push(...directories.map((directory): Folder => ({ directory, label: directory, kind: 'other' })));
  // One entry per test execution: a workbook is bound in its scope's delivery and again in the final one, and is proved once. Its delivery time is the earliest.
  const attempts = new Map<string, { verified: Verified | Failure; delivered: number }>();
  const finals = { cases: 0, confirmed: 0, read: false };
  let tokenRefused = false;
  for (const folder of folders) {
    let delivery: { at: number; parts: Part[]; items: string[] } | 'repeat';
    try {
      check((await lstat(folder.directory)).isDirectory(), 'delivery');
      const bytes = await localFile(join(folder.directory, 'delivery.json'));
      // Catches: a delivery.json edited after the flow recorded the scope as delivered with this digest, which is no longer the delivery that was counted.
      if (folder.sha256 !== undefined) check(sha(bytes) === folder.sha256, 'delivery');
      const value = json(bytes);
      check(isRecord(value) && value.schema === 'case-delivery@1', 'delivery');
      if ('repeats' in value) delivery = 'repeat';
      else {
        const report = parseDelivery(value), volume = bindingsOf(report.pass_volume), parts = deliveredParts(report, volume);
        // Catches: a delivery directory of other cases given in place of the scope's.
        if (folder.cases) check(sameIds(report.cases.map((c) => c.autoid), folder.cases), 'delivery');
        // Catches: a delivered workbook edited after delivery, which is no longer the file the test execution ran.
        if (volume.filesHere) for (const p of parts) check(p.file !== undefined && sha(await localFile(join(folder.directory, p.file))) === p.sha256, 'delivery');
        delivery = { at: Date.parse(report.generated_at), parts, items: volume.items };
      }
    } catch { refuse('delivery', folder.label); continue; }
    files[folder.kind]++;
    // A repeat re-assembles an earlier delivery's device result and holds no test execution of its own: the earlier delivery counts it, and is the one to give.
    if (delivery === 'repeat') { refuse('repeat', folder.label); continue; }
    if (!inRange(delivery.at)) { refuse('outside', folder.label); continue; }
    const confirmed = new Set<string>();
    for (const p of delivery.parts) {
      const key = JSON.stringify([p.job, p.run, p.sha256]);
      let known = attempts.get(key);
      if (!known) {
        try { known = { verified: await verifiedPart(ctx, p), delivered: Infinity }; }
        catch (error) {
          known = { verified: error instanceof Unproven ? error.reason : error instanceof HubRead ? 'hub' : 'binding', delivered: Infinity };
          if (error instanceof HubRead && error.status === 401) tokenRefused = true;
        }
        attempts.set(key, known);
      }
      if (typeof known.verified === 'string') { refuse(known.verified, folder.label); continue; }
      // Catches: a delivery that binds a workbook to a job whose cases are not the ones it lists.
      if (!sameIds(known.verified.items, p.items)) { refuse('binding', folder.label); continue; }
      // A job that the Hub says ended after the delivery was made cannot be in it.
      if (known.verified.ended > delivery.at) { refuse('job_end', folder.label); continue; }
      known.delivered = Math.min(known.delivered, delivery.at);
      for (const id of p.items) confirmed.add(id);
      if (!inRange(known.verified.ended)) refuse('outside', folder.label);
    }
    if (folder.kind === 'final') { finals.read = true; finals.cases += delivery.items.length; finals.confirmed += delivery.items.filter((id) => confirmed.has(id)).length; }
    if (tokenRefused) break;
  }
  const passes = [...attempts.values()].flatMap((known) => typeof known.verified === 'string' || known.delivered === Infinity ? [] : [{ ...known.verified, delivered: known.delivered }]);
  return {
    from, until, read: files, scopes: indexesRead ? scopes : null, token_refused: tokenRefused, legacy: ctx.legacy, not_counted: notCounted,
    cases: countedCases(from, until, passes), final: finals.read ? { cases: finals.cases, confirmed: finals.confirmed } : null,
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// What the person reads
// ---------------------------------------------------------------------------------------------------------------------------------------------

const CATEGORY_NAMES: Record<Category, string> = { operator_declared_device: '实机', synthetic: '合成测试环境', device_unconfirmed: '未确认是否实机' };
const REASON_TEXT: Record<Reason, string> = {
  index: '索引文件读不了，或内容不对',
  delivery: '交付文件缺失、被改动，或不是做完的交付',
  hub: 'Hub 读不到测试执行的记录',
  binding: '交付写的测试执行与 Hub 的记录对不上',
  job_end: 'Hub 没有给出可用的测试执行结束时间',
  device: '测试执行的设备记录读不到，或没有通过检查',
  outside: '不在统计时间内',
  repeat: '是沿用更早一次测试执行的重复交付',
};

/** Whether something was left uncounted that the person can mend; a range or a repeat is by design and is not one. */
export const leftOut = (report: Report): boolean => report.token_refused || (['index', 'delivery', 'hub', 'binding', 'job_end', 'device'] as const).some((reason) => report.not_counted[reason].length > 0);

/** The report as lines of Chinese text. minute gives a time as the person's local time to the minute; zone names that time zone once. */
export function reportLines(report: Report, minute: (ms: number) => string, zone: string): string[] {
  const at = (iso: string | null) => minute(Date.parse(iso!));
  const lines = ['滚动 24 小时内测试执行通过并已交付的不同测试用例，最多：'];
  for (const category of CATEGORIES) {
    const { total, day } = report.cases[category];
    if (category !== 'operator_declared_device' && total === 0) continue;
    lines.push(`  ${CATEGORY_NAMES[category]} ${day.unique_cases} 条${day.unique_cases ? `（${at(day.from_inclusive_utc)} 至 ${at(day.until_exclusive_utc)}）` : ''}；统计时间内共 ${total} 条`);
  }
  lines.push(`统计时间 ${minute(report.from)} 至 ${minute(report.until)}（不含）。时间是本机时间，${zone}。`);
  const kinds = [['编译范围', report.read.scope], ['最终交付', report.read.final], ['单独给出的目录', report.read.other]] as const;
  lines.push(`读了 ${report.read.scope + report.read.final + report.read.other} 份交付：${kinds.filter(([, n]) => n).map(([name, n]) => `${name} ${n} 份`).join('，') || '没有'}。`);
  if (report.scopes) lines.push(`编译范围共 ${report.scopes.total} 个：有交付 ${report.scopes.delivered} 个${report.scopes.unwritten ? `，没有生成自动化用例 Excel ${report.scopes.unwritten} 个` : ''}${report.scopes.pending ? `，还没做完 ${report.scopes.pending} 个` : ''}。`);
  if (report.final) lines.push(`最终交付的自动化用例 Excel 有 ${report.final.cases} 条测试用例，其中 ${report.final.confirmed} 条在 Hub 里有通过的测试执行。`);
  if (report.token_refused) lines.push('Hub 拒绝了这个令牌，后面的交付没有读。');
  if (report.legacy.bounded && report.not_counted.job_end.length) lines.push(`这个 Hub 不给单个测试执行的结束时间，结束时间取自它的历史，历史最多含最近 ${RUN_HISTORY_MAX_RUNS} 次测试执行。`);
  for (const reason of REASONS) if (report.not_counted[reason].length) lines.push(`没有计入（${REASON_TEXT[reason]}）：${report.not_counted[reason].join('、')}`);
  return lines;
}

const zoneName = (ms: number) => {
  const offset = -new Date(ms).getTimezoneOffset(), hours = Math.floor(Math.abs(offset) / 60), minutes = Math.abs(offset) % 60;
  return 'UTC' + (offset < 0 ? '-' : '+') + hours + (minutes ? ':' + String(minutes).padStart(2, '0') : '');
};

/** A refused parameter, with its position, the value received and what is allowed. */
function refusal(position: string, received: unknown, allowed: string): never {
  throw new RangeError(`参数无效：${position} ${received === undefined ? '没有给出' : '收到“' + String(received) + '”'}，应是${allowed}。`);
}

const OPTIONS = { hub: { type: 'string' }, product: { type: 'string' }, from: { type: 'string' }, until: { type: 'string' }, devices: { type: 'string' }, index: { type: 'string', multiple: true } } as const;

async function main() {
  let parsed: ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>;
  try { parsed = parseArgs({ options: OPTIONS, allowPositionals: true }); }
  catch { return refusal('命令行', process.argv.slice(2).join(' '), '只含 --hub、--product、--from、--until、--devices、--index 这几个选项，每个选项后面带一个值'); }
  const { values, positionals } = parsed;
  const { hub, product, from, until, devices, index: indexes } = values;
  if (!hub || !/^https?:\/\//.test(hub)) refusal('--hub', hub, 'Hub 的 MCP 地址，如 http://192.0.2.10:8787/mcp');
  if (!product || !PackId.safeParse(product).success) refusal('--product', product, '产品包的编号，小写字母、数字和连字符，如 famx');
  for (const [name, value] of [['--from', from], ['--until', until]] as const) if (!value || !utc.safeParse(value).success) refusal(name, value, '以 Z 结尾的 UTC 时间，如 2026-12-20T00:00:00Z');
  if (Date.parse(from!) >= Date.parse(until!)) refusal('--until', until, '晚于 --from 的 UTC 时间');
  if (!positionals.length && !indexes?.length) refusal('--index 或交付目录', undefined, '至少一个 compile-scopes/index.json，或一个交付目录');
  let bearer: string;
  try { bearer = await requireBearerToken(); }
  catch { refusal('标准输入', undefined, '令牌：8 到 4096 个可见 ASCII 字符，不含空白和换行'); }
  const report = await reportDeliveries({ hub, product, from: from!, until: until!, devices, directories: positionals, indexes }, bearer);
  console.log(reportLines(report, (ms) => localMinute(new Date(ms)), zoneName(report.from)).join('\n'));
  if (leftOut(report)) process.exitCode = 1;
}
if (import.meta.main) main().catch((error) => { console.error(error instanceof RangeError ? error.message : '无法完成统计：Hub 地址、产品、UTC 时间范围或交付目录有一项读不了或不合格。'); process.exitCode = 1; });
