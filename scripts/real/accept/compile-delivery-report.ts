// node scripts/real/accept/compile-delivery-report.ts --hub <MCP URL> --product <pack id> --from <UTC ISO> --until <UTC ISO>
//     [--devices <reviewed JSON file>] [--index <compile-scopes/index.json>]... [<delivery directory>...]   (member token on stdin)
// Only the supplied deliveries are examined. Both the local delivery time and the Hub's job end must be in [from, until).
// Whole-range counts can span days. maximum_in_24h also requires the two timestamps to fit in one rolling day.
// The local clock is not a signed delivery receipt. A deployment owner independently identifies physical beds in --devices:
// a JSON array of {origin, product, operation_definition_sha256, profile_sha256, inventory_sha256}. Origin includes the port.
// The executor digest is the resolved one sealed at dispatch. A declaration alone never overrides a synthetic profile.
import { parseArgs } from 'node:util';
import { basename, dirname, join, resolve } from 'node:path';
import { lstat, readFile } from 'node:fs/promises';
import { z } from 'zod';
import { IsoTime, PackId, RunId, Sha256 } from '../../../contracts/src/common.ts';
import { RunHistoryExport } from '../../../contracts/src/run.ts';
import { IntegrityError, parseStrictJson, sha256Hex as sha } from '../../../hub/records/api.ts';
import { bindWorkbooks } from '../../../packs/workflow/case-compile/functions/delivery-workbooks.ts';
import { parseRunJobs, settledDispatch, type Dispatch } from '../../../packs/workflow/case-compile/functions/delivery.ts';
import { fetchRunInputs } from '../../../packs/workflow/case-compile/functions/fetch-run.ts';
import { satisfiedRecipes } from '../../../packs/workflow/case-compile/functions/generate-workbook.ts';
import { fetchBytesOnce, KNOWLEDGE_MAX_BYTES, MAX_BYTES, requireBearerToken, type RetryControl } from '../../../packs/workflow/case-compile/functions/hub-retry.ts';
import { HubReplyError } from '../../../packs/workflow/case-compile/functions/generated/skills/run-tools/hub-client/index.ts';
import { isRecord } from '../../../packs/workflow/case-compile/functions/text.ts';

const utc = IsoTime.refine(s => s.endsWith('Z') && Number.isFinite(Date.parse(s)));
const source = z.string().regex(/^src:[0-9a-f]{64}$/);
const device = z.strictObject({
  origin: z.string().min(1), product: PackId, operation_definition_sha256: Sha256, profile_sha256: Sha256, inventory_sha256: Sha256,
});
const binding = z.object({ run: RunId, job: Sha256, plan_run: RunId, items: z.array(z.string().min(1)).min(1), sha256: Sha256 });
const volume = binding.extend({
  file: z.string().regex(/^case(?:-[1-9]\d*)?\.xlsx$/), batch: z.number().int().positive().optional(),
  dispatched: z.literal(true).optional(), runs: z.never().optional(),
});
const delivery = z.object({
  schema: z.literal('case-delivery@1'), generated_at: utc, generator: z.string(), build: z.string(), incomplete: z.literal(false), hints: z.array(z.unknown()).length(0),
  dispatches: z.array(binding), unsent_runs: z.array(binding).default([]), pass_volume: volume, pass_volumes: z.array(volume).min(2).optional(),
  totals: z.object({ cases: z.number().int(), accepted: z.number().int() }),
  cases: z.array(z.object({
    autoid: z.string().min(1), status: z.string(), verdict: z.string(), disposition: z.string(),
    dispatches: z.array(z.object({ run: RunId, job: Sha256, verdict: z.string(), audit: z.unknown().optional() })),
    not_executed: z.array(z.object({ run: RunId, job: Sha256 })).optional(),
  })),
});
type Delivery = z.infer<typeof delivery>;
type Volume = z.infer<typeof volume>;
const run = z.object({
  run: RunId, started_at: utc, product: PackId, build: z.string().min(1), pack: z.string(), pack_digest: Sha256, root: Sha256,
  items: z.array(z.object({ location: z.string(), fields: z.object({ autoid: z.string() }) })),
  sources: z.array(z.object({ slot: z.string().optional(), reference: z.string() })),
});
type Run = z.infer<typeof run>;
const json = (bytes: Uint8Array) => parseStrictJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sameIds = (a: string[], b: string[]) => same([...a].sort(), [...b].sort());
function check(ok: unknown): asserts ok {
  if (!ok) throw new IntegrityError('交付与上机证据不一致', { code: 'SOURCE_INTEGRITY_UNPROVEN' });
}
function ref(r: Run, slot: string) {
  const entries = r.sources.filter(s => s.slot === slot);
  check(entries.length === 1);
  return source.parse(entries[0].reference);
}
async function localFile(path: string) {
  const stat = await lstat(path);
  check(stat.isFile() && stat.size <= MAX_BYTES);
  return readFile(path);
}
const controls: RetryControl = { sourceCacheDirectory: false, maxWaitMs: 0, fetch: (url, init) => fetch(url, { ...init, redirect: 'error' }) };
function reader(origin: string, bearer: string) {
  return async (id: string, suffix: string, limit = MAX_BYTES) => {
    const reply = await fetchBytesOnce(origin + '/run-export/' + RunId.parse(id) + suffix, bearer, limit, controls);
    if (suffix !== '/run') check(reply.digest && reply.digest === sha(reply.bytes));
    return reply.bytes;
  };
}
type Read = ReturnType<typeof reader>;

