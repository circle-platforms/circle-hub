// Brings the test environment of a booking up to the versions in use at the Hub, before a launch writes or sends anything: its executor component with the rule of it, and the Python libraries on its test hosts. The Hub compares them
// (GET /run-export/<booking>/components) and makes the whole request of an update, so a launch names no version. A launch in which nothing differs costs that one question: what only an update needs is loaded when there is one.
// An update takes minutes. The command that finds one at work, or begins it, ends at once, and the next ones wait for it (`environment-update-wait@1`, --wait), so that people read what goes on. compile-flow.js has the words for all of it.
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHubOrigin } from '../functions/client-cli.ts';
import { failureOf, kindLine, type EnvironmentPart, type Failure } from '../functions/failure.ts';
import { HubReplyError, RUN_ID } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { DEFAULT_TIMING, getRetrying, readTokenFromStdin, requireBearerToken, type RetryTiming } from '../functions/hub-retry.ts';
import { launchOf, ownLaunch } from '../functions/launch.ts';
import { clientErrorExitCode, ExitFailure, SYSEXITS } from '../functions/sysexits.ts';
import { clip, englishCallError, failCall, isRecord, localMinute, parseCliOptions } from '../functions/text.ts';

const USAGE = 'update-environment.ts --hub <MCP address> [--booking <run id of the booking that the launch names>] [--round-booking <run id of the booking of the round>] [--begins yes] [--updated <part=run,...>] [--wait <seconds>] [--launch <launch>]';
/** Between two looks at a job. */
const EVERY_MS = 15_000;
const INSTALLER = 'component-install';

/** One part of the environment that is not the version in use at the Hub, as the Hub gives it. `start`: what start_run takes for its update. `held`: an update to this version ended badly here, and an administrator has not put the version in use anew since. `refused`: why the Hub makes no request. */
interface Row { kind: 'component' | 'rule' | 'libraries'; name: string; was: string | null; wanted: string; needs?: Record<string, string>; start?: { inputs: Record<string, unknown>; parameters: Record<string, unknown> }; held?: { state: string; at: string }; refused?: { fact: string; next_action: string } }
/** `busy`: the job that is at work in the environment, whose it is, and whether it is an update; `lost`: the Hub does not know what came of it. */
interface Components { environment: string; differs: Row[] | null; busy?: { run: string; own: boolean; update: boolean; lost: boolean }; unread?: string }
interface Job { ended: unknown; frozen?: unknown; rejection_stage?: unknown; missing_facts?: unknown; member_missing_facts?: unknown; rows?: unknown }
/** How an update ended that did not bring the version: what the gateway said (`state`, `step`, `stage`, `hosts`), or the Hub. */
type Ended = Omit<EnvironmentPart, 'kind' | 'name'> & { before?: string };
/** What stays as it is although the Hub has another version, and why. The compile goes on. */
interface Left extends EnvironmentPart { why: 'unread' | 'execution' | 'needs' | 'failed'; /** What came of the execution is not known. */ lost?: true; wanted?: string; needs?: { pack: string; version: string; needed: string } }
interface Thing { kind: Row['kind']; name: string; was?: string; wanted: string }
/** `up_to_date`: what this launch has updated and what now is the version of the Hub. `skipped`: the compile that this launch goes on with has an execution at work, and the launch asks again when its results are here. */
interface Done { schema: 'environment-update@1'; environment?: string; up_to_date?: string[]; left?: Left[]; skipped?: true }
/** `updated` goes into the next command as it is. */
interface Wait { schema: 'environment-update-wait@1'; waiting_for: 'update' | 'execution'; run: string; environment: string; part?: string; thing?: Thing; up_to_date: string[]; updated: string; waited_seconds: number }

/** The component and the rule of it are one part: the same run installs the one and registers the other. */
const partOf = ({ kind, name }: Row): string => (kind === 'libraries' ? `libraries/${name}` : 'component');
const thingOf = ({ kind, name, was, wanted }: Row): Thing => ({ kind, name, ...(was === null ? {} : { was }), wanted });
const factsOf = (rows: unknown): Pick<Ended, 'reason' | 'todo'> => {
  const facts = Array.isArray(rows) ? rows.filter(isRecord) : [], all = (key: string): string => [...new Set(facts.map((row) => row[key]).filter((said): said is string => typeof said === 'string' && said !== ''))].join('；');
  return { ...(all('fact') ? { reason: all('fact') } : {}), ...(all('next_action') ? { todo: all('next_action') } : {}) };
};

