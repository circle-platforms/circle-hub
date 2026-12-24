// Gathers what failure-packet@1 is made from, for one case in one round: its device returns (the runner log and the device sessions), the
// plan that ran, and the entries of the command tree the run locked for the commands of that plan. Reads only under the work folder, and
// checks the packet against the files on disk before it is handed out: a packet that does not hold is not attached.
import { readFileSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { buildFailurePacket, checkedCall, checkedStep, failedChecksOfLog, packetProblems, renderFailurePacket, stepSeconds, type FailurePacket, type FailurePacketInput, type PacketFile, type PacketSameCommand, type PlanSent, type PacketRejection, type PacketRound } from '../functions/failure-packet.ts';
import { commandPath, nodeBlock, policyOf, type BriefKnowledge } from '../functions/authoring-brief.ts';
import { readPlaces } from '../functions/device-runs.ts';
import type { DeviceCall } from '../functions/packet-facts.ts';
import { BEGAN, callName, descriptionsOf, extractCaseDeviceEvidence, parsePriorPlanSnapshot, planShown, scriptHost, textsGiven, type DeviceReturnEvidence, type PlanShown, type PriorPlanSnapshot, type PriorRoundRecord } from '../functions/rework-history.ts';
import { isRecord } from '../functions/text.ts';
import { deviceLineOf, hostShellOf } from '../functions/profile.ts';
import { searchPattern } from '../functions/block-runtime.ts';
import { numberCheck, numberSaidEnglish } from '../functions/number-check.ts';
import { readSlots } from '../functions/slots.ts';
import { planDataOf } from '../functions/subject.ts';
import { hostFileTexts } from '../functions/generated/skills/command-tools/plan-lowering/host-file.ts';
import { scriptCall } from '../functions/generated/skills/command-tools/plan-lowering/host-script.ts';

export interface FailurePacketBuilt { packet: FailurePacket; rendered: string; file: string }
/** Whether a call goes to the shell of a test host. */
type OnHost = (object: string, method: string) => boolean;
/** The steps a plan sent and what it expected of them, each step with the host a script runs on; a file it put on a host reads as its first line. The line is that of a device command: a host has a ping and a curl of its own. */
function planSent(text: string, onHost: OnHost): PlanSent | null {
  try {
    const read = readSlots(planDataOf(JSON.parse(text) as Record<string, unknown>));
    if (!read.ok) return null;
    const lines = hostFileTexts(read.slots.steps.map((step) => ({ object: callName(step), line: typeof step.args[0] === 'string' ? step.args[0] : '' }))), scripts = read.slots.scripts ?? [];
    const number = (origin: string | undefined, i: number): string => { const block = /^\/blocks\/(\d+)\//.exec(origin ?? '')?.[1]; return block === undefined ? `[${i + 1}]` : `[block ${Number(block) + 1}]`; };
    return { steps: read.slots.steps.map((step, i) => ({ number: number(step.origin, i), ...(step.description ? { description: step.description } : {}), ...(typeof step.args[0] === 'string' && !onHost(step.object, step.method) ? { line: step.args[0] } : {}), command: `${callName({ ...step, host: scriptHost(step, scripts) })}: ${scriptCall(step, scripts) ?? lines[i]!.split('\n', 1)[0]}` })), expects: read.slots.expects.map((e) => { const wants = numberCheck(e); return { text: e.text, after: e.after, ...(e.count === undefined ? {} : { count: e.count }), ...(wants ? { number: { says: numberSaidEnglish(wants, JSON.stringify(e.text)), pattern: searchPattern(e), ...wants } } : {}) }; }), ...(read.slots.expects.some((e) => e.register !== undefined) ? { saved: true as const } : {}) };
  } catch { return null; }
}
/**
 * The calls of a plan to its devices in their order, each with its reply where a session holds it whole. A read that the device rejected or refused is left out: it brought no reply. idle: a
 * call that waits or picks a cell of an output. Any other that sends no command, such as one that brings a certificate, may change the device.
 */
function deviceCalls(plan: PriorPlanSnapshot, evidence: DeviceReturnEvidence, onHost: OnHost, idle: OnHost, reads: (command: string) => string | null): DeviceCall[] {
  const found = new Map(evidence.stepExcerpts.map((one) => [one.label?.split(' ')[1], one]));
  return (plan.isBlocks ? plan.blocks : plan.steps).flatMap((row, at): DeviceCall[] => {
    const { object = '', method = '', commandText = '' } = row, one = found.get(String(at + 1)), place = commandText ? reads(commandText) : null;
    if (row.host || onHost(object, method) || !commandText && idle(object, method) || place !== null && one && one.source !== 'plan_step') return [];
    const reply = one?.found ? (one.excerpt ?? '').split('\n').slice(1) : one?.silent ? [] : null, whole = !reply?.some((line) => /^\.\.\. \(|\(\d+ characters left out\)/.test(line));
    return [{ number: plan.isBlocks ? `[block ${at + 1}]` : `[${at + 1}]`, ...(one?.began === undefined ? {} : { at: one.began }), call: callName(row), command: commandText, reads: place, reply: whole ? reply : null }];
  });
}
/** The kind of call a check reads: its method, and its command up to the first value in it. */
const callKind = (call: string): string => { const line = call.indexOf(': ') + 2; return call.slice(0, line) + call.slice(line).replace(/["'].*|\d.*/s, '').trim(); };

/** Room for a program of the longest kind a runner takes and the calls beside it. */
const PLAN_CHARS = 40_000;
/** The plan that ran, as the analyst is given it. The history before it in the same task may have given a text already. Where there is no room for all, the texts give way first, then the ends of long commands. */
function planPart(snapshot: PriorPlanSnapshot, given: ReadonlyMap<string, string>, began: ReadonlyMap<number, number>): { calls: string[]; expects: string[]; left_out: string[] } {
  const size = (lines: readonly string[]): number => lines.reduce((sum, line) => sum + line.length + 3, 0), fits = (one: PlanShown): boolean => size(one.calls) + size(one.expects) <= PLAN_CHARS;
  let shown = planShown(snapshot, undefined, given, began);
  for (const chars of [16_000, 8_000, 4_000, 1_600, 600, 0]) if (!fits(shown)) shown = planShown(snapshot, chars, given, began);
  if (fits(shown)) return { calls: shown.calls, expects: shown.expects, left_out: shown.leftOut };
  const left_out = [...shown.leftOut], cut = (lines: string[], room: number, what: string): string[] => {
    const short = lines.map((line) => (line.length <= 300 ? line : `${line.slice(0, 300)} ... (${line.length - 300} characters left out)`));
    let count = 0;
    for (let left = room; count < short.length && short[count]!.length + 3 <= left; count++) left -= short[count]!.length + 3;
    if (count < lines.length) left_out.push(`${what}: the last ${lines.length - count} of ${lines.length} lines`);
    return short.slice(0, count);
  };
  const expects = cut(shown.expects, PLAN_CHARS / 4, 'expectations');
  return { calls: cut(shown.calls, PLAN_CHARS - size(expects), 'calls'), expects, left_out };
}

export const packetFileOf = (outPath: string): string => join(dirname(outPath), basename(outPath, '.json') + '.packet.json');

export async function makeFailurePacket(params: { cwd: string; returnsHint: string; outPath: string; caseIds: ReadonlySet<string>; round: number; pack: string; knowledge: BriefKnowledge | null; priorRounds?: readonly PriorRoundRecord[]; extraCommands?: readonly string[] }): Promise<FailurePacketBuilt | { skipped: string }> {
  const root = resolve(params.cwd), inside = (path: string): string | null => { const at = resolve(root, path); return at === root || at.startsWith(root + sep) ? at : null; };
  const text = async (path: string): Promise<string | null> => { const at = inside(path); return at === null ? null : readFile(at, 'utf8').catch(() => null); };
  // The returns of the round: the folder that holds index.json, at or above what the task names.
  let returns: string | null = null, index: Record<string, unknown> | null = null;
  for (let at = params.returnsHint, depth = 0; depth < 6 && at !== '.' && at !== ''; at = dirname(at), depth++) {
    const raw = await text(join(at, 'index.json'));
    if (raw === null) continue;
    try { const value: unknown = JSON.parse(raw); if (isRecord(value) && Array.isArray(value.jobs)) { returns = at; index = value; break; } } catch { }
  }
  if (returns === null || index === null) return { skipped: 'no index.json of device returns at or above ' + params.returnsHint };
  let job: Record<string, unknown> | null = null, row: Record<string, unknown> | null = null;
  for (const candidate of (index.jobs as unknown[]).filter(isRecord).reverse()) {
    const found = Array.isArray(candidate.rows) ? candidate.rows.filter(isRecord).find((r) => params.caseIds.has(String(r.item))) : undefined;
    if (found) { job = candidate; row = found; break; }
  }
  if (job === null || row === null) return { skipped: 'the device returns in ' + returns + ' have no row for this case' };
  const piece = async (name: unknown): Promise<PacketFile | null> => { if (typeof name !== 'string' || name === '') return null; const file = join(returns!, name), body = await text(file); return body === null ? null : { file, text: body }; };
  const log = await piece(row.log), sessions: PacketFile[] = [], sessionTexts = new Map<string, { path: string; text: string }>();
  for (const [name, path] of isRecord(row.sessions) ? Object.entries(row.sessions) : []) { const s = await piece(path); if (s) { sessions.push(s); sessionTexts.set(name, { path: s.file, text: s.text }); } }
  // The plan that ran: cases/<k>/ready/<index>.json, where <index> is the name of the analysis this task asks for.
  let plan: FailurePacketInput['plan'] = null, snapshot: PriorPlanSnapshot | null = null;
  const planName = basename(params.outPath, '.json') + '.json';
  for (const k of await readdir(join(root, 'cases')).catch(() => [] as string[])) {
    const file = join('cases', k, 'ready', planName), body = await text(file);
    if (body === null) continue;
    try {
      snapshot = parsePriorPlanSnapshot(JSON.parse(body), params.caseIds, 'the plan that ran');
      const began = stepSeconds(log?.text ?? '', descriptionsOf(snapshot));
      plan = { file, text: body, summary: snapshot.text, ...planPart(snapshot, textsGiven(params.priorRounds ?? []), began), ...(began.size ? { timed: BEGAN } : {}) };
      break;
    } catch { }
  }
  const profile = await text(join(dirname(returns), 'plan-run', 'sources', 'profile.json')).then((body): unknown => JSON.parse(body ?? 'null')).catch(() => null), allowed = isRecord(profile) && Array.isArray(profile.allowed) ? profile.allowed.filter(isRecord) : [], onHost: OnHost = hostShellOf({ allowed: allowed as never });
  const idle: OnHost = (object, method) => { const roles = Object.values(allowed.find((one) => one.object === object && one.method === method)?.parameters ?? {}).map(String); return roles.length > 0 && roles.every((role) => role === 'wait' || role.startsWith('cell_')); };
  const sent = plan ? planSent(plan.text, onHost) : null, record = await text(join(dirname(returns), 'plan-run', 'run.json')).then((body): unknown => JSON.parse(body ?? 'null')).catch(() => null);
  let device_calls: DeviceCall[] = [], printed_nothing: string[] = [], counted: NonNullable<FailurePacketInput['counted']> = [];
  if (snapshot && sessionTexts.size) try {
    const evidence = extractCaseDeviceEvidence({ round: params.round, returnsIndex: index, caseIds: new Set([String(row.item)]), sessionTexts, logText: log?.text ?? null, priorPlan: { ...snapshot, planRun: typeof job.plan_run === 'string' ? job.plan_run : '' }, deviceLine: deviceLineOf({ allowed: allowed as never }) });
    counted = evidence?.counted?.map(({ expect, ...found }) => {
      const { text, quoteText = '', op, count, min, max, after, output } = snapshot!.expects[expect - 1]!;
      return { number: after === undefined ? `[block ${snapshot!.blocks.findIndex((block) => block.id === output) + 1}]` : `[${after}]`, check: { text: text || quoteText, op, count, min, max }, found };
    }) ?? [];
    printed_nothing = evidence?.stepExcerpts.flatMap((step) => (step.silent && !step.found ? [step.stepIndex === undefined ? `[block ${step.label!.split(' ')[1]}]` : `[${step.stepIndex}]`] : [])) ?? [];
    if (evidence) device_calls = deviceCalls(snapshot, evidence, onHost, idle, readPlaces(params.knowledge, policyOf(isRecord(record) ? record.command_policy : undefined)));
  } catch { /* The sessions are not those of this plan. */ }
  // The cases of this round whose failed check looks for the same text in the output of the same kind of command.
  const symptom = (checks: ReturnType<typeof failedChecksOfLog>['checks'], of: PlanSent | null): Set<string> => new Set(checks.flatMap((c) => { const call = checkedCall(c, of); return call ? [JSON.stringify([c.expected, callKind(call)])] : []; }));
  const ownChecks = log ? failedChecksOfLog(log.text).checks : [], own = symptom(ownChecks, sent), sameCheck: string[] = [];
  /** The place of a device command in the tree: names and values differ from case to case, the command does not. */
  const placeOf = (step: PlanSent['steps'][number] | null | undefined): string | null => (step?.line === undefined || params.knowledge === null ? null : commandPath(params.knowledge, step.line));
  const read = new Map<string, PacketSameCommand>();
  for (const check of ownChecks) { const path = placeOf(checkedStep(check, sent)); if (path !== null && !read.has(path)) read.set(path, { kind: 'computed', command: decodeURIComponent(path.split('/').slice(2).join(' ')), failed: [], passed: [] }); }
  if (own.size || read.size) {
    // The device names a case by its autoid and a plan by the item of its run: the run record of the round has both.
    const autoidOf = new Map((isRecord(record) && Array.isArray(record.items) ? record.items.filter(isRecord) : []).map((item) => [String(item.id), isRecord(item.fields) ? String(item.fields.autoid ?? item.id) : String(item.id)]));
    const readyPlans = new Map<string, string>();
    for (const k of await readdir(join(root, 'cases')).catch(() => [] as string[])) for (const name of await readdir(join(root, 'cases', k, 'ready')).catch(() => [] as string[])) {
      const body = name.endsWith('.json') ? await text(join('cases', k, 'ready', name)) : null;
      try { const item = body === null ? undefined : (JSON.parse(body) as Record<string, unknown>).item; if (typeof item === 'string') readyPlans.set(autoidOf.get(item) ?? item, body!); } catch { }
    }
    // A round runs in more than one batch, and each keeps its returns in a folder of its own beside the others.
    const others = new Map<string, { row: Record<string, unknown>; dir: string }>();
    for (const name of (await readdir(join(root, dirname(returns))).catch(() => [] as string[])).filter((name) => /^returns-/.test(name)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
      const dir = join(dirname(returns), name);
      let value: unknown = null;
      try { value = JSON.parse(await text(join(dir, 'index.json')) ?? 'null'); } catch { }
      for (const j of isRecord(value) && Array.isArray(value.jobs) ? value.jobs.filter(isRecord) : []) for (const r of Array.isArray(j.rows) ? j.rows.filter(isRecord) : []) others.set(String(r.item), { row: r, dir });
    }
    others.delete(String(row.item));
    for (const [autoid, other] of others) {
      const plan = readyPlans.get(autoid), theirs = plan === undefined ? null : planSent(plan, onHost), file = typeof other.row.log === 'string' ? join(other.dir, other.row.log) : null;
      if (theirs === null || file === null) continue;
      if (other.row.verdict === 'pass') {
        for (const path of new Set(theirs.expects.map((e) => placeOf(theirs.steps[e.after - 1])))) if (path !== null) read.get(path)?.passed.push({ case: autoid, log: file });
        continue;
      }
      const body = await text(file), checks = body === null ? [] : failedChecksOfLog(body).checks;
      if (other.dir === returns && [...symptom(checks, theirs)].some((key) => own.has(key))) sameCheck.push(autoid);
      for (const path of new Set(checks.map((check) => placeOf(checkedStep(check, theirs))))) if (path !== null) read.get(path)?.failed.push({ case: autoid, log: file });
    }
  }
  const rejections = (key: 'syntax_rejected' | 'execution_refused'): PacketRejection[] => (Array.isArray(row![key]) ? (row![key] as unknown[]).filter(isRecord) : []).filter((r) => typeof r.command === 'string' && r.command.trim() !== '')
    .map((r) => ({ kind: 'verdict' as const, source: key, ...(typeof r.session === 'string' ? { session: r.session } : {}), command: String(r.command).trim(), ...(Array.isArray(r.reply) ? { reply: r.reply.filter((l): l is string => typeof l === 'string') } : {}), ...(Array.isArray(r.names) ? { names: r.names.filter(isRecord) as unknown as PacketRejection['names'] } : {}) }));
  const rejected = [...rejections('syntax_rejected'), ...rejections('execution_refused')];
  // Both lists are read from the device sessions, the refusals by the markers that the rules of the executor name: the index has neither where there was nothing to read.
  const notLookedFor = !Array.isArray(row.syntax_rejected) ? 'Not known: no device session of this case was returned, and they are read from the sessions.' : !Array.isArray(row.execution_refused) ? 'No rejected line. Whether a command was refused is not known: the markers of a refusal, which the rules of the executor name, were not at hand.' : undefined;
  const reported = 'the executor reported pass, and ', basis = [
    ...(isRecord(row.execution_contexts) && row.execution_contexts.observed === 'fail' ? ['the criteria the plan binds do not hold as the executor measured them, by its records in the sessions below', `the partition and the identity of every managed step were ${row.execution_contexts.checked === true ? '' : 'not '}proved`] : []),
    ...(row.verdict === 'fail' && rejected.length ? [`the device rejected or refused ${rejected.length} command(s), listed below`] : []),
    ...(isRecord(row.pass_review) ? [`${reported}its log has a marker of a failure: ${String(row.pass_review.line)}`] : []),
    ...(Array.isArray(row.misread) && row.misread.length ? [`${reported}a check that passed was given the reply to another command: ${row.misread.map(String).join(', ')}`] : []),
    ...(row.missing_fact === undefined ? [] : [`${reported}it could not be verified that its checks cover the expected results of the author`]),
  ];
  // Commands: what the device rejected first, then what the plan sends, each once by its place in the locked tree.
  const commands: Array<{ command: string; path: string | null; text: string }> = [], seen = new Set<string>();
  const wanted = [...rejected.map((r) => ({ command: r.command, must: true })), ...(params.extraCommands ?? []).map((command) => ({ command, must: true })), ...[...(snapshot?.blocks ?? []), ...(snapshot?.steps ?? [])].filter((sent) => !onHost(String(sent.object), String(sent.method))).map((sent) => ({ command: sent.commandText ?? '', must: false }))];
  for (const want of wanted) {
    if (!want.command.trim() || params.knowledge === null) continue;
    const path = commandPath(params.knowledge, want.command), node = path === null ? undefined : params.knowledge.nodes.get(path);
    if (path === null || node === undefined) { if (want.must) commands.push({ command: want.command, path: null, text: '' }); continue; }
    if (seen.has(path)) continue;
    seen.add(path);
    commands.push({ command: want.command, path, text: nodeBlock(node).join('\n') });
  }
  const rows = Array.isArray(job.rows) ? job.rows.filter(isRecord) : [];
  const rounds: PacketRound[] = (params.priorRounds ?? []).map((r) => ({ round: r.round, verdict: r.deviceEvidence?.verdict ?? 'no device verdict on record', ...(r.attribution ? { analysis: { kind: 'unconfirmed' as const, judged: r.attribution.judged, ...(r.attribution.cause ? { cause: r.attribution.cause } : {}), remedy: r.attribution.remedy } } : {}) }));
  const packet = buildFailurePacket({
    pack: params.pack, autoid: String(row.item), round: params.round, verificationRun: String(job.verification_run ?? index.run ?? ''), job: String(job.job ?? ''), verdict: String(row.verdict ?? ''),
    log, sessions, rejected, basis, ...(notLookedFor === undefined ? {} : { not_looked_for: notLookedFor }), plan, sent, programs: snapshot?.texts ?? [], device_calls, printed_nothing, counted, commands, batch: rows.length > 1 ? { of: rows.length - 1, failed: rows.filter((r) => r !== row && r.verdict !== 'pass').length, ...(sameCheck.length ? { same_check: sameCheck.slice(0, 12) } : {}) } : null, same_command: [...read.values()].filter((one) => one.failed.length + one.passed.length > 0), rounds,
  });
  const problems = packetProblems(packet, (file) => { const at = inside(file); if (at === null) return null; try { return readFileSync(at, 'utf8'); } catch { return null; } });
  if (problems.length) return { skipped: problems.join('; ') };
  return { packet, rendered: renderFailurePacket(packet), file: relative(root, resolve(root, packetFileOf(params.outPath))) };
}