const ids = z.array(z.string().min(1));
const delivered = z.object({ cases: ids.min(1), delivery: z.string().regex(/^delivery-[1-9]\d*$/), sha256: Sha256, plan_run: RunId, recompose_run: RunId });
const scopes = z.object({
  schema: z.literal('compile-scopes@1'), source, product: z.string().min(1), build: z.string().min(1), complete: z.boolean(), cases: ids, excluded: ids,
  scopes: z.array(z.union([delivered, z.object({ cases: ids.min(1), delivery: z.null(), sha256: z.null(), unwritten: z.literal(true) }),
    z.object({ cases: ids.min(1), delivery: z.never().optional() })])),
});
type Scope = z.infer<typeof delivered> & { source: string; product: string; build: string };
type InputFolder = { directory: string; scope?: Scope };
async function readIndex(file: string) {
  const path = resolve(file);
  check(basename(path) === 'index.json' && basename(dirname(path)) === 'compile-scopes');
  const bytes = await localFile(path), index = scopes.parse(json(bytes));
  check(new Set([...index.cases, ...index.excluded]).size === index.cases.length + index.excluded.length);
  check(sameIds(index.scopes.flatMap(s => s.cases), index.cases));
  const folders: InputFolder[] = [];
  let unwritten = 0, pending = 0;
  for (const s of index.scopes) {
    if (s.delivery === null) unwritten += s.cases.length;
    else if (s.delivery === undefined) pending += s.cases.length;
    else folders.push({ directory: join(dirname(dirname(path)), s.delivery), scope: { ...s, product: index.product, build: index.build, source: index.source } });
  }
  check(!index.complete || !pending);
  return { folders, summary: { index_sha256: sha(bytes), complete: index.complete, selected: index.cases.length, excluded: index.excluded.length, unwritten, pending } };
}

async function checkScope(read: Read, scope: Scope, plan: Run) {
  const current = json(await read(scope.plan_run, '/run')), recompose = json(await read(scope.recompose_run, '/run'));
  check(isRecord(current) && current.schema === 'run-export@1' && isRecord(current.run) && isRecord(recompose) && recompose.schema === 'run-export@1');
  const last = run.parse(current.run);
  check(last.run === scope.plan_run && last.product === plan.product && last.build === plan.build && last.root === plan.root);
  check(scope.source === ref(plan, 'subject') && scope.source === ref(last, 'subject') && scope.build === plan.build);
  check(scope.product === last.product || (Array.isArray(current.run.target_basis) && current.run.target_basis.some(c => {
    const data = c?.statement?.data;
    return data?.field === 'product' && data.value === plan.product && Array.isArray(data.names) && data.names.includes(scope.product);
  })));
  check(isRecord(recompose.run) && recompose.run.run === scope.recompose_run && typeof recompose.run_reference === 'string');
  for (const r of [plan, last]) check(r.sources.some(s => s.slot === 'recomposition_run' && s.reference === recompose.run_reference));
  const frozen = isRecord(current.run.parameters) ? current.run.parameters.scope : null;
  check(isRecord(frozen) && sameIds(ids.parse(frozen.cases), scope.cases));
}