export interface UpdateOptions { hub: string; bearer: string; booking?: string; round?: string; begins: boolean; /** The runs of this launch, by the part that each updates. */ updated: Map<string, string>; /** How long this command waits; none returns at once. */ waitMs?: number }
export async function updateEnvironment({ hub, bearer, booking: named, round, begins, updated, waitMs = 0 }: UpdateOptions, timing: RetryTiming = DEFAULT_TIMING): Promise<Done | Wait> {
  const origin = parseHubOrigin(hub), began = timing.now(), skillsRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const text = async (run: string, path: string): Promise<string> => new TextDecoder('utf-8').decode(await getRetrying(`${origin}/run-export/${encodeURIComponent(run)}/${path}`, bearer, { timing }));
  const jobsOf = async (run: string): Promise<Job[]> => { const answer: unknown = JSON.parse(await text(run, 'jobs')); return isRecord(answer) && Array.isArray(answer.jobs) ? answer.jobs.filter(isRecord) as unknown as Job[] : []; };
  const booking = await bookingOf(origin, bearer, named, round);
  if (booking === null) return { schema: 'environment-update@1' };
  /** Null where the Hub has nothing to say of the environment: it is an earlier one, no installer covers the booking, or the gateway reports no component. */
  const componentsOf = async (): Promise<Components | null> => {
    try { const answer: unknown = JSON.parse(await text(booking, 'components')); return isRecord(answer) && answer.schema === 'environment-components@1' ? answer as unknown as Components : null; }
    catch (error) {
      if (error instanceof HubReplyError && error.status === 404) return null;
      // Before an update has begun this is no reason to stop: what the launch does next meets the Hub too, and says what is wrong with it.
      if (updated.size) throw error;
      return { environment: '', differs: null };
    }
  };
  /** Waits until no job of the run is at work, one interval at least. False where the time of this command is over before that. */
  const over = async (run: string): Promise<boolean> => {
    do { if (timing.now() - began + EVERY_MS > waitMs) return false; await timing.pause(EVERY_MS); } while ((await jobsOf(run)).some((job) => job.ended === null));
    return true;
  };
  comparing: for (;;) {
    // What still differs after a job that had ended before the comparison was not brought about by it.
    const ended = new Map<string, { run: string; job: Job }>();
    for (const [part, run] of updated) { const job = (await jobsOf(run)).at(-1); if (job !== undefined && job.ended !== null) ended.set(part, { run, job }); }
    const found = await componentsOf();
    // An update of the component that is known to have ended badly stops the launch, whatever can be read of the environment afterwards.
    if (found === null || found.differs === null) { const tried = ended.get('component'), end = tried && await endOf(tried.run, tried.job, text); if (end) fail(found?.environment ?? '', undefined, end); }
    if (found === null) return { schema: 'environment-update@1' };
    const { environment, differs, busy } = found, left: Left[] = [];
    const up_to_date = [...updated.keys()].filter((part) => differs !== null && !differs.some((row) => partOf(row) === part));
    const done = (more: Partial<Done> = {}): Done => ({ schema: 'environment-update@1', environment, up_to_date, ...(left.length ? { left } : {}), ...more });
    const waiting = (waiting_for: Wait['waiting_for'], run: string, row?: Row): Wait => {
      const part = row === undefined ? [...updated].find(([, one]) => one === run)?.[0] : partOf(row);
      return { schema: 'environment-update-wait@1', waiting_for, run, environment, ...(part === undefined ? {} : { part }), ...(row === undefined ? {} : { thing: thingOf(row) }), up_to_date, updated: [...updated].map((one) => one.join('=')).join(','), waited_seconds: Math.round((timing.now() - began) / 1000) };
    };
    if (busy?.update && busy.lost) fail(environment, undefined, { state: 'unknown' });
    if (busy?.update && !busy.own) fail(environment, undefined, { stage: 'bed_busy' });
    if (busy?.update) { if (await over(busy.run)) continue; return waiting('update', busy.run); }
    if (differs === null) {
      // Behind an update the gateway may have begun anew a moment ago.
      if (updated.size && timing.now() - began + EVERY_MS <= waitMs) { await timing.pause(EVERY_MS); continue; }
      left.push({ why: 'unread', ...(found.unread === undefined ? {} : { reason: found.unread }) }); return done();
    }
    if (!differs.length) return done();
    const execution = busy?.lost ? { why: 'execution' as const, lost: true as const } : { why: 'execution' as const };
    // It has results to read first, and nothing is exchanged under it.
    if (!begins && busy?.own) { for (const row of differs) left.push({ ...thingOf(row), ...execution }); return done({ skipped: true }); }
    for (const row of differs) {
      const { installedVersion } = await import('./open-compile.ts'), part = partOf(row), tried = ended.get(part);
      // The Hub takes no version in use whose workflow it has not published, so it is this machine that is behind. A launch that begins a compile is stopped for that by the opening, with every pack that differs.
      const needs = Object.entries(row.needs ?? {}).flatMap(([pack, needed]) => { const version = installedVersion(skillsRoot, pack); return version !== null && version.localeCompare(needed, 'en', { numeric: true }) < 0 ? [{ pack, version, needed }] : []; })[0];
      if (needs !== undefined) { left.push({ ...thingOf(row), why: 'needs', needs }); if (begins) return done(); continue; }
      let end: Ended | undefined = tried !== undefined ? await endOf(tried.run, tried.job, text, row.kind) ?? {} : row.held !== undefined ? { state: row.held.state, ...(Number.isNaN(Date.parse(row.held.at)) ? {} : { at: localMinute(new Date(row.held.at)) }) } : row.refused !== undefined ? factsOf([row.refused]) : row.start === undefined ? {} : undefined;
      // Nothing waits for libraries alone: an execution can take hours, and a host that is switched off would have every launch wait. The next launch compares anew.
      if (end === undefined && busy?.own && differs.every(({ kind }) => kind === 'libraries')) { left.push({ ...thingOf(row), ...execution }); continue; }
      if (end === undefined) {
        if (busy?.lost && row.kind === 'libraries') { left.push({ ...thingOf(row), ...execution }); continue; }
        if (busy?.lost) throw new ExitFailure('temporarily_unavailable', '测试执行的结果不明，没有更新测试环境', '请管理员在 Hub 上处理这次测试执行', { exitCode: SYSEXITS.EX_UNAVAILABLE, failure: { kind: 'outcome_unknown', english: `The Hub does not know what came of the run ${busy.run}, which holds the test environment. An administrator settles it on the Hub.` } });
        if (busy && !busy.own) end = { stage: 'bed_busy' };
        else if (busy) { if (await over(busy.run)) continue comparing; return waiting('execution', busy.run, row); }
        else {
          const run = updated.get(part), begun = run === undefined ? await start(origin, bearer, timing, booking, row, text) : await handIn(origin, bearer, run, text);
          if (typeof begun === 'string') { updated.set(part, begun); return { ...waiting('update', begun, row), waited_seconds: 0 }; }
          if (begun === null) { if (await over(run!)) continue comparing; return waiting('update', run!, row); }
          end = begun;
        }
      }
      // Libraries that are missing on a test host hold no compile up: few cases need them, and a host that is switched off would stop every one. What came of an update that nobody knows holds the whole environment.
      if (row.kind === 'libraries' && end.state !== 'unknown') { left.push({ ...thingOf(row), why: 'failed', ...end }); continue; }
      fail(environment, row, end);
    }
    return done();
  }
}