// The product's case index identifies the actual node and the exact mind map bytes. Names and paths are not module evidence.
export function moduleDigests(plan: Run, bytes: Uint8Array) {
  const [first, ...lines] = new TextDecoder('utf-8', { fatal: true }).decode(bytes).trimEnd().split('\n');
  const header = parseStrictJson(first);
  check(isRecord(header) && header.schema === 'run-knowledge@1' && header.run === plan.run && header.root === plan.root && header.nodes === lines.length);
  const wanted = new Map(plan.items.map(item => [item.location, item.fields.autoid]));
  const subject = ref(plan, 'subject').slice(4);
  const found = new Map<string, string | null>();
  let count = 0;
  for (const line of lines) {
    const node = parseStrictJson(line);
    check(isRecord(node) && Array.isArray(node.entries));
    count += node.entries.length;
    for (const entry of node.entries) {
      if (!isRecord(entry) || entry.kind !== 'case' || !isRecord(entry.data)) continue;
      const { autoid, case_location, source_sha256, module } = entry.data;
      if (typeof autoid !== 'string' || typeof case_location !== 'string' || wanted.get(case_location) !== autoid || source_sha256 !== subject) continue;
      const digest = typeof module === 'string' && module.trim() ? sha(module) : null;
      found.set(autoid, found.has(autoid) && found.get(autoid) !== digest ? null : digest);
    }
  }
  check(header.entries === count);
  return found;
}

function checkedVolumes(report: Delivery) {
  const volumes = report.pass_volumes ?? [report.pass_volume];
  check(same(volumes.at(-1), report.pass_volume));
  const byId = new Map(report.cases.map(c => [c.autoid, c]));
  const ids = volumes.flatMap(v => v.items);
  check(byId.size === report.cases.length && report.totals.cases === byId.size && new Set(ids).size === ids.length);
  check(report.totals.accepted === ids.length && report.cases.filter(c => c.status === 'accepted').length === ids.length);
  check(new Set(volumes.map(v => v.file)).size === volumes.length);
  for (const v of volumes) {
    check(v.plan_run === report.pass_volume.plan_run && report.dispatches.filter(d => same(d, binding.parse(v))).length === 1);
    for (const id of v.items) {
      const c = byId.get(id);
      check(c?.status === 'accepted' && c.verdict === 'pass' && c.disposition === 'accepted');
      const last = c.dispatches.at(-1);
      check(last?.job === v.job && last.run === v.run && last.verdict === 'pass' && !last.audit);
      check(!c.not_executed?.some(n => n.job === v.job || n.run === v.run));
    }
  }
  return volumes;
}

// The caller has already read the verification run. An older Hub returns 404 for this query, as does a denied read.
// Only a successful, independently authorised v1 answer can enable the bounded history lookup.
async function readJobs(read: Read, id: string) {
  let bytes;
  try { bytes = await read(id, '/jobs?version=2'); }
  catch (error) {
    if (!(error instanceof HubReplyError && error.status === 404)) throw error;
    return parseRunJobs(json(await read(id, '/jobs')), id).map(job => ({ ...job, ended_at: undefined }));
  }
  const payload = z.object({
    run: RunId, schema: z.literal('run-jobs@2'), jobs: z.array(z.looseObject({ job: Sha256, ended_at: utc.nullable() })),
  }).parse(json(bytes));
  // v2 preserves every field of the v1 projection. Keep its checked end times separate from those fields.
  const common = parseRunJobs({ ...payload, schema: 'run-jobs@1' }, id);
  return common.map((job, i) => ({ ...job, ended_at: payload.jobs[i].ended_at }));
}

async function verifiedPlan(origin: string, token: string, product: string, read: Read, report: Delivery, volumes: Volume[]) {
  const id = report.pass_volume.plan_run;
  const input = await fetchRunInputs(origin, token, id, controls);
  const plan = run.parse(input.run);
  check(plan.product === product && plan.build === report.build && plan.pack === report.generator);
  const recipes = satisfiedRecipes({ ...input, ...input.originals });
  const synthetic = z.object({ synthetic: z.boolean() }).parse(json(input.originals.profile)).synthetic;
  const verifications = [];
  const jobs = new Map<string, { dispatch: Dispatch; started: string; ended: string | null | undefined; result: string; returned: string }>();
  for (const d of [...report.dispatches, ...report.unsent_runs].filter(d => d.plan_run === id)) {
    const meta = z.object({ schema: z.literal('run-export@1'), run: z.record(z.string(), z.unknown()) }).parse(json(await read(d.run, '/run'))).run;
    const current = run.parse(meta);
    check(current.run === d.run && current.product === product && current.build === plan.build && current.root === plan.root && current.pack_digest === plan.pack_digest);
    check(['subject', 'profile', 'inventory', 'contract'].every(slot => ref(current, slot) === ref(plan, slot)));
    check(ref(current, 'workbook') === 'src:' + d.sha256);
    const exported = (await readJobs(read, d.run)).filter(job => job.verification_run === d.run);
    const job = exported.at(-1);
    check(job && job.job === d.job && job.plan_run === id && job.sha256 === d.sha256 && same(job.items, d.items));
    if (volumes.some(v => v.run === d.run)) {
      check(!jobs.has(d.run) && job.ended === 'done' && job.outcome === 'effective' && !job.frozen);
      const dispatch = settledDispatch(d.run, exported);
      check(dispatch.job === d.job && dispatch.rows.every(row => row.verdict === 'pass' && !row.not_executed && !row.audit && row.report_check?.resolved === true && row.report_check.mapped_verdict === 'pass'));
      jobs.set(d.run, { dispatch, started: current.started_at, ended: job.ended_at, result: source.parse(job.result), returned: source.parse(job.device_return) });
    }
    verifications.push({ run: meta, dispatch: { ...d, rows: [] } });
  }
  const books = bindWorkbooks(input.run, recipes, verifications);
  for (const v of volumes) {
    const book = books.get(v.run);
    check(book && !book.historyOnly && book.batch === v.batch && sha(book.bytes) === v.sha256 && jobs.has(v.run));
  }
  return { plan, synthetic, jobs };
}

async function deviceEvidence(read: Read, v: Volume, result: string, returned: string) {
  const bytes = await read(v.run, '/sources/' + result.slice(4), KNOWLEDGE_MAX_BYTES);
  check(sha(bytes) === result.slice(4));
  const evidence = z.object({
    job: Sha256, sha256: Sha256, ownership: z.object({ certified: z.literal(true), matched: z.literal(true), consistent: z.literal(true) }),
    executor_declarations: z.object({ operation_definition_sha256: Sha256 }),
    rows: z.array(z.object({ item: z.string(), verdict: z.literal('pass') })),
  }).parse(json(bytes));
  check(evidence.job === v.job && evidence.sha256 === v.sha256 && same(evidence.rows.map(r => r.item), v.items));
  check(sha(await read(v.run, '/sources/' + returned.slice(4), KNOWLEDGE_MAX_BYTES)) === returned.slice(4));
  return evidence.executor_declarations.operation_definition_sha256;
}

type Inputs = { hub: string; product: string; from: string; until: string; devices?: string; directories: string[]; indexes?: string[] };
type TimedVolume = { items: string[]; ended: number; delivered: number };
const DAY_MS = 24 * 60 * 60 * 1000;

/** Sweep the possible starts of a half-open UTC interval. A workbook contributes when
 * delivered - DAY_MS < start <= ended. Several jobs may cover the same case. */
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

const stats = () => ({
  missing: { index: 0, delivery: 0, hub_read: 0, binding: 0, history: 0, job_end: 0, device_evidence: 0, device_declaration: 0, knowledge: 0, module: 0 },
  excluded: { repeats: 0, outside_delivery_time: 0, outside_job_time: 0, undispatched_workbook: 0, duplicate_workbook: 0, duplicate_case: 0 },
});