/** The booking that the compile goes on under, as the opening finds it: that of the round as long as it is held, else the one that the launch names, else the only one of this account. Null where there is none, or a decision is needed: the opening says so. */
async function bookingOf(origin: string, bearer: string, named: string | undefined, round: string | undefined): Promise<string | null> {
  const only = named === undefined || named === round ? round : round === undefined ? named : undefined;
  if (only !== undefined) return only;
  const { activeBookingsOf, hubTools } = await import('./open-compile.ts');
  const listed = await hubTools(origin, bearer)('list_task_packs', {}).catch(() => null);
  if (listed === null || listed.failed) return named ?? null;
  const held = [...activeBookingsOf(listed.envelope).keys()];
  return round !== undefined && held.includes(round) ? round : named ?? (held.length === 1 ? held[0]! : null);
}

/** Opens the run of an update, and gives its number. A second launch that finds the same state gets the same run; a new try after one that has been has a key of its own, for the Hub sends the same bytes once. */
async function start(origin: string, bearer: string, timing: RetryTiming, booking: string, row: Row, text: (run: string, path: string) => Promise<string>): Promise<string | Ended> {
  const [{ hubTools, runOf, startRunKeyed }, { parseSuccessors }] = [await import('./open-compile.ts'), await import('../functions/delivery.ts')];
  const before = parseSuccessors(JSON.parse(await text(booking, 'successors')), booking).filter(({ pack }) => pack.split('@')[0] === INSTALLER).sort((a, b) => a.started_at.localeCompare(b.started_at)).at(-1)?.run;
  const args = { pack: INSTALLER, predecessor: booking, ...row.start! };
  await ownLaunch();
  const answer = await startRunKeyed(hubTools(origin, bearer), timing)({ ...args, client_key: `case-compile.update.${createHash('sha256').update(JSON.stringify({ args, wanted: row.wanted, before })).digest('hex')}` }), run = runOf(answer);
  if (!answer.failed && run !== null) return String(run.run);
  const errors = Array.isArray(answer.envelope?.errors) ? answer.envelope.errors.filter(isRecord) : [];
  if (errors.some(({ code, path }) => path === '/pack' && (code === 'SOURCE_ABSENT' || code === 'SOURCE_NOT_PERMITTED'))) {
    if (row.kind === 'libraries') return { reason: '您的账户还不能使用“测试环境更新组件”工作流，请管理员分配' };
    throw new ExitFailure('permission_denied', `当前账户没有分配 ${INSTALLER} 工作流`, '请管理员分配', { exitCode: SYSEXITS.EX_UNAVAILABLE, failure: { kind: 'workflow_missing', workflow: INSTALLER, english: `This account has no workflow ${INSTALLER} at the Hub.` } });
  }
  return factsOf(errors.map(({ message, fix }) => ({ fact: message, next_action: fix })));
}

/** Hands the run in, or once more, word for word: the Hub sends it once and tells how far it is. Null while it is at its checks or at work. No model takes part, and the pack stands where its name would. */
async function handIn(origin: string, bearer: string, run: string, text: (run: string, path: string) => Promise<string>): Promise<Ended | null> {
  const [{ hubTools }, { sendingOf }] = [await import('./open-compile.ts'), await import('../functions/sending.ts')];
  const record: unknown = JSON.parse(await text(run, 'run')), items = isRecord(record) && isRecord(record.run) && Array.isArray(record.run.items) ? record.run.items.filter(isRecord) : [];
  // One that got no answer is handed in once more, and so is one of which the Hub does not know at the moment what came of it.
  const answer = await hubTools(origin, bearer)('submit_result', { run, model: 'case-compile', items: items.map(({ id }) => ({ item: id, handling: 'handled', slots: {} })) }).catch((error: unknown) => { if (['hub_silent', 'hub_failed'].includes(failureOf(error).kind)) return null; throw error; });
  const said = sendingOf(answer?.envelope), errors = Array.isArray(answer?.envelope?.errors) ? answer.envelope.errors.filter(isRecord) : [];
  if (said === null ? !errors.length : said.sending !== 'refused') return null;
  return said?.occupied ? { stage: 'bed_busy' } : factsOf(said?.missing_facts ?? errors.map(({ message, fix }) => ({ fact: message, next_action: fix })));
}