export async function reportDeliveries(input: Inputs, bearer: string) {
  const { product, from, until, directories } = input;
  const origin = new URL(input.hub);
  check(['https:', 'http:'].includes(origin.protocol) && !origin.username && !origin.password && !origin.search && !origin.hash && ['/', '/mcp'].includes(origin.pathname));
  const start = Date.parse(utc.parse(from)), end = Date.parse(utc.parse(until));
  check(start < end && (directories.length || input.indexes?.length) && PackId.parse(product));
  const inWindow = (ms: number) => ms >= start && ms < end;
  const read = reader(origin.origin, bearer);
  const declaration = input.devices ? await localFile(input.devices) : null;
  const devices = declaration ? z.array(device).parse(json(declaration)) : [];
  const observations = { operator_declared_device: new Set<string>(), synthetic: new Set<string>(), device_unconfirmed: new Set<string>() };
  const times: Record<keyof typeof observations, TimedVolume[]> = { operator_declared_device: [], synthetic: [], device_unconfirmed: [] };
  const { missing, excluded } = stats();
  const confirmedModules = new Map<string, string | null>(), seen = new Map<string, TimedVolume>(), receipts = [];
  let boundedHistory = 0, legacyHistory = 0;
  const folders: InputFolder[] = directories.map(directory => ({ directory }));
  const indexes = [];
  for (const file of input.indexes ?? []) {
    try {
      const index = await readIndex(file);
      folders.push(...index.folders); indexes.push(index.summary);
    } catch { missing.index++; }
  }
  for (const { directory, scope } of folders) {
    let report: Delivery, digest: string, volumes: Volume[];
    try {
      check((await lstat(directory)).isDirectory());
      const bytes = await localFile(join(directory, 'delivery.json')), value = json(bytes);
      check(isRecord(value) && value.schema === 'case-delivery@1');
      digest = sha(bytes);
      if (scope) check(digest === scope.sha256);
      if ('repeats' in value) { excluded.repeats++; continue; }
      if (!inWindow(Date.parse(utc.parse(value.generated_at)))) { excluded.outside_delivery_time++; continue; }
      if (!isRecord(value.pass_volume) || value.pass_volume.dispatched === false || 'runs' in value.pass_volume) { excluded.undispatched_workbook++; continue; }
      report = delivery.parse(value);
      if (scope) check(sameIds(report.cases.map(c => c.autoid), scope.cases));
      volumes = checkedVolumes(report);
      for (const v of volumes) check(sha(await localFile(join(directory, v.file))) === v.sha256);
    } catch { missing.delivery++; continue; }
    let checked;
    try {
      checked = await verifiedPlan(origin.origin, bearer, product, read, report, volumes);
      if (scope) await checkScope(read, scope, checked.plan);
    }
    catch (error) {
      if (error instanceof HubReplyError) missing.hub_read++;
      else missing.binding++;
      if (error instanceof HubReplyError && error.status === 401) break;
      continue;
    }
    const { plan, jobs, synthetic } = checked;
    let history: RunHistoryExport | undefined;
    if ([...jobs.values()].some(job => job.ended === undefined)) {
      legacyHistory++;
      try {
        const previous = RunHistoryExport.parse(json(await read(plan.run, '/history')));
        check(previous.run === plan.run);
        if (!previous.complete || previous.runs.length >= previous.limit) boundedHistory++;
        history = previous;
      } catch { missing.history++; }
    }
    let byModule = new Map<string, string | null>();
    try { byModule = moduleDigests(plan, await read(plan.run, '/knowledge', KNOWLEDGE_MAX_BYTES)); }
    catch { missing.knowledge++; }
    for (const v of volumes) {
      const matched = jobs.get(v.run)!;
      let endTime = matched.ended;
      if (endTime === undefined) {
        const found = history?.runs.find(h => h.run === v.run && h.started_at === matched.started && h.build === plan.build);
        const job = found?.jobs.find(j => j.job === v.job && j.plan_run === v.plan_run && j.outcome === 'effective');
        if (job && same(job.rows, matched.dispatch.rows.map(r => ({ item: r.item, verdict: r.verdict })))) endTime = job.ended_at;
      }
      if (!endTime) { missing.job_end++; continue; }
      const ended = Date.parse(endTime);
      if (ended < Date.parse(matched.started) || ended > Date.parse(report.generated_at)) { missing.job_end++; continue; }
      if (!inWindow(ended)) { excluded.outside_job_time++; continue; }
      // Identical workbook bytes can be independently dispatched on another day or on a different executor.
      const attempt = JSON.stringify([v.job, v.run, v.sha256]);
      const delivered = Date.parse(report.generated_at);
      const already = seen.get(attempt);
      if (already) {
        // Reproducing an earlier job's workbook does not make a new device result.
        already.delivered = Math.min(already.delivered, delivered);
        excluded.duplicate_workbook++;
        continue;
      }
      let executor: string;
      try { executor = await deviceEvidence(read, v, matched.result, matched.returned); }
      catch { missing.device_evidence++; continue; }
      const known = devices.some(d => d.origin === origin.origin && d.product === product && d.operation_definition_sha256 === executor &&
        d.profile_sha256 === ref(plan, 'profile').slice(4) && d.inventory_sha256 === ref(plan, 'inventory').slice(4));
      const category = synthetic ? 'synthetic' : known ? 'operator_declared_device' : 'device_unconfirmed';
      const group = observations[category];
      const timed = { items: v.items, ended, delivered };
      seen.set(attempt, timed);
      times[category].push(timed);
      if (!synthetic && !known) missing.device_declaration++;
      const before = group.size;
      for (const id of v.items) {
        const module = byModule.get(id) ?? null;
        if (group === observations.operator_declared_device) {
          const previous = confirmedModules.get(id);
          confirmedModules.set(id, previous !== undefined && previous !== module ? null : module);
        }
        if (group.has(id)) excluded.duplicate_case++;
        else if (!module && group !== observations.operator_declared_device) missing.module++;
        group.add(id);
      }
      receipts.push({
        delivery_sha256: digest, workbook_sha256: v.sha256, projection_sha256: matched.result.slice(4), device_return_sha256: matched.returned.slice(4),
        synthetic, operator_declared_device: known && !synthetic, cases: v.items.length, new_unique_cases: group.size - before,
      });
    }
  }
  const modules = new Map<string, number>();
  const moduleTimes = new Map<string, TimedVolume[]>();
  for (const volume of times.operator_declared_device) {
    for (const id of volume.items) {
      const module = confirmedModules.get(id);
      if (!module) continue;
      const entries = moduleTimes.get(module) ?? [];
      entries.push({ items: [id], ended: volume.ended, delivered: volume.delivered });
      moduleTimes.set(module, entries);
    }
  }
  for (const module of confirmedModules.values()) {
    if (module === null) missing.module++;
    else modules.set(module, (modules.get(module) ?? 0) + 1);
  }
  return {
    from_inclusive_utc: from, until_exclusive_utc: until, product_sha256: sha(product), directories: folders.length, indexes,
    supplied_deliveries_only: true, delivery_time_from_local_report: true, devices_sha256: declaration ? sha(declaration) : null,
    legacy_history_reads: legacyHistory, history_limit_reached_or_incomplete: boundedHistory,
    operator_declared_device_pass: observations.operator_declared_device.size, synthetic_pass: observations.synthetic.size, device_unconfirmed_pass: observations.device_unconfirmed.size,
    operator_declared_device_modules: [...modules].map(([module_sha256, unique_cases]) => ({ module_sha256, unique_cases })),
    maximum_in_24h: {
      operator_declared_device: maximumInDay(start, end, times.operator_declared_device),
      synthetic: maximumInDay(start, end, times.synthetic),
      device_unconfirmed: maximumInDay(start, end, times.device_unconfirmed),
      operator_declared_device_modules: [...moduleTimes].map(([module_sha256, entries]) => ({
        module_sha256, ...maximumInDay(start, end, entries),
      })),
    },
    missing, excluded, receipts,
  };
}

async function main() {
  const { values, positionals } = parseArgs({ options: { hub: { type: 'string' }, product: { type: 'string' }, from: { type: 'string' }, until: { type: 'string' }, devices: { type: 'string' }, index: { type: 'string', multiple: true } }, allowPositionals: true });
  const { hub, product, from, until, devices, index: indexes } = values;
  check(hub && product && from && until && (positionals.length || indexes?.length));
  const report = await reportDeliveries({ hub, product, from, until, devices, directories: positionals, indexes }, await requireBearerToken());
  console.log(JSON.stringify(report));
  if (report.missing.index || report.missing.delivery || report.missing.hub_read || report.missing.binding || report.missing.history || report.missing.job_end || report.missing.device_evidence) process.exitCode = 1;
}
if (import.meta.main) main().catch(() => { console.log(JSON.stringify({ missing_facts: ['Hub 地址、标准输入的令牌、产品、UTC 时间范围、交付目录或实机声明'] })); process.exitCode = 1; });