/** What a job came to that has ended. The first line of the log of its item has it in fields. Where the gateway installed the component and the Hub did not take the rule of it, the Hub says why. `still`: what differs all the same; null where nothing is known to, and the job did what it was to do. */
async function endOf(run: string, job: Job, text: (run: string, path: string) => Promise<string>, still?: Row['kind']): Promise<Ended | null> {
  if (job.ended === 'unknown' || job.frozen === true) return { state: 'unknown' };
  if (typeof job.rejection_stage === 'string') return { stage: job.rejection_stage };
  const facts = factsOf(job.member_missing_facts ?? job.missing_facts), row = Array.isArray(job.rows) ? job.rows.find(isRecord) : undefined, log = isRecord(row?.evidence) ? /^src:([0-9a-f]{64})$/.exec(String(row.evidence.log))?.[1] : undefined;
  if (log === undefined) return facts;
  let line: unknown; try { line = JSON.parse((await text(run, `sources/${log}`)).split('\n')[0]!); } catch { line = null; }
  const said = isRecord(line) ? [line.component, line.libraries].find(isRecord) : undefined;
  if (said === undefined) return facts;
  const release = isRecord(said.release) ? said.release.before : undefined, before = typeof release === 'string' ? { before: release } : {};
  if (['installed', 'already', 'complete'].includes(String(said.state))) return still === undefined ? null : { state: still === 'rule' ? 'unregistered' : 'other', ...before, ...facts };
  const hosts = Array.isArray(said.hosts) ? said.hosts.filter(isRecord).filter(({ state }) => state === 'failed') : [], told = (reason: unknown): { reason?: string } => (typeof reason === 'string' && reason !== '' ? { reason } : {});
  return { ...(typeof said.state === 'string' ? { state: said.state } : {}), ...(typeof said.step === 'string' ? { step: said.step } : {}), ...told(said.reason), ...(hosts.length ? { hosts: hosts.map((one) => ({ host: String(one.host), ...Object.fromEntries((['missing', 'unconfirmed'] as const).flatMap((key) => { const names = one[key]; return Array.isArray(names) && names.length ? [[key, names.map(String)]] : []; })), ...told(one.reason) })) } : {}), ...before };
}

/** The launch stops: the component is not the version in use at the Hub and could not be brought to it, or somebody else has the environment. */
function fail(environment: string, row: Row | undefined, { before, ...end }: Ended): never {
  const busy = end.stage === 'lease' || end.stage === 'bed_busy', about = row === undefined ? 'an update' : `${row.kind} ${row.name}, ${row.was ?? 'of an unknown version'}, the Hub has ${row.wanted}`;
  const failure: Failure = { kind: busy ? 'environment_busy' : 'environment_old', bed: environment, ...(row === undefined ? {} : { ...(before ?? row.was ? { was: (before ?? row.was)! } : {}), needed: row.wanted, ...(row.was === null ? {} : { now: row.was }) }), part: { ...(row === undefined ? {} : { kind: row.kind, name: row.name }), ...end },
    english: clip(`The test environment ${environment} was not brought up to date: ${about}. ${busy ? 'Something else is at work there' : `The update ended with ${JSON.stringify(end)}`}`, 800) };
  throw new ExitFailure(busy ? 'occupied' : 'temporarily_unavailable', '测试环境没有更新到 Hub 上在用的版本', '请管理员检查', { exitCode: SYSEXITS.EX_UNAVAILABLE, failure });
}

export async function main(argv: string[], readToken: () => Promise<string> = readTokenFromStdin, timing: RetryTiming = DEFAULT_TIMING): Promise<number> {
  try {
    const args = parseCliOptions(launchOf(argv), { hub: true, booking: false, 'round-booking': false, begins: false, updated: false, wait: false }, USAGE), updated = (args.updated?.split(',') ?? []).map((one) => one.split('=') as [string, string]);
    if ([args.booking, args['round-booking'], ...updated.map(([, run]) => run)].some((run) => run !== undefined && !RUN_ID.test(run)) || updated.some((one) => one.length !== 2)) failCall('invalid_parameters', '--booking、--round-booking 或 --updated 里不是运行编号', `写法：${USAGE}`);
    if (args.wait !== undefined && !/^[1-9][0-9]{0,2}$/.test(args.wait)) failCall('invalid_parameters', `--wait 收到 ${args.wait.slice(0, 40)}`, '写 1 到 999 的秒数');
    await ownLaunch();
    const answer = await updateEnvironment({ hub: args.hub!, bearer: await requireBearerToken(readToken), booking: args.booking, round: args['round-booking'], begins: args.begins === 'yes', updated: new Map(updated), ...(args.wait === undefined ? {} : { waitMs: Number(args.wait) * 1000 }) }, timing);
    process.stdout.write(JSON.stringify(answer) + '\n');
    return answer.schema === 'environment-update-wait@1' ? SYSEXITS.EX_TEMPFAIL : SYSEXITS.EX_OK;
  } catch (error) {
    process.stderr.write(englishCallError(error) + '\n');
    process.stdout.write(kindLine(failureOf(error)));
    return clientErrorExitCode(error);
  }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
