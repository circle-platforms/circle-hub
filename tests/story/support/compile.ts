// The compile bed of the story tests of steps 12 and 13: a Hub assembled from the real packages on a temporary PostgreSQL with
// the packs of a compile (case-compile, recompose, test-bed, a synthetic product and its build site), one synthetic test
// environment (a "bed") whose executor is a loopback gateway this file plays, and the calls a member's Circle makes to compile:
// search, book, release, force-release, open a compile, hand in plans, upload the workbook, read what the Hub dispatched and
// what came back, start a compile with the pack's start tool, say stop with its stop command, and close the compile with the
// pack's delivery tool.
//
// Everything that depends on HOW a compile is opened, handed in, dispatched or read is in this file and nowhere else: when the
// interface of a compile changes, this is the one file to change; the tests state a situation and read an effect. Everything is
// synthetic: loopback listeners, addresses of 192.0.2.0/24, invented names, scripted answers. No model is called.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import CASE_COMPILE_PACK from '../../../packs/workflow/case-compile/pack.json' with { type: 'json' };
import COMPONENT_INSTALL_PACK from '../../../packs/workflow/component-install/pack.json' with { type: 'json' };
import type { StartRunOutput, SubmitResultOutput } from '../../../contracts/src/tools.ts';
import type { z } from 'zod';
import { ExecutorDefinition } from '../../../hub/dispatch/api.ts';
import { addSyntheticExecutor } from '../../../hub/dispatch/testing/credentials.ts';
import { definition } from '../../../hub/dispatch/testing/definition.ts';
import { startEndpoint } from '../../../hub/dispatch/testing/server.ts';
import { startWebDavStub, type StubServer } from '../../../hub/connectors/testing/api.ts';
import { sha256Hex } from '../../../hub/records/api.ts';
import { osIsolationAvailable } from '../../../hub/rules/api.ts';
import type { TestUser } from '../../../hub/server/testing-real.ts';
import { IDENTITY, PACK_DIR, stage } from '../../../packs/workflow/case-compile/pack-files.ts';
import { followWorkflow } from '../../../hub/server/publication-follow.ts';
import { installLocalTools } from '../../../hub/server/cli-local-tools.ts';
import { stageRecompose } from '../../../packs/workflow/case-compile/testing/stage-recompose.ts';
import { entry } from '../../../packs/workflow/case-compile/testing/runtime.ts';
import { signTypedRuntime } from '../../../packs/workflow/case-compile/testing/typed-fixtures.ts';
import { templateDocument } from '../../../packs/workflow/case-compile/testing/template.ts';
import { INSTALL_END, StandInComponent, declareOriginal, type Kit } from './component.ts';
import { attachRecompositionFields } from '../../../packs/workflow/case-compile/testing/recompose-hub-helper.ts';
import { recordFor } from '../../../packs/workflow/case-compile/recompose/tools/submit-records.ts';
import { compileGrammar, commandIdentity } from '../../../packs/workflow/case-compile/functions/generated/skills/command-tools/command-check/grammar.ts';
import { runtimeDigest } from '../../../packs/workflow/case-compile/functions/runtime-contract.ts';
import type { PlanStep } from '../../../packs/workflow/case-compile/functions/slots.ts';
import { CONTRACT_DOC as BASE_CONTRACT, MANIFEST_DOC as BASE_MANIFEST, PROFILE_DOC as BASE_PROFILE, goodData } from '../../../packs/workflow/case-compile/functions/test-support.ts';
import { productSite, twoNameProduct, type ProductPack, type ProductSite } from '../../acceptance/support/env.ts';
import { requestHttp } from '../../acceptance/support/console.ts';
import type { Answer as McpAnswer, McpClient } from '../../acceptance/support/mcp.ts';
import { openWorld, type World } from './s05-14/world.ts';

/** Whether this machine can run the pack functions under operating-system isolation (a compile needs them). */
export const COMPILE_SKIP: string | false = (await osIsolationAvailable()) ? false : 'no operating-system isolation here: the pack functions of a compile cannot run';

export type { TestUser, World, McpClient };
export type StartAnswer = z.infer<typeof StartRunOutput>;
/** What a call that starts a run answers (start_run: a booking, a release, a compile). */
export type Answer = McpAnswer<StartAnswer>;
export type SubmitAnswer = z.infer<typeof SubmitResultOutput>;

// ---------------------------------------------------------------- the documents of the synthetic test environment

const inspectEntry = {
  ...entry('widget-seat', 'inspect', [{ name: 'query', kind: 'positional_only', required: true, default: null }]),
  typed_authority: { source: BASE_CONTRACT.effects.effect_0.source, parameters: { query: { type: 'text', role: 'device_cli' } }, effects: ['effect_0'] },
};
const CONTRACT_DOC = { ...structuredClone(BASE_CONTRACT), entries: [...structuredClone(BASE_CONTRACT.entries), inspectEntry] };
declareOriginal(CONTRACT_DOC);
/** The inventory of the one synthetic bed: two load balancers (the dispatch targets), a router, a client, a server, a console. */
export const MANIFEST_DOC = { ...BASE_MANIFEST, beds: BASE_MANIFEST.beds.map((bed) => ({ ...bed, devices: bed.devices.map((device) => ({ ...device, interfaces: [...device.ipv4, ...device.ipv6] })) })) };
/** What the environment of this world declares to run on its device before the first case of every workbook: it is cleaned, and the clean state is kept. */
export const PREPARATION = [{ object: 'widget-seat', method: 'configure', args: ['widget reset stored'] }, { object: 'widget-seat', method: 'configure', args: ['widget save'] }];
/** The rows of this world's runner template: room for a mind map of more cases than one batch holds (the template of a real runner has thousands of rows). */
const STORY_TEMPLATE_LAST_ROW = 1200;
const PROFILE_DOC = {
  ...BASE_PROFILE,
  preparation: PREPARATION,
  device_count: MANIFEST_DOC.beds[0].devices.length,
  runtime: { ...BASE_PROFILE.runtime },
  workbook: { ...BASE_PROFILE.workbook, template: templateDocument(BASE_PROFILE.workbook, BASE_PROFILE.runtime.minimum_version, CONTRACT_DOC.original.contract_sha256, undefined, STORY_TEMPLATE_LAST_ROW) },
  allowed: [...BASE_PROFILE.allowed, { object: 'widget-seat', method: 'inspect', parameters: { query: 'device_cli' }, reviewed: true }],
};

export const BED = 'bed-a';
/** The devices of the bed in the order of the inventory; the first two are the dispatch targets. */
export const DEVICES: string[] = MANIFEST_DOC.beds[0].devices.map((device) => device.name);
/** The line that closes the log of a case the device ran to its end. */
export const CLOSING = '#######   end case: ';
const FULL_BED = { devices: [{ type: 'load-balancer', count: 2 }, { type: 'router', count: 1 }, { type: 'client', count: 1 }, { type: 'server', count: 1 }, { type: 'console', count: 1 }] };
const bytes = (value: unknown): Buffer => Buffer.from(JSON.stringify(value));
export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits (with a deadline) until something is so; says what it waited for when it never was. */
export async function waitUntil(done: () => boolean | Promise<boolean>, what: string, limitMs = 60_000): Promise<void> {
  const deadline = Date.now() + limitMs;
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error('等了 ' + Math.round(limitMs / 1000) + ' 秒还是没有：' + what);
    await sleep(50);
  }
}

// ---------------------------------------------------------------- the cases of a mind map

/** One original case of a synthetic mind map. An absent autoid means the case has no number; the step is what the author wrote. */
export interface CaseSpec {
  key: string;
  autoid?: string;
  title?: string;
  step?: string;
  expected?: string;
  /** The verbatim path node in which the source leaves the partition identity to the script. */
  unnamedPartitionQuote?: string;
  /** A verbatim path node leaving the actor of a global call to the script. */
  globalFromPlanQuote?: string;
  /** An explicit original declaration, distinct from a recomposer's cited interpretation. */
  authoredExecutionContext?: { segment: string | null; identity: string };
}

/** The command line every standard case configures: in the command tree of the synthetic product, in range. */
export const GOOD_STEP = 'widget health interval pool-a 60';
/** The expected result every standard case states, quoted verbatim by its plan. */
export const GOOD_EXPECTED = '合成健康检查生效';
/** A command that is not in the command tree of the synthetic product. */
export const UNKNOWN_COMMAND = 'widget health nosuch pool-a 60';
/** A command whose second parameter is outside the range [1 - 60] its command tree declares. */
export const OUT_OF_RANGE = 'widget health interval pool-a 61';
/** A command of a level the product does not declare as configuration: it sends a request and leaves no configuration behind. */
export const REQUEST_STEP = 'widget fetch "-X GET http://192.0.2.20/a.txt"';
/** Engineering-only commands of the opt-in legacy fixture. The product's existing /commands/show policy covers the first two. */
export const ENGINEER_READ = 'show synthetic-state pool-a';
export const ENGINEER_UNAUTHORIZED_READ = 'show synthetic-details pool-a';
export const ENGINEER_CHANGE = 'engineering synthetic-adjust pool-a';
/** A specification page of the synthetic manual store (decision 229): its header names the requirement a mind map can name too. */
export const SPEC_PAGE = { path: '/spec/synthetic-12345.md', file: 'manual:file:spec/synthetic-12345.md', requirement: '12345', header: '| 需求号 | 12345 |', body: '# 合成规格书\n\n| 需求号 | 12345 |\n| 标题 | 合成取文件 |\n\n不支持 telnet 协议。\n' } as const;
/** Another one, with a blank in its name, as three of ten names of a real store have it. */
export const SPACED_PAGE = { path: '/spec/合成需求 90638 v1.2.md', file: 'manual:file:spec/合成需求 90638 v1.2.md', named: 'manual:file:spec/合成需求%2090638%20v1.2.md', requirement: '90638', body: '# 合成规格书二\n\n不支持 rlogin 协议。\n' } as const;

let serial = 0;
/** Fresh case numbers (autoids), never shared between two calls: 18 digits as the pack's configured shape wants. */
export function autoids(count: number): string[] {
  const base = 990000000000000000n + BigInt(1000 * ++serial);
  return Array.from({ length: count }, (_, k) => String(base + BigInt(k)));
}

export function standardCases(ids: readonly string[]): CaseSpec[] {
  return ids.map((autoid, k) => ({ key: String(k), autoid, title: '合成健康检查 ' + k, step: GOOD_STEP, expected: GOOD_EXPECTED }));
}

/** The mind map (KityMinder JSON) of these cases: a root and one branch per case with its step and its expected result. */
export function mindmapOf(cases: readonly CaseSpec[]): Buffer {
  return bytes({
    root: {
      data: { id: 'synthetic-map', text: '合成用例' },
      children: cases.map((one) => ({
        data: { id: 'case-' + one.key, text: one.title ?? '合成健康检查 ' + one.key, priority: 2, resource: ['合成'], auto: 'YES', ...(one.autoid === undefined ? {} : { autoid: one.autoid }), ...(one.authoredExecutionContext === undefined ? {} : { execution_context: one.authoredExecutionContext }) },
        children: [{ data: { id: 'step-' + one.key, text: one.step ?? GOOD_STEP }, children: [{ data: { id: 'expected-' + one.key, text: one.expected ?? GOOD_EXPECTED } }] }],
      })),
    },
  });
}

// ---------------------------------------------------------------- the gateway of the bed (what the executor talks to)

/** One request the Hub sent to the gateway to run a workbook on the bed. */
export interface Submission {
  request: string;
  key: string;
  digest: string;
  ids: string[];
  payload: Buffer;
}

/** What the fake gateway does. A test changes it before the Hub's next call; the bed brings it back to normal before each test. */
export interface Behaviour {
  /** The verdict the device reports for a case (default good), by autoid. */
  verdict: Map<string, 'good' | 'bad'>;
  /** The device output a case leaves in its log (default one line of its own), by autoid. */
  log: Map<string, string>;
  /** Extra named sessions the executor returns for a case, by autoid. */
  sessions?: Map<string, Record<string, string>>;
  /** The answer to a submission is lost: the request is run, the receipt never arrives. */
  loseReceipt: boolean;
  /** Seats (index in the inventory) whose device cannot be logged in to: their reads are refused. */
  loginRefused: Set<number>;
  /** Log the seats that actually refused a probe during this scenario. */
  deniedLogins: number[];
  /** The device died while the workbook ran: the cases before this position have results, the case at it started and broke off, the later ones never began; null for none. */
  diedAt: number | null;
  /** Which device was lost and since when (an ISO instant), as the gateway reports it beside the results when the device died. */
  deviceDown: { device: string; since: string } | null;
  /** Whether the gateway can clean a seat's leftovers when it is asked to (a clean/clear/reset request); false: it never clears them. */
  cleanable: boolean;
  /** Lines a seat's device still holds from an earlier run, by seat index (what the residue probes find). */
  residue: Map<number, string[]>;
  /** Every call fails at the connection. */
  down: boolean;
  /** The device is still working on the workbook it was sent: a read of its state says "working" until this is false again. */
  working: boolean;
  /** The build the devices report, unless a seat has changed its build. */
  version: string;
  versionBySeat?: Record<number, string | null>;
}

const normalBehaviour = (): Behaviour => ({ verdict: new Map(), log: new Map(), loseReceipt: false, loginRefused: new Set(), deniedLogins: [], diedAt: null, deviceDown: null, cleanable: true, residue: new Map(), down: false, working: false, version: 'Rel_FAMX_10_6_1_57' });

export interface Gateway {
  behaviour: Behaviour;
  submissions: Submission[];
  /** Counts of the lifecycle calls the Hub made to the gateway. */
  calls: { open: number; close: number; send: number; status: number; result: number; seat: number; clean: number; component: number };
  /** What runs the workbooks here, and what was installed on it. It stays as it is from one test to the next, as on a real environment. */
  component: StandInComponent;
  reset(): void;
}

interface Played extends Gateway {
  handle(name: string, args: Record<string, unknown>, response: { destroy(): void }): unknown;
}

function playGateway(registered: Record<string, any>, manifest = MANIFEST_DOC, deviceCount = manifest.beds[0].devices.length): Played {
  let running = false, away = 0;
  const gateway: Played = {
    behaviour: normalBehaviour(),
    submissions: [],
    calls: { open: 0, close: 0, send: 0, status: 0, result: 0, seat: 0, clean: 0, component: 0 },
    component: new StandInComponent(registered),
    reset() {
      gateway.behaviour = normalBehaviour();
    },
    handle(name, args, response) {
      const b = gateway.behaviour;
      if (b.down || away > 0) { away = Math.max(0, away - 1); response.destroy(); return {}; }
      const latest = gateway.submissions.at(-1);
      // A request to clean (by the tool's name or by the command it carries) clears the leftovers of a seat that can be cleaned.
      if (/clean|clear|reset|purge/i.test(name) || /^(?:clean|clear|reset|no)\b/i.test(String(args.command ?? ''))) {
        gateway.calls.clean++;
        if (b.cleanable) { if (args.seat === undefined) b.residue.clear(); else b.residue.delete(Number(args.seat)); }
        return { ok: true, output: 'DEMO#' };
      }
      // While a workbook runs its job has the lease, as at the real gateway: nobody else gets one, and the devices answer nobody else.
      if (running && !b.working) running = false;
      // What only the machine of the gateway is asked for needs no lease and is answered during a run too.
      if (name === 'inspect_slot' && args.component_only === true) { gateway.calls.component++; return { ok: true, component: gateway.component.report() }; }
      if (running && (name === 'open_slot' || name === 'inspect_seat')) return { ok: false, error: 'bed busy: a run is in progress' };
      if (name === 'open_slot') { gateway.calls.open++; return { ok: true, ticket: 'synthetic-ticket', token: 'synthetic-fence', ttl: 60000 }; }
      if (name === 'touch_slot') return { ok: true, ticket: 'synthetic-ticket', token: 'synthetic-fence', ttl: 60000 };
      if (name === 'close_slot') { gateway.calls.close++; return { ok: true }; }
      if (name === 'inspect_slot') return { ok: true, build: 'Rel_FAMX_10_6_1_57', seats: deviceCount, reachable: true, component: gateway.component.report() };
      if (name === 'inspect_seat') {
        gateway.calls.seat++;
        const seat = Number(args.seat);
        const device = manifest.beds[0].devices[seat];
        assert.ok(device);
        if (b.loginRefused.has(seat)) {
          b.deniedLogins.push(seat);
          return { ok: false, error: 'login refused' };
        }
        if (args.command === 'inspect version') {
          const version = b.versionBySeat !== undefined && Object.hasOwn(b.versionBySeat, seat) ? b.versionBySeat[seat] : b.version;
          return { output: version === null ? 'synthetic shell prompt' : 'version: ' + version };
        }
        if (args.command === 'inspect peers') return { output: ['peers:', 'name address', ...(b.residue.get(seat) ?? []), 'DEMO#'].join('\n') };
        return { output: device.interfaces.map((address) => 'address: ' + address).join('\n') };
      }
      if (name === 'send_blob') {
        gateway.calls.send++;
        const payload = Buffer.from(String(args.blob), 'base64');
        if (!gateway.component.takes(payload)) return { request: String(args.request), ok: false, error: 'the workbook was made for another rule than that of the component' };
        const sent: Submission = { request: String(args.request), key: 'synthetic-remote-' + (gateway.submissions.length + 1), digest: sha256Hex(payload), ids: args.ids as string[], payload };
        gateway.submissions.push(sent);
        running = b.working;
        if (b.loseReceipt) { response.destroy(); return {}; }
        return { request: sent.request, ok: true, key: sent.key, digest: sent.digest, ids: sent.ids };
      }
      if (name === 'install_component') {
        const made = gateway.component.install(Buffer.from(String(args.blob), 'base64')), request = String(args.request);
        if ('refused' in made) return { request, ok: false, stage: made.refused, reached_device: false, error: made.refused };
        const key = 'synthetic-install-' + String(gateway.component.installations.length), ids = (made.answer.rows as Array<{ id: string }>).map((row) => row.id);
        Object.assign(made.answer, { request, key, digest: made.digest, ids });
        // The gateway starts anew with a component: the next two calls get no answer.
        if (ids[0] === 'component') away = 2;
        return { request, ok: true, key, digest: made.digest, ids };
      }
      const installed = gateway.component.installations.find(({ answer }) => answer.key === args.key);
      if (installed !== undefined && name === 'inspect_blob') return gateway.component.working ? { state: 'working' } : { state: 'ended', exit: (installed.answer.rows as Array<{ outcome: string }>)[0]!.outcome === 'good' ? 0 : 1 };
      if (installed !== undefined && name === 'read_blob') return installed.answer;
      if (name === 'inspect_blob') { gateway.calls.status++; return b.working ? { state: 'working' } : { state: 'ended', exit: 0 }; }
      if (name === 'read_blob') {
        gateway.calls.result++;
        const ids = latest?.ids ?? [];
        const rows = ids.map((id, k) => {
          const verdict = b.verdict.get(id) ?? 'good';
          const text = b.log.get(id) ?? 'check ' + id + ' done';
          if (b.diedAt !== null && k > b.diedAt) return { id, outcome: null, log: '', stale: false };
          if (b.diedAt !== null && k === b.diedAt) return { id, outcome: null, log: 'step1 done\nERROR: lost the connection to ' + (b.deviceDown?.device ?? 'the device'), stale: false };
          return {
            id,
            outcome: verdict,
            log: text + '\n' + CLOSING + id,
            stale: false,
            ...(verdict === 'bad' ? { sessions: { 'dut0.txt': 'device session of ' + id + ': ' + text, ...b.sessions?.get(id) } } : {}),
          };
        });
        // The result names the request it answers; the workbook that was sent is not sent back.
        const { payload: _sent, ...receipt } = latest ?? ({} as Partial<Submission>);
        return { ...receipt, ownership: 'staging_directory', rows, complete: b.diedAt === null, ...(b.deviceDown === null ? {} : { device_down: b.deviceDown }) };
      }
      return {};
    },
  };
  return gateway;
}

// ---------------------------------------------------------------- what a compile is

/** What a member's Circle holds after it opened the plan run of some cases. */
export interface Compile {
  member: TestUser;
  /** The original cases, in the order of the mind map. */
  cases: CaseSpec[];
  /** The mind map as uploaded (a src: reference) and its bytes. */
  subject: string;
  original: Buffer;
  /** The booking run this compile continues. */
  booking: string;
  /** The run the plans are handed in to. */
  planRun: string;
  /** The item id of each case in the plan run, by autoid. */
  items: Map<string, string>;
  /** What start_run answered when the plan run was opened (an error answer has no run). */
  started: StartAnswer;
  options: StartOptions;
  /** The recomposition of a whole mind map (it comes before the plans); absent for a compile of one case. */
  recomposition?: { run: string; runRef: string; resultRef: string; started?: StartAnswer };
  /** What the Hub answered to the step before the plans of a whole mind map (the recomposition), when it did not accept it. */
  recomposing?: Answer | McpAnswer<SubmitAnswer>;
  /** The choices of the plans last handed in: the verification hands in the very same plans. */
  choices?: Record<string, PlanChoice>;
}

/**
 * The documents the runs of a compile carry (its inputs contract, profile and inventory), each as a reference: doc:doc:<name>, or
 * doc:doc:<name>@<sha256> with its revision. The start tool of the compile pack names them in its record for the booking.
 */
export interface CompileDocuments {
  contract: string;
  profile: string;
  inventory: string;
}

export interface StartOptions {
  member?: TestUser;
  cases: CaseSpec[];
  booking: string;
  /** Compile this one number only (autoid), leave these numbers out (exclude), or keep to this scope. */
  autoid?: string;
  exclude?: string[];
  scope?: { words: string; cases: string[] };
  /** Another mind map than the one the cases describe: these bytes are uploaded instead. */
  original?: Buffer;
  /** Open the plan run without recomposing the mind map first (false); by default a whole mind map is recomposed. */
  recompose?: boolean;
  /** Continue the recomposition of an earlier compile of this mind map instead of recomposing again (a rework, a volume of passed cases). */
  reuse?: Compile;
  /** The run this one continues, when it is not the booking (the earlier plan run of a rework). */
  predecessor?: string;
  /** The recomposition run this mind map's recomposition continues (the mind map is a new version of an earlier one). */
  recomposePredecessor?: string;
  /**
   * The compile documents of the booked environment, when it is not the bed of this world: the three references the start tool of the compile
   * names for the booking. The plan run and the verification run (and the open record the closing and stop tools read) carry these instead of
   * runner-contract, runtime-profile and bed-topology. Default: the documents of this world.
   */
  documents?: CompileDocuments;
  /**
   * The name of the booked environment, when it is not the bed of this world: the plans of this compile (handIn) and of its verification
   * (verify) write it as their bucket, which the runs check against the profile and the inventory of the environment. Default: BED.
   */
  environment?: string;
}

/** What a plan of one case looks like when it is handed in; the default is the correct plan for the case. */
export interface PlanChoice {
  /** The step the plan configures (default: the author's own step). */
  step?: string;
  /** Skip the case: the plan declares it cannot be compiled, and says what is missing. */
  skip?: { missing: string; reason?: string };
  /** Choose a device method permitted by the frozen environment. Cleanup uses the same method. */
  deviceMethod?: string;
  deviceObject?: string;
  cleanupMethod?: string;
  cleanupObject?: string;
  /** An additional device action, linked to its exact authored line unless deliberately unlinked. */
  extraDeviceCall?: { step: PlanStep; unlinked?: true };
  /** Deliberately lose the plan's binding to the accepted recomposition. */
  omitRecompositionBinding?: boolean;
  /** false: the plan writes no cleanup step (default: it undoes its step with the same command behind a "no"). */
  cleanup?: false;
}

export interface HandInOptions {
  /** The person handing in (default the member of the compile), the client session and the model that wrote the plans. */
  as?: TestUser;
  session?: string;
  model?: string;
  identity?: { model_id: string; model_family_id: string };
}

export interface Verification {
  /** The run that verifies the workbook: the one the Hub dispatches for. */
  run: string;
  started: StartAnswer;
  /** What submit_result answered for the verification run. */
  submitted: SubmitAnswer;
  /** The submission as sent (to hand in again). */
  sent: Record<string, unknown>;
  workbook: Buffer;
  /** The job the Hub dispatched, as named in the answer (absent when nothing was dispatched). */
  job?: string;
}

/** One job of a run as the member reads it (the run-export door of Circle's local tools). */
export interface JobRow {
  item: string;
  verdict: string;
  missing_fact?: string;
  missing_facts?: string[];
  next_action?: string;
  evidence?: { log?: string; sessions?: Record<string, string> };
  report_check?: { mapped_verdict?: string; [key: string]: unknown };
  [key: string]: unknown;
}
export interface Job {
  job: string;
  verification_run: string;
  plan_run: string;
  items: string[];
  ended: 'done' | 'unknown' | null;
  outcome: string;
  frozen: boolean;
  result: string | null;
  device_return: string | null;
  rows: JobRow[] | null;
  missing_facts?: Array<{ fact: string; next_action: string }>;
  member_missing_facts?: Array<{ fact: string; next_action: string }>;
  next_action?: string;
  [key: string]: unknown;
}

/** What the compile's closing tool wrote and said: the files of the delivery directory and the final reply. */
export interface Delivery {
  code: number;
  /** The tool's answer (reply, totals, hints, booking, message) as JSON. */
  out: Record<string, unknown>;
  stderr: string;
  dir: string;
  files: string[];
  /** delivery.json, the machine summary (absent when the tool wrote none). */
  summary: { cases: Array<Record<string, unknown>>; totals?: Record<string, number>; [key: string]: unknown } | null;
  /** delivery_report.md, the report a person reads (absent when the tool wrote none). */
  report: string | null;
}

export interface DeliverOptions {
  /** The booking was taken by this compile itself (the closing tool then releases it when the delivery is complete). Default true. */
  tookBooking?: boolean;
  keepBooking?: boolean;
  releaseBooking?: boolean;
}

/** One run of a local tool of the compile pack as the member's computer runs it: how it ended and what it printed. */
export interface ToolRun {
  code: number;
  stdout: string;
  stderr: string;
}

/** Where the compile's flow is when he says stop: before the workbook goes out, or while a job is on the devices. */
export type StopPoint = 'merging' | 'waiting';

/** What the compile's stop command tells, as its own JSON line has it (every part may be absent in a commit that does not tell it). */
export interface StopAnswer {
  stopped_at_step?: string;
  active_remote_jobs?: Array<{ run: string; job: string; items: string[] }>;
  active_remote_jobs_unknown?: boolean;
  environment_released?: boolean;
  booking?: { run: string; state: string; reason?: string } | null;
  /** What becomes of the bookings, a sentence for people each. */
  lines?: string[];
}

export interface Stopped extends ToolRun {
  /** The command's JSON line; null when it printed none (the commit has no such command, or it was refused). */
  said: StopAnswer | null;
}

/** What the start tool of the compile printed, and the record it wrote for the rest of the compile. */
export interface OpenedByTool extends ToolRun {
  /** The work folder the start tool ran in and wrote its record to. */
  folder: string;
  record: { estimated_minutes?: number; batches?: Array<{ batch: number; total: number; count: number; cases: string[] }>; [key: string]: unknown } | null;
}

/** One question the compile could not settle by itself, as the closing tool gathers it. */
export interface Clarification {
  autoid: string;
  /** What is missing, in the words of the question. */
  missing: string;
  /** The user who can answer it; null when the question names nobody. */
  user: string | null;
}

export interface CompileBed {
  world: World;
  admin: TestUser;
  member: TestUser;
  other: TestUser;
  product: ProductPack;
  site: ProductSite;
  gateway: Gateway;
  /** The number of the bed's executor (its booking environment) and the resource keys of the bed. */
  executor: string;
  keys: string[];
  /**
   * Opens one more loopback listener of the bed's gateway and returns its address; it is closed with the bed. It is the same stand-in: what
   * reaches any of its addresses is counted in gateway, and it answers the same way. For the address of a second verification program.
   */
  anotherGatewayAddress(): Promise<string>;
  /** An MCP connection of a person, optionally as another client session (the same connection for the same session). */
  connect(as: TestUser, session?: string): Promise<McpClient>;
  /** Closes a connection of this bed (the person's own client leaves). */
  disconnect(as: TestUser, session?: string): Promise<void>;
  scratch: string;
  /** Search the beds that fit the need of a whole bed (the search action of the test-bed workflow). */
  search(as?: TestUser): Promise<Answer>;
  /** Book the whole bed until a run releases it; the run that holds it is the booking. */
  book(as?: TestUser): Promise<{ answer: Answer; run: string }>;
  /** Release a booking through its lineage, as the member's Circle does when a compile ends or is given up. */
  release(booking: string, as?: TestUser): Promise<Answer>;
  /** The administrator's force release of every held key of the bed, with a reason. */
  forceRelease(reason: string): Promise<void>;
  /** The keys of the bed somebody holds right now: what the administrator's lease list shows. */
  held(): Promise<Array<{ key: string; owner: string; holder: string; run: string }>>;
  /** Opens the plan run of a compile (one run for the cases of one mind map); hands in nothing. */
  startCompile(options: StartOptions): Promise<Compile>;
  /** Hands in the plans of a compile (the correct plan of every case unless a choice says otherwise). */
  handIn(compile: Compile, choices?: Record<string, PlanChoice>, options?: HandInOptions): Promise<SubmitAnswer>;
  /**
   * Writes the plans of a compile as the files its pipeline collects, one a case, and hands nothing in: what the merge tool is given.
   * The plans are those handIn would hand in (the correct plan of every case unless a choice says otherwise).
   */
  writePlans(compile: Compile, directory: string, choices?: Record<string, PlanChoice>): Promise<void>;
  /** Compile one case again and only that one (what Circle does when he asks for it): a compile of that case's number alone, handed in and verified. */
  recompileOne(compile: Compile, autoid: string, choices?: Record<string, PlanChoice>): Promise<{ compile: Compile; verification: Verification; job: Job }>;
  /** After the cause of a broken-off verification is mended: what Circle does to go on (today a new compile of the same cases, handed in again and verified). */
  continueAfterRepair(compile: Compile): Promise<{ compile: Compile; verification: Verification }>;
  /** Builds the workbook of the accepted plans, uploads it, opens the verification run and hands the plans in again: the Hub then dispatches. */
  verify(compile: Compile): Promise<Verification>;
  /** Hands the verification in again (what Circle does to read the progress of a job). */
  progress(verification: Verification, as?: TestUser): Promise<SubmitAnswer>;
  /** The record of a run as its runner reads it (/run-export/<run>/run): its items, its frozen parameters and its groups. */
  runRecord(run: string, as?: TestUser): Promise<Record<string, unknown>>;
  /** The jobs of a run, as the member reads them. */
  jobs(run: string, as?: TestUser): Promise<Job[]>;
  /** Waits until the Hub's job of a verification has ended (done or unknown) and returns it. */
  settle(verification: Pick<Verification, 'run'>, as?: TestUser): Promise<Job>;
  /** Reads a stored reference through get_nodes as the member does; the text, when it is readable. */
  read(reference: string, as?: TestUser): Promise<string | null>;
  /**
   * Closes the compile the way Circle does with its delivery tool: gives it the verification runs, the model's notes on the
   * cases that did not pass (by autoid), and reads what it wrote; it also releases the booking the compile took when the delivery is complete.
   */
  deliver(compile: Compile, runs: string[], notes?: Record<string, unknown>, options?: DeliverOptions): Promise<Delivery>;
  /**
   * Tells a compile to stop the way the compile workflow does (its stop command, with the open record the workflow keeps), as this
   * person (default the member of the compile). `at` is the step the workflow is in when he says it.
   */
  stop(compile: Compile, options?: { at?: StopPoint; as?: TestUser }): Promise<Stopped>;
  /** Starts a compile of these cases the way the compile workflow's first step does (its start tool), on a booking the person holds. */
  openByTool(options: { cases: CaseSpec[]; booking: string; as?: TestUser; spec?: unknown; /** A work folder that held a compile before; a new one is made when none is given. */ folder?: string; /** Names no build, as a member who says only "compile this" does: the tool finds it out. */ noBuild?: boolean }): Promise<OpenedByTool>;
  /** The specification as the manual store serves it from now on (the original text when none is given). */
  rewriteSpec(body?: string): void;
  /** The administrator registers the rules of the bed's executor anew, as after a release of it: `release` is the digest that the rules name as their source, `facts` what they say that the executor does by itself. */
  newRules(release: string, facts?: string[]): Promise<void>;
  /**
   * The command tree of the product's build gets a newer revision on the build site (one more command, nothing a case uses) and the
   * administrator's sync reads it: the build has another knowledge root from now on. Gives the root before and the root after.
   */
  newerKnowledge(): Promise<{ before: string; after: string }>;
  /**
   * The description of one command gets a newer revision on the build site (its help text; no syntax changes) and the administrator's sync
   * reads it: the build has another knowledge root from now on, and its command catalog has the members it had. Gives the root before and after.
   */
  newerReference(): Promise<{ before: string; after: string }>;
  /**
   * The compile workflow is published again in a newer version (the same files under the next version number) and the member installs it: from now on a run of it locks another pack.
   * `installed` false: his client is connected all the while. The Hub tells it nothing, so his machine keeps the version before. Gives the version that is published.
   */
  newerPack(options?: { installed?: boolean }): Promise<string>;
  /**
   * An administrator puts a package in use at the Hub (component.ts makes them). The first time he also registers the executor that installs one. Nothing on the environment changes, nor the registered rule.
   */
  newerKit(kit: Kit): Promise<Kit>;
  /** The rule of the executor as it is registered now. */
  registeredRule(): Promise<Record<string, any>>;
  /** What the client of the member does to install a pack that the Hub publishes: it fetches the files from the Hub, checks them against the digest and puts them in the place of the ones before. */
  installPack(ref: string, digest: string): Promise<void>;
  /** The access level of one command gets another name in the command tree and the sync reads it: another root, and a command that is not the one it was. */
  newerAccess(): Promise<{ before: string; after: string }>;
  /** What the Hub answers of a run when a client asks whether a run opened now would seal the same inputs (/run-export/<run>/inputs). */
  inputsNow(run: string, as?: TestUser): Promise<{ knowledge: { sealed: { root: string }; now: { root: string } | null; changed: boolean | null; reference_changed?: true } | null }>;
  /** One local tool of the compile pack run in a work folder, as the compile workflow runs it there (paths relative to the folder; the member's token on standard input when the tool reads one). */
  inFolder(folder: string, tool: string, argv: string[], as?: TestUser): Promise<ToolRun>;
  /** Puts the bed back as a test found it: the gateway is normal and nobody holds the bed. */
  tidy(): Promise<void>;
  close(): Promise<void>;
}

/** The sentence a delivery report has for a case that did not pass, without the brackets behind it that say whose word its end is: the third cell of its row. Empty where the report has no row for it. */
export function caseCause(report: string, autoid: string): string {
  const lines = report.split('\n'), row = lines.find((line) => line.startsWith(`| ${autoid} | `)), own = lines.findIndex((line) => line.startsWith(`### ${autoid} `)), why = '- 原因：';
  // A defect of the device has a part of the report to itself.
  return (row !== undefined ? row.slice(0, -2).split(' | ')[2]! : own < 0 ? '' : lines.slice(own).find((line) => line.startsWith(why))!.slice(why.length)).replace(/（(?:由您认定是设备缺陷|这个结论是手工写入编译记录的|没有经过人工确认)）$/, '');
}

/** The last line of a printout that is a JSON object, read; null when there is none. */
export function lastJsonLine(printed: string): Record<string, unknown> | null {
  const line = printed.split('\n').map((one) => one.trim()).findLast((one) => one.startsWith('{'));
  if (line === undefined) return null;
  try {
    const value = JSON.parse(line) as unknown;
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * The questions the closing tool of a compile gathers for him when it ends, each with the case, what is missing and who answers;
 * null when its answer gathers none (a commit whose closing tool does not).
 */
export function clarificationsOf(delivery: Delivery): Clarification[] | null {
  const batch = delivery.out.clarification_batch;
  const questions = typeof batch === 'object' && batch !== null ? (batch as { questions?: unknown }).questions : undefined;
  if (!Array.isArray(questions)) return null;
  return questions.map((one) => {
    const row = one as { autoid?: unknown; missing?: unknown; audience?: { user?: unknown } };
    return { autoid: String(row.autoid ?? ''), missing: String(row.missing ?? ''), user: typeof row.audience?.user === 'string' ? row.audience.user : null };
  });
}

/**
 * Every tool of the pack is a Node process that loads the modules of the pack afresh. Node's compile cache keeps what it made of a module for the next process (215 ms for a start without it, 133 ms with it, measured
 * 2026-12-19). It lies in the temporary folder of the test file and goes with it: the cache goes by the place of a module, and the tools of a compile lie in a new place each time. In a folder that stayed, 75,649 files
 * had gathered in a day (2026-12-27). A runner gives its own for a whole run.
 */
process.env.NODE_COMPILE_CACHE ??= join(tmpdir(), 'compile');

/** One run of a local tool of the compile pack: how it ended and what it printed. */
async function runTool(argv: string[], stdin: string, cwd?: string): Promise<ToolRun> {
  const running = promisify(execFile)(process.execPath, argv, { encoding: 'utf8', ...(cwd === undefined ? {} : { cwd }) });
  running.child.stdin!.end(stdin);
  try {
    const { stdout, stderr } = await running;
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = error as { code?: number; stdout?: string; stderr?: string };
    return { code: typeof failed.code === 'number' ? failed.code : 1, stdout: failed.stdout ?? '', stderr: failed.stderr ?? '' };
  }
}

let opening: Promise<CompileBed> | null = null;

/**
 * How many cases a batch holds in the stories that need more than one batch and do not ask how large it is. The published pack has 24, so that each of these stories wrote, audited and ran 26 cases to have a second batch: every
 * case is four or five commands, each a process of its own, and ten stories took ten minutes for it (2026-12-26). step-12-flow-large and the stories of a hundred cases in step-12-compile keep the published size.
 */
export const SMALL_BATCH = 6;
/** Writes the size into the dispatch policy of a staged pack; the manifest is made from its files afterwards, or here where it is there already. */
async function batchSize(pack: string, size: number, manifest = false): Promise<void> {
  const path = 'policies/dispatch.json', file = join(pack, path), text = await readFile(file, 'utf8'), stated = /"batch_items": \d+/;
  assert.match(text, stated, 'the dispatch policy states the size of a batch');
  const bytes = Buffer.from(text.replace(stated, '"batch_items": ' + String(size)));
  await writeFile(file, bytes);
  if (!manifest) return;
  const listed = JSON.parse(await readFile(join(pack, 'pack.json'), 'utf8')) as { files: Array<{ path: string; sha256: string; size: number }> };
  Object.assign(listed.files.find((one) => one.path === path)!, { sha256: sha256Hex(bytes), size: bytes.length });
  await writeFile(join(pack, 'pack.json'), JSON.stringify(listed, null, 2) + '\n');
}

/** The one compile bed of this test file; opened on first use, with the clock the first call gives (the real one when it gives none), closed by closeCompileBed. */
interface BedOptions { now?: () => Date; /** How many cases a batch of its compile pack holds; without it, as many as in the published pack. */ batch?: number; legacyPartitionMethods?: boolean; legacyRoutePeer?: boolean; legacyEngineerReads?: boolean; mixedVersionProbes?: boolean }

export function openCompileBed(options: BedOptions = {}): Promise<CompileBed> {
  opening ??= buildBed(options);
  return opening;
}

/** An independent story world with two DUTs, eight probeable helper hosts and one passive console. */
export async function openMixedVersionCompileBed(): Promise<CompileBed> {
  return buildBed({ mixedVersionProbes: true });
}

export async function closeCompileBed(): Promise<void> {
  const open = opening;
  opening = null;
  if (open !== null) await (await open.catch(() => null))?.close();
}

async function buildBed(options: BedOptions): Promise<CompileBed> {
  const staged = await mkdtemp(join(tmpdir(), 'circle-hub-story-compile-'));
  const manifest = structuredClone(MANIFEST_DOC);
  if (options.mixedVersionProbes) {
    for (const [name, type, address] of [
      ['client1', 'client', '192.0.2.81/26'],
      ['client2', 'client', '192.0.2.82/26'],
      ['client3', 'client', '192.0.2.83/26'],
      ['server1', 'server', '192.0.2.91/26'],
      ['server2', 'server', '192.0.2.92/26'],
    ] as const) manifest.beds[0].devices.push({ name, type, product: null, ipv4: [address], ipv6: [], interfaces: [address] });
  }
  const devices = manifest.beds[0].devices;
  const need = { devices: FULL_BED.devices.map(row => ({ type: row.type, count: devices.filter(device => device.type === row.type).length })) };
  const product = await twoNameProduct();
  const site = await productSite();
  const files = site.site();
  const treeKey = site.SITE_BASE + '/command_tree-' + site.RELEASED + '.xml';
  const inverse = '<menu name="no"><menu name="widget"><menu name="health"><item name="interval"><arguments><arg name="pool" type="STRING"/></arguments></item></menu></menu><menu name="relay"><menu name="endpoint"><item name="add"><arguments><arg name="address" type="IPADDR"/><arg name="port" type="U16"/></arguments></item></menu></menu></menu>';
  let xml = Buffer.from(files[treeKey].body).toString('latin1');
  if (options.legacyEngineerReads) {
    const engineering = (name: string) => `<item name="${name}" user_level="CLI_LEVEL_ENGINEER" lock="DEMO_LOCK_NONE" func="demo_${name}" help_string="Synthetic engineering command"><arguments><arg name="pool" type="STRING" optional="NO"/></arguments><results></results></item>`;
    xml = xml.replace('</menu>\n</scope>', () => engineering('synthetic-state') + engineering('synthetic-details') + '</menu><menu name="engineering">' + engineering('synthetic-adjust') + '</menu>\n</scope>');
  }
  files[treeKey] = { ...files[treeKey], body: Buffer.from(xml.replace('</scope>', () => inverse + '</scope>'), 'latin1') };
  const compilePack = await stage(join(staged, 'case-compile'));
  // The member's machine has every pack of the Hub that has tools or roles, side by side.
  for (const name of ['command-tools', 'mindmap-format', 'case-fidelity', 'failure-attribution']) await cp(join(PACK_DIR, '..', '..', 'skill', name), join(staged, name), { recursive: true });
  if (options.batch !== undefined) await batchSize(compilePack, options.batch, true);
  const world = await openWorld({
    repositoryPacks: ['famx', 'build-site', 'test-bed', 'source-read', 'manual-store', 'component-install'],
    packs: [compilePack, await stageRecompose('recompose', join(staged, 'recompose'))],
    buildSite: files,
    stubs: true,
    mindmapSkill: true,
    workbookSkill: true,
    xmlSkill: true,
    htmlSkill: true,
    requireOsIsolation: true,
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  let endpoint: Awaited<ReturnType<typeof startEndpoint>> | undefined;
  const moreEndpoints: Array<Awaited<ReturnType<typeof startEndpoint>>> = [];
  let specStore: StubServer | undefined;
  /** What the manual store serves now: a test that rewrites the specification changes this, and the stub answers from it. */
  const specFiles: Record<string, string> = { [SPEC_PAGE.path]: SPEC_PAGE.body, [SPACED_PAGE.path]: SPACED_PAGE.body };
  /** How many newer revisions of the command tree the build site has served (newerKnowledge). */
  let revisions = 0, packs = 0;
  try {
    const hub = world.hub;
    const admin = hub.admin;
    await hub.addResource({ system_pack: 'build-site', name: '合成构建站', environment: 'test', origins: { 'build-site': hub.stubs!.buildSite.origin + site.SITE_BASE }, settings: { index_page: 'index.html' } });
    specStore = await startWebDavStub(specFiles);
    await hub.addResource({ system_pack: 'manual-store', name: '合成手册库', environment: 'test', origins: { 'manual-store': specStore.origin }, settings: { spec_folders: ['spec'] } });
    for (const active of await hub.hub.registry.activeProducts()) for (const variable of active.product.variables ?? []) await hub.records.variables.setVariable(admin.principal, variable.name, variable.default, '合成编译故事的显式部署设置');
    const synced = await hub.knowledgeSync(product.line, { options: { case_index: false } });
    assert.equal(synced.error, null, JSON.stringify(synced));
    const root = synced.builds.find((build) => build.name === site.RELEASED)?.root;
    assert.ok(root, 'the synthetic build is in the knowledge');
    const lines = [GOOD_STEP, 'relay endpoint add 192.0.2.74 80', 'no widget health interval pool-a', 'no relay endpoint add 192.0.2.74 80'];
    if (options.legacyEngineerReads) lines.push(ENGINEER_READ, ENGINEER_CHANGE, ENGINEER_UNAUTHORIZED_READ);
    const catalog = await hub.hub.knowledge.catalog(root, 'commands@1', { base: '/commands', lines });
    assert.ok(catalog);
    const grammar = compileGrammar(catalog.entries().map((one) => ({ path: '/commands/' + one.words.map(encodeURIComponent).join('/'), words: one.words, signatures: one.signatures })));
    const identities = lines.map((text) => { const found = commandIdentity(grammar, text); assert.ok(found, text); return found; });
    let contractDoc = structuredClone(CONTRACT_DOC);
    const profileDoc = structuredClone(PROFILE_DOC);
    if (options.legacyPartitionMethods) {
      // The old runner has per-call partition primitives, with no managed session or context parameter.
      const configure = contractDoc.entries.find(row => row.e === 'widget-seat' && row.f === 'configure')!;
      assert.ok(configure.typed_authority && 'line' in configure.typed_authority.parameters);
      const devices = options.legacyRoutePeer ? ['widget-seat', 'widget-peer-seat'] : ['widget-seat'];
      if (options.legacyRoutePeer) {
        contractDoc.objects.push({ name: 'widget-peer-seat', status: 'enabled' });
        profileDoc.seats.push({ ...profileDoc.seats[0]!, object: 'widget-peer-seat', device: 'dut1', ordinal: 1 });
      }
      for (const object of devices) for (const method of ['cmd_seg_config', 'cmd_seg_enable', 'cmd_config', 'cmd_enable']) {
        contractDoc.entries.push({
          ...entry(object, method, [{ name: 'line', kind: 'positional_only', required: true, default: null }]),
          dispatch: 'cmd_primitive',
          typed_authority: {
            source: configure.typed_authority.source,
            parameters: { line: structuredClone(configure.typed_authority.parameters.line) },
            effects: [...configure.typed_authority.effects],
          },
        });
        profileDoc.allowed.push({ object, method, parameters: { line: 'device_cli' }, reviewed: true });
      }
      if (options.legacyEngineerReads) {
        // The separate, exact effect permits a read and a non-read command. The
        // other registered read is absent from this effect, so its invocation is not authorized.
        contractDoc.effects.engineer = {
          source: contractDoc.effects.effect_0.source.replace(/effect_0$/, 'engineer'),
          roles: ['device_cli'], budget: 2,
          commands: [ENGINEER_READ, ENGINEER_CHANGE].map(line => identities[lines.indexOf(line)]),
          allowed_literals: [], command_roles: [],
        };
        for (const object of devices) {
          contractDoc.entries.push({
            ...entry(object, 'cmd_eng', [{ name: 'line', kind: 'positional_only', required: true, default: null }]),
            dispatch: 'cmd_primitive',
            typed_authority: {
              source: configure.typed_authority.source,
              parameters: { line: structuredClone(configure.typed_authority.parameters.line) },
              effects: ['engineer'],
            },
          });
          profileDoc.allowed.push({ object, method: 'cmd_eng', parameters: { line: 'device_cli' }, reviewed: true });
        }
      }
      contractDoc = signTypedRuntime(contractDoc);
      profileDoc.workbook.template = templateDocument(BASE_PROFILE.workbook, BASE_PROFILE.runtime.minimum_version, contractDoc.original.contract_sha256, undefined, STORY_TEMPLATE_LAST_ROW);
    }
    if (options.mixedVersionProbes) {
      profileDoc.device_count = devices.filter(device => device.type === 'load-balancer').length;
      const dutEntry = contractDoc.entries.find(row => row.e === 'widget-seat' && row.f === 'configure')!;
      contractDoc.objects.push({ name: 'widget-peer-seat', status: 'enabled' });
      contractDoc.entries.push({ ...structuredClone(dutEntry), e: 'widget-peer-seat' });
      profileDoc.seats.push({ ...profileDoc.seats[0]!, object: 'widget-peer-seat', device: 'dut1', ordinal: 1 });
      profileDoc.allowed.push({ object: 'widget-peer-seat', method: 'configure', parameters: { line: 'device_cli' }, reviewed: true });
      const hostEntry = contractDoc.entries.find(row => row.e === 'widget-host' && row.f === 'shell')!;
      for (const device of devices.filter(row => row.type !== 'load-balancer' && row.type !== 'console' && row.name !== 'client0')) {
        const object = 'widget-host-' + device.name;
        contractDoc.objects.push({ name: object, status: 'enabled' });
        contractDoc.entries.push({ ...structuredClone(hostEntry), e: object });
        profileDoc.hosts.push({ object, method: 'shell', device: device.name });
        profileDoc.allowed.push({ object, method: 'shell', parameters: { command: 'host_shell' }, reviewed: true });
      }
      contractDoc = signTypedRuntime(contractDoc);
      profileDoc.workbook.template = templateDocument(BASE_PROFILE.workbook, BASE_PROFILE.runtime.minimum_version, contractDoc.original.contract_sha256, undefined, STORY_TEMPLATE_LAST_ROW);
    }
    delete (contractDoc.effects.effect_0 as { commands?: unknown }).commands;
    contractDoc.effects.effect_0.command_scope = ['/commands/widget', '/commands/no/widget', '/commands/relay', '/commands/no/relay', ...(options.legacyPartitionMethods ? ['/commands/show'] : [])];
    contractDoc.roles.bed_address = { source: BASE_CONTRACT.effects.effect_0.source, bed_member: true } as never;
    contractDoc.effects.effect_0.roles.push('bed_address');
    contractDoc.effects.effect_0.command_roles = [1, 3].map((index) => ({ signature: identities[index].signature, position: 0, role: 'bed_address' })) as never;
    contractDoc.contract_sha256 = runtimeDigest(contractDoc);
    for (const [id, value] of [['runner-contract', contractDoc], ['runtime-profile', profileDoc], ['bed-topology', manifest]] as const) await hub.hub.docs.put(admin.principal, id, bytes(value), { fileName: id + '.json' });

    const member = await world.person('synthetic-member-a');
    const other = await world.person('synthetic-member-b');
    for (const person of [member, other]) for (const pack of ['test-bed', 'recompose', 'case-compile', 'source-read', 'component-install']) await hub.assignPack(person.principal, pack);

    // The gateway: the loopback executor the Hub dispatches to.
    const gateway = playGateway(contractDoc, manifest, profileDoc.device_count);
    if (options.mixedVersionProbes) {
      // Every probed helper answers, but its echo has no product build.
      gateway.behaviour.versionBySeat = Object.fromEntries(devices.flatMap((device, index) => device.type === 'load-balancer' || device.type === 'console' ? [] : [[index, null]]));
    }
    // The key that installs a component is another than the one that sends workbooks, and neither sees the tool of the other.
    const listenAsGateway = () => startEndpoint((key) => [...definition('x').allowed_tools, 'inspect_seat', 'install_component'].filter((tool) => tool !== (key === 'synthetic-install-key' ? 'send_blob' : 'install_component')), (name, args, response) => gateway.handle(name, args, response));
    endpoint = await listenAsGateway();
    const certification = await hub.records.artifacts.ingest({
      bytes: Buffer.from('synthetic ownership certification of the story bed'),
      mediaType: 'text/plain',
      origin: { upload: { session: 'synthetic' } },
      author: { user: admin.user.id },
      provenanceType: 'declared',
      visibility: { readers: [admin.user.id], admins: true, packs: [], shareable: false },
    });
    const raw = definition(endpoint.endpoint);
    const described = {
      ...raw,
      target: BED,
      manifest_sha256: sha256Hex(bytes(manifest)),
      resources: devices.map((device) => 'bed/' + BED + '/' + device.name),
      precheck_context: { product: product.line },
      allowed_tools: [...raw.allowed_tools, 'inspect_seat'],
      refused_tools: ['synthetic_admin_reset'],
      conditions: raw.conditions.map((condition) => (condition.pointer === '/seats' ? { ...condition, at_least: profileDoc.device_count } : condition)),
      probes: {
        devices: '/beds/0/devices',
        command_pattern: '^inspect (?:version|interfaces|peers)' + '$',
        call: { tool: 'inspect_seat', arguments: { seat: { $value: 'seat_index' }, command: { $value: 'command' }, ticket: { $value: 'lease_id' } } },
        output: '/output',
        ...(options.mixedVersionProbes ? { dispatch_targets: { type_field: '/type', types: ['load-balancer'] } } : {}),
        seats: devices.flatMap((device, index) => options.mixedVersionProbes && device.type !== 'load-balancer' ? [] : [{
          seat: device.name,
          index,
          manifest: { device: '/beds/0/devices/' + index, addresses: '/interfaces', address: '' },
          version: { command: 'inspect version', pattern: '^version: (?<value>.+)' + '$' },
          interfaces: { command: 'inspect interfaces', pattern: '^address: (?<value>.+)' + '$' },
          residue: [{ command: 'inspect peers', closing: 'DEMO#', header_patterns: ['peers:', 'name\\s+address'] }],
        }]),
      },
      result: {
        ...raw.result,
        request_id: '/request',
        ownership: { pointer: '/ownership', value: 'staging_directory', reason: '/ownership_reason' },
        log: '/log',
        log_stale: '/stale',
        sessions: '/sessions',
        closing_marker: CLOSING,
      },
      premises: { result_ownership: { version: '1', evidence: ['src:' + certification.body.sha256] } },
      proof: { ...raw.proof, package: 'case-compile', slot: 'workbook', warrant_id: 'case-compile.workbook_verified@' + CASE_COMPILE_PACK.version },
    };
    // The executor says which published documents fill the workflow's executor slots: a Hub that binds the documents of a compile to
    // the booked environment asks for it before it opens or dispatches one. A Hub whose executor definition does not know the field
    // yet is given the definition without it.
    const withDocuments = ExecutorDefinition.safeParse({ ...described, input_documents: { contract: 'runner-contract', profile: 'runtime-profile' } });
    const configured = withDocuments.success ? withDocuments.data : ExecutorDefinition.parse(described);
    const registered = await addSyntheticExecutor(hub.records, hub.hub.dispatch!.registry, admin.principal, configured, 'synthetic-dispatch-key');
    for (const person of [member, other]) await hub.records.authorizations.assignResource(admin.principal, registered.id, person.user.id);
    /** The executor that installs a component on the environment: a key of its own at the same gateway, and an answer that brings the rule of the new component along. */
    const installer = {
      ...described,
      max_bytes: 8388608,
      allowed_tools: [...raw.allowed_tools.filter((tool) => tool !== 'send_blob'), 'inspect_seat', 'install_component'],
      input_documents: { contract: 'runner-contract' },
      // A refusal that says at which stage is one, and leaves nothing open.
      receipt: { ...raw.receipt, stage: '/stage', reached_device: '/reached_device', stages: Object.fromEntries(['kit_malformed', 'signature_invalid', 'digest_mismatch', 'family_other', 'restart_unset', 'lease', 'bed_busy', 'staging'].map((stage) => [stage, 'target_rejected'])) },
      premises: { ...described.premises, request_journal: { version: '1', evidence: ['src:' + certification.body.sha256] } },
      precheck_context: { component: { observed: '/component', rule: { workflow: 'case-compile', slot: 'contract', expected: '/original/contract_sha256' } } },
      conditions: [{ pointer: '/component/schema', equals: 'component-state@1' }],
      calls: { ...raw.calls, precheck: { tool: 'inspect_slot', arguments: { component_only: true } }, submit: { ...raw.calls.submit, tool: 'install_component' } },
      result: { ...raw.result, request_id: '/request', ownership: { pointer: '/ownership', value: 'component_journal', reason: '/ownership_reason' }, log: '/log', log_stale: '/stale', closing_marker: INSTALL_END,
        document: { slot: 'contract', state: '/component/state', states: ['installed', 'already'], base: '/component/rule/base_contract_sha256', patch: '/component/rule/patch', digest: '/component/rule/contract_sha256', member: 'contract_sha256' } },
      proof: { ...raw.proof, package: 'component-install', requirement: 'install', slot: 'request', items: '/items', warrant_id: 'component-install.install@' + COMPONENT_INSTALL_PACK.version },
    };
    let installs: string | undefined;
    if (options.mixedVersionProbes) {
      // A different executor registers the helpers' read probes. It is not the
      // case-compile executor, and the passive console has no command seat at all.
      const helpers = devices.flatMap((device, index) => device.type === 'load-balancer' || device.type === 'console' ? [] : [{
        seat: device.name,
        index,
        manifest: { device: '/beds/0/devices/' + index, addresses: '/interfaces', address: '' },
        version: { command: 'inspect version', pattern: '^version: (?<value>.+)' + '$' },
        interfaces: { command: 'inspect interfaces', pattern: '^address: (?<value>.+)' + '$' },
      }]);
      const reader = await addSyntheticExecutor(hub.records, hub.hub.dispatch!.registry, admin.principal, {
        ...described,
        resources: helpers.map(seat => 'bed/' + BED + '/' + seat.seat),
        probes: { ...described.probes, dispatch_targets: { type_field: '/type', types: ['router', 'client', 'server'] }, seats: helpers },
        proof: raw.proof,
      }, 'synthetic-helper-probe-key');
      for (const person of [member, other]) await hub.records.authorizations.assignResource(admin.principal, reader.id, person.user.id);
    }

    const connected = new Map<string, McpClient>();
    const sessionKey = (as: TestUser, session?: string): string => as.user.id + '/' + (session ?? '');
    const clientOf = async (as: TestUser, session?: string): Promise<McpClient> => {
      const key = sessionKey(as, session);
      if (!connected.has(key)) connected.set(key, await world.mcp(as, session));
      return connected.get(key)!;
    };
    const inventory = { external: 'doc:doc:bed-topology' };
    // the documents of this world, unless the compile names those of the environment it was booked on
    const inputsOf = (subject: string, documents?: CompileDocuments) => ({
      subject: { reference: subject },
      contract: { external: documents?.contract ?? 'doc:doc:runner-contract' },
      profile: { external: documents?.profile ?? 'doc:doc:runtime-profile' },
      inventory: documents === undefined ? inventory : { external: documents.inventory },
    });
    const planOf = (spec: CaseSpec, original: Buffer, choice: PlanChoice | undefined, environment?: string) => {
      const data = goodData();
      if (environment !== undefined) data.bucket = environment;
      const step = choice?.step ?? spec.step ?? GOOD_STEP;
      data.steps[0].args = [step];
      if (choice?.deviceMethod !== undefined) data.steps[0].method = choice.deviceMethod;
      if (choice?.deviceObject !== undefined) data.steps[0].object = choice.deviceObject;
      // the case undoes what it configured: the same command without its last word (the value), behind a "no"
      if (choice?.cleanup !== false) data.steps.push({ object: choice?.cleanupObject ?? choice?.deviceObject ?? 'widget-seat', method: choice?.cleanupMethod ?? choice?.deviceMethod ?? 'configure', args: ['no ' + step.split(' ').slice(0, -1).join(' ')], keywords: {}, cleanup: true });
      const extra = choice?.extraDeviceCall?.step;
      if (extra?.cleanup) data.steps.push(structuredClone(extra));
      else if (extra) {
        data.steps.splice(1, 0, structuredClone(extra));
        data.expects[0].after = 2;
      }
      data.expects[0].text = spec.expected ?? GOOD_EXPECTED;
      data.expects[0].quote = { reference: 'src:' + sha256Hex(original) + '/kityminder@1/n/expected-' + spec.key, text: spec.expected ?? GOOD_EXPECTED };
      return { text: '合成计划', quotes: [data.expects[0].quote], data };
    };
    const submission = (compile: Compile, run: string, frozen: StartAnswer, choices: Record<string, PlanChoice> = {}) => ({
      run,
      model: 'synthetic-scripted-model',
      items: (frozen.run?.items ?? []).map((item) => {
        const autoid = String((item.fields as Record<string, unknown>).autoid ?? '');
        const spec = compile.cases.find((one) => one.autoid === autoid)!;
        const choice = choices[autoid];
        if (choice?.skip !== undefined) {
          return { item: item.id, handling: 'skipped', reason: choice.skip.reason ?? '资料定不了：' + choice.skip.missing, missing: choice.skip.missing, exit: { action: 'request', request_kind: 'clarification', audience: { user: compile.member.user.id }, due: new Date(Date.now() + 86_400_000).toISOString() } };
        }
        const plan = planOf(spec, compile.original, choice, compile.options.environment);
        if (choice?.extraDeviceCall) {
          const fields = item.fields as { recomposition?: { record?: { traceability?: { source_atoms?: Array<{ kind: string; id: string; text: string }> } } } };
          const actions = fields.recomposition?.record?.traceability?.source_atoms?.filter(atom => atom.kind === 'action');
          assert.ok(actions, 'the original action references are frozen in the plan run');
          const link = (step: PlanStep) => {
            const matches = actions.filter(atom => atom.text.trim() === step.args[0]);
            assert.equal(matches.length, 1, 'each device action has its own original line');
            step.author_step_refs = [matches[0]!.id];
          };
          link(plan.data.steps[0]!);
          if (!choice.extraDeviceCall.unlinked) link(choice.extraDeviceCall.step.cleanup ? plan.data.steps.at(-1)! : plan.data.steps[1]!);
        }
        if (compile.recomposition !== undefined) attachRecompositionFields(item, compile.recomposition.resultRef, plan.data);
        if (choice?.omitRecompositionBinding) delete plan.data.recomposition;
        return { item: item.id, handling: 'handled', context: sha256Hex('context of ' + item.id + ' ' + JSON.stringify(plan.data)), slots: { plan: [plan] } };
      }),
    });
    const stagedTool = (name: string): string => join(compilePack, 'tools', name);
    // The administrator's sync with --recheck: the sources of a build that has a root are read again, and it is produced again when one changed.
    const rootNow = async (): Promise<string> => {
      const again = await hub.knowledgeSync(product.line, { options: { case_index: false }, recheck: true, maxAgeSeconds: 0 });
      assert.equal(again.error, null, JSON.stringify(again));
      const found = again.builds.find((build) => build.name === site.RELEASED)?.root;
      assert.ok(found, 'the synthetic build is in the knowledge');
      return found;
    };
    const verified: Array<{ run: string; as: TestUser }> = [];

    const open: CompileBed = {
      world, admin, member, other, product, site, gateway, executor: registered.id, keys: configured.resources, scratch: staged,
      connect: clientOf,
      async anotherGatewayAddress() {
        const listener = await listenAsGateway();
        moreEndpoints.push(listener);
        return listener.endpoint;
      },
      async disconnect(as, session) {
        const key = sessionKey(as, session);
        await connected.get(key)?.close().catch(() => undefined);
        connected.delete(key);
      },
      async search(as = member) {
        return (await clientOf(as)).call('start_run', { pack: 'test-bed', inputs: { inventory }, parameters: { action: 'search', need } });
      },
      async book(as = member) {
        const answer = await (await clientOf(as)).call('start_run', { pack: 'test-bed', inputs: { inventory }, parameters: { action: 'acquire', bed: BED, need } });
        return { answer, run: answer.out.run?.run ?? '' };
      },
      async release(booking, as = member) {
        return (await clientOf(as)).call('start_run', { pack: 'test-bed', inputs: { inventory }, predecessor: booking, parameters: { action: 'release', booking } });
      },
      async forceRelease(reason) {
        const held = await open.held();
        if (held.length > 0) await hub.leases.forceRelease({ keys: held.map((row) => row.key), by: admin.principal.id, reason });
      },
      async held() {
        const listing = await world.cli(admin, ['lease', 'list', '--prefix', 'bed/' + BED + '/']);
        assert.equal(listing.code, 0, listing.text);
        return listing.out.map((line) => line.split('\t')).filter((cols) => cols[2] !== undefined && cols[2] !== '空闲').map((cols) => ({ key: cols[0], owner: cols[1], holder: cols[2], run: cols[3] ?? '' }));
      },
      async startCompile(options) {
        const owner = options.member ?? member;
        const client = await clientOf(owner);
        const original = options.original ?? mindmapOf(options.cases);
        const subject = await client.upload(original, 'synthetic-cases.json');
        const parameters: Record<string, unknown> = {};
        if (options.autoid !== undefined) parameters.autoid = options.autoid;
        if (options.exclude !== undefined) parameters.exclude = options.exclude;
        if (options.scope !== undefined) parameters.scope = options.scope;
        // A whole mind map is recomposed first, case by case (one case compiled by its number needs no recomposition).
        let recomposition: Compile['recomposition'] = options.reuse?.recomposition;
        let recomposing: Answer | McpAnswer<SubmitAnswer> | undefined;
        if (recomposition === undefined && options.autoid === undefined && options.recompose !== false) {
          recomposing = await client.call('start_run', { pack: 'recompose', product: product.names[0], build: site.RELEASED, ...(options.recomposePredecessor === undefined ? {} : { predecessor: options.recomposePredecessor }), inputs: { subject: { reference: subject } } });
          if (!recomposing.isError) {
            const recomposed = await client.call('submit_result', {
              run: recomposing.out.run!.run,
              model: 'synthetic-scripted-model',
              items: recomposing.out.run!.items.map((item) => {
                const atoms = Array.isArray((item.fields as Record<string, unknown>).atoms) ? ((item.fields as Record<string, unknown>).atoms as Array<{ reference?: string }>) : [];
                const fields = item.fields as Record<string, unknown>;
                const spec = options.cases.find(one => one.autoid === fields.case_id);
                const quote = spec?.unnamedPartitionQuote ?? spec?.globalFromPlanQuote;
                let executionContext: { segment: { named: false } | null; identity: { from_plan: true }; depth: number; quote: string } | undefined;
                if (quote !== undefined) {
                  assert.ok(Array.isArray(fields.path));
                  const depth = fields.path.indexOf(quote);
                  assert.ok(depth >= 0, 'the recomposition cites the original scope path node');
                  executionContext = { segment: spec?.unnamedPartitionQuote !== undefined ? { named: false } : null, identity: { from_plan: true }, depth, quote };
                }
                const data = recordFor(item as never, { method: { kind: 'declared', text: '配置健康检查命令后核对预期输出', sources: [atoms[0]?.reference ?? item.location], basis: '作者步骤已给出可执行命令和预期输出' }, ...(executionContext === undefined ? {} : { execution_context: executionContext }) }, 'synthetic-scripted-model');
                return { item: item.id, handling: 'handled', context: sha256Hex('recomposition context of ' + item.id + ' ' + JSON.stringify(data.traceability?.source_atoms)), slots: { record: [{ text: '合成重组判断', quotes: ((data.traceability?.source_atoms ?? []) as Array<{ quote_ref: string; text: string }>).map((one) => ({ reference: one.quote_ref, text: one.text })), data }] } };
              }),
            });
            if (recomposed.out.acceptance === 'accepted') recomposition = { run: recomposing.out.run!.run, runRef: recomposing.out.record!, resultRef: recomposed.out.record!, started: recomposing.out };
            else recomposing = recomposed;
          }
        }
        const started = await client.call('start_run', {
          pack: 'case-compile',
          product: product.names[0],
          build: site.RELEASED,
          predecessor: options.predecessor ?? options.booking,
          inputs: { ...inputsOf(subject, options.documents), ...(recomposition === undefined ? {} : { recomposition_run: { reference: recomposition.runRef }, recomposition_result: { reference: recomposition.resultRef } }) },
          ...(Object.keys(parameters).length === 0 ? {} : { parameters }),
        });
        const compile: Compile = { member: owner, cases: options.cases, subject, original, booking: options.booking, planRun: started.out.run?.run ?? '', items: new Map(), started: started.out, options, ...(recomposition === undefined ? {} : { recomposition }), ...(recomposing === undefined || recomposing.out.acceptance === 'accepted' ? {} : { recomposing }) };
        for (const item of started.out.run?.items ?? []) compile.items.set(String((item.fields as Record<string, unknown>).autoid ?? ''), item.id);
        return compile;
      },
      async handIn(compile, choices = {}, options = {}) {
        compile.choices = choices;
        const handed = { ...submission(compile, compile.planRun, compile.started, choices), ...(options.model === undefined ? {} : { model: options.model }), ...(options.identity === undefined ? {} : { model_identity: options.identity }) };
        const answer = await (await clientOf(options.as ?? compile.member, options.session)).call('submit_result', handed);
        return answer.out;
      },
      async writePlans(compile, directory, choices = {}) {
        compile.choices = choices;
        await mkdir(directory, { recursive: true });
        for (const [k, item] of submission(compile, compile.planRun, compile.started, choices).items.entries()) await writeFile(join(directory, String(k).padStart(3, '0') + '.json'), JSON.stringify(item));
      },
      async recompileOne(compile, autoid, choices) {
        const { documents, environment } = compile.options;
        const one = await open.startCompile({ cases: compile.cases, booking: compile.booking, autoid, ...(documents === undefined ? {} : { documents }), ...(environment === undefined ? {} : { environment }) });
        assert.ok(one.planRun, '只编这一条的编译开得出来：' + JSON.stringify(one.started.errors));
        await open.handIn(one, choices ?? compile.choices ?? {});
        const verification = await open.verify(one);
        return { compile: one, verification, job: await open.settle(verification) };
      },
      async continueAfterRepair(compile) {
        const next = await open.startCompile({ ...compile.options, reuse: compile, predecessor: compile.planRun });
        await open.handIn(next, compile.choices ?? {});
        return { compile: next, verification: await open.verify(next) };
      },
      async verify(compile) {
        const client = await clientOf(compile.member);
        const directory = await mkdtemp(join(staged, 'verify-'));
        const fetching = promisify(execFile)(process.execPath, [stagedTool('fetch-run.ts'), '--hub', hub.mcpUrl, '--run', compile.planRun, '--out', directory], { encoding: 'utf8' });
        fetching.child.stdin!.end(compile.member.token);
        await fetching;
        const output = join(directory, 'case.xlsx');
        const argv = ['run', 'result', 'submission'].flatMap((name) => ['--' + name, name === 'run' ? directory : join(directory, name + '.json')]);
        const receipt = JSON.parse(execFileSync(process.execPath, [stagedTool('generate-workbook.ts'), ...argv, '--out', output], { encoding: 'utf8' }));
        const workbook = await readFile(output);
        assert.equal(receipt.sha256, sha256Hex(workbook));
        const reference = await client.upload(workbook, 'synthetic-cases.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        const parameters: Record<string, unknown> = { plan_run: compile.planRun };
        const { autoid, exclude, scope } = compile.options;
        if (autoid !== undefined) parameters.autoid = autoid;
        if (exclude !== undefined) parameters.exclude = exclude;
        if (scope !== undefined) parameters.scope = scope;
        const started = await client.call('start_run', {
          pack: 'case-compile',
          product: product.names[0],
          build: site.RELEASED,
          predecessor: compile.planRun,
          inputs: {
            ...inputsOf(compile.subject, compile.options.documents),
            workbook: { reference },
            ...(compile.recomposition === undefined ? {} : { recomposition_run: { reference: compile.recomposition.runRef }, recomposition_result: { reference: compile.recomposition.resultRef } }),
            ...(compile.items.size > 1 ? { plan_result: { run: compile.planRun } } : {}),
          },
          parameters,
        });
        assert.equal(started.isError, false, JSON.stringify(started.out.errors));
        const run = started.out.run!.run;
        const sent = submission(compile, run, started.out, compile.choices ?? {});
        const submitted = (await client.call('submit_result', sent)).out;
        const job = submitted.dispatch?.find((note) => note.job !== undefined)?.job;
        verified.push({ run, as: compile.member });
        return { run, started: started.out, submitted, sent, workbook, ...(job === undefined ? {} : { job }) };
      },
      async progress(verification, as = member) {
        return (await (await clientOf(as)).call('submit_result', verification.sent)).out;
      },
      async deliver(compile, runs, notes = {}, options = {}) {
        const directory = await mkdtemp(join(staged, 'deliver-'));
        const openFile = join(directory, 'open-compile.json');
        await writeFile(openFile, JSON.stringify({
          schema: 'open-compile@1',
          ready: true,
          plan_run: compile.planRun,
          ...(compile.recomposition === undefined ? {} : { recompose_run: compile.recomposition.run }),
          booking: compile.booking,
          ...(options.tookBooking === false ? {} : { booking_acquired: true }),
          inventory: compile.options.documents?.inventory ?? 'doc:doc:bed-topology',
        }));
        const notesFile = join(directory, 'notes.json');
        await writeFile(notesFile, JSON.stringify({ cases: notes }));
        const out = join(directory, 'out');
        const argv = [stagedTool('assemble-delivery.ts'), '--hub', hub.mcpUrl, '--runs', runs.join(','), ...(compile.recomposition === undefined ? [] : ['--recompose', compile.recomposition.run]), '--notes', notesFile, '--open', openFile, '--out', out, '--name', '合成编译',
          ...(options.keepBooking ? ['--keep-booking', 'yes'] : []), ...(options.releaseBooking ? ['--release-booking', 'yes'] : [])];
        const running = promisify(execFile)(process.execPath, argv, { encoding: 'utf8' });
        running.child.stdin!.end(compile.member.token);
        let code = 0, stdout = '', stderr = '';
        try { ({ stdout, stderr } = await running); } catch (error) { const failed = error as { code?: number; stdout?: string; stderr?: string }; code = typeof failed.code === 'number' ? failed.code : 1; stdout = failed.stdout ?? ''; stderr = failed.stderr ?? ''; }
        let parsed: Record<string, unknown> = {};
        try { parsed = JSON.parse(stdout) as Record<string, unknown>; } catch { /* the tool said nothing in JSON */ }
        const written = await readdir(out).catch(() => [] as string[]);
        const text = async (name: string) => (written.includes(name) ? readFile(join(out, name), 'utf8') : null);
        const summary = await text('delivery.json');
        return { code, out: parsed, stderr, dir: out, files: written, summary: summary === null ? null : JSON.parse(summary), report: await text('delivery_report.md') };
      },
      async stop(compile, options = {}) {
        const directory = await mkdtemp(join(staged, 'stop-'));
        // what the workflow keeps beside its state: the open record (which booking the compile took) and, once it is in a step, a checkpoint
        const openFile = join(directory, 'open-compile.json');
        await writeFile(openFile, JSON.stringify({ schema: 'open-compile@1', ready: true, plan_run: compile.planRun, ...(compile.recomposition === undefined ? {} : { recompose_run: compile.recomposition.run }), booking: compile.booking, booking_acquired: true, inventory: compile.options.documents?.inventory ?? 'doc:doc:bed-topology' }));
        const state = join(directory, 'pipeline.json');
        if (options.at !== undefined) {
          const checkpoint = { schema: 'compile-checkpoint@1', node: options.at === 'merging' ? 'merge_step' : 'wait_returns', idempotency: {}, refusals: 0, verified: 0, counted_refusals: [], resubmitted_merges: {}, stopped_unsent: {}, batch_merges: {} };
          await runTool([stagedTool('pipeline.ts'), 'checkpoint', '--state', state, '--result', Buffer.from(JSON.stringify(checkpoint)).toString('base64')], '');
        }
        const ran = await runTool([stagedTool('pipeline.ts'), 'stop', '--state', state, '--hub', hub.mcpUrl, '--open', openFile], (options.as ?? compile.member).token + '\n');
        return { ...ran, said: lastJsonLine(ran.stdout) as StopAnswer | null };
      },
      async openByTool(options) {
        const owner = options.as ?? member;
        const subject = await (await clientOf(owner)).upload(mindmapOf(options.cases), 'synthetic-cases.json');
        const folder = options.folder ?? (await mkdtemp(join(staged, 'open-'))), out = join(folder, 'open-compile.json'), specFile = join(folder, 'spec.json');
        if (options.spec !== undefined) await writeFile(specFile, JSON.stringify(options.spec));
        const ran = await runTool([stagedTool('open-compile.ts'), '--hub', hub.mcpUrl, '--subject', subject, '--product', product.names[0], ...(options.noBuild ? [] : ['--build', site.RELEASED]), '--booking', options.booking, '--booking-acquired', 'yes', '--out', out, '--judge', 'model', ...(options.spec === undefined ? [] : ['--spec', specFile])], owner.token + '\n\n\n');
        const written = await readFile(out, 'utf8').catch(() => null);
        return { ...ran, folder, record: written === null ? null : (JSON.parse(written) as OpenedByTool['record']) };
      },
      rewriteSpec(body) { specFiles[SPEC_PAGE.path] = body ?? SPEC_PAGE.body; },
      async newRules(release, facts) {
        const rules = structuredClone(contractDoc);
        rules.effects.effect_0.source = rules.effects.effect_0.source.replace(/[0-9a-f]{64}/, release);
        if (facts !== undefined) Object.assign(rules.runtime, { block_model: { facts } });
        rules.contract_sha256 = runtimeDigest(rules);
        await hub.hub.docs.put(admin.principal, 'runner-contract', bytes(rules), { fileName: 'runner-contract.json' });
      },
      async newerReference() {
        const before = await rootNow();
        revisions += 1;
        // the description of one command, none of its syntax: the help text the command tree gives beside the command
        const tree = Buffer.from(files[treeKey].body).toString('latin1');
        const described = tree.replace(/help_string="retries \(synthetic[^"]*\)"/, () => 'help_string="retries (synthetic, revision ' + String(revisions) + ')"');
        assert.notEqual(described, tree, 'the synthetic command tree describes the command retries');
        files[treeKey] = { ...files[treeKey], body: Buffer.from(described, 'latin1') };
        const after = await rootNow();
        assert.notEqual(after, before, 'the newer description gave the build another knowledge root');
        return { before, after };
      },
      async newerAccess() {
        const before = await rootNow();
        const tree = Buffer.from(files[treeKey].body).toString('latin1');
        // the item retries alone: its level, as the command tree declares it for the command
        const levelled = tree.replace(/(<item name="retries"[^>]*user_level=")DEMO_LEVEL_CONFIG(")/, (_all, head: string, tail: string) => head + 'DEMO_LEVEL_ENABLE' + tail);
        assert.notEqual(levelled, tree, 'the synthetic command tree gives the command retries the level DEMO_LEVEL_CONFIG');
        files[treeKey] = { ...files[treeKey], body: Buffer.from(levelled, 'latin1') };
        const after = await rootNow();
        assert.notEqual(after, before, 'the other access level gave the build another knowledge root');
        return { before, after };
      },
      async inputsNow(run, as = member) {
        const reply = await requestHttp(hub.port, '/run-export/' + run + '/inputs', { headers: { authorization: 'Bearer ' + as.token } });
        assert.equal(reply.status, 200, 'the inputs of ' + run + ': ' + reply.body.slice(0, 300));
        return JSON.parse(reply.body) as Awaited<ReturnType<CompileBed['inputsNow']>>;
      },
      async newerPack({ installed = true } = {}) {
        packs += 1;
        // The pack as its next version, made the way a release makes it: one edit of the version and pack-files.ts --write. It is done in a copy of
        // the pack's directory that has the repository beside it, because the generator of the typed samples reads the Hub's parsers.
        const root = join(staged, 'newer-' + String(packs)), copy = join(root, 'packs', 'workflow', 'case-compile'), directory = join(staged, 'case-compile-newer-' + String(packs));
        await mkdir(join(root, 'packs', 'workflow'), { recursive: true });
        await cp(PACK_DIR, copy, { recursive: true });
        if (options.batch !== undefined) await batchSize(copy, options.batch);
        for (const name of ['hub', 'contracts', 'node_modules']) {
          const target = fileURLToPath(new URL('../../../' + name, import.meta.url));
          await symlink(existsSync(target) ? target : fileURLToPath(new URL('../../../../' + name, import.meta.url)), join(root, name));
        }
        const tool = join(copy, 'pack-files.ts'), source = await readFile(tool, 'utf8'), stated = "version: '" + IDENTITY.version + "'";
        const [major, minor, patch] = IDENTITY.version.split('.').map(Number);
        assert.ok(source.includes(stated), 'pack-files.ts states the version of the pack');
        const version = [major, minor, patch! + packs].join('.');
        await writeFile(tool, source.replace(stated, () => "version: '" + version + "'"));
        await mkdir(directory);
        for (const argv of [['--write'], ['--stage', directory]]) execFileSync(process.execPath, [tool, ...argv], { stdio: 'pipe' });
        // as `circle-hub pack publish` does (decision 204): the test environments follow the version just published
        const published = await hub.publishPack(directory), opened = await hub.hub.registry.open(published.digest);
        assert.ok(opened !== null, 'the version just published can be opened');
        await followWorkflow(hub.hub.dispatch!.registry, opened, admin.principal);
        // the member installs the version the Hub publishes now, as the start tool asks of whoever has an older one
        if (installed) await cp(directory, compilePack, { recursive: true });
        return version;
      },
      async newerKit(kit) {
        if (installs === undefined) {
          installs = (await addSyntheticExecutor(hub.records, hub.hub.dispatch!.registry, admin.principal, ExecutorDefinition.parse(installer), 'synthetic-install-key')).id;
          for (const person of [member, other]) await hub.records.authorizations.assignResource(admin.principal, installs, person.user.id);
        }
        await hub.hub.docs.put(admin.principal, kit.document, kit.file, { fileName: 'kit.json' });
        return kit;
      },
      async registeredRule() { return JSON.parse(Buffer.from((await hub.records.objects.get((await hub.hub.docs.show('runner-contract'))!.sha256))!).toString('utf8')); },
      async installPack(ref, digest) {
        const into = await mkdtemp(join(staged, 'install-')), place = join(staged, ref.split('@')[0]!);
        await installLocalTools(ref, digest, into, new URL(hub.mcpUrl), member.token);
        await rm(place, { recursive: true, force: true });
        await rename(join(into, ref), place);
      },
      async newerKnowledge() {
        const before = await rootNow();
        revisions += 1;
        const tree = Buffer.from(files[treeKey].body).toString('latin1');
        files[treeKey] = { ...files[treeKey], body: Buffer.from(tree.replace('</scope>', () => '<menu name="revision"><item name="mark' + String(revisions) + '"><arguments><arg name="note" type="STRING"/></arguments></item></menu></scope>'), 'latin1') };
        const after = await rootNow();
        assert.notEqual(after, before, 'the newer command tree gave the build another knowledge root');
        return { before, after };
      },
      inFolder(folder, tool, argv, as) {
        return runTool([stagedTool(tool), ...argv.map((word) => (word === '%HUB_URL%' ? hub.mcpUrl : word))], as === undefined ? '' : as.token + '\n', folder);
      },
      async runRecord(run, as = member) {
        const reply = await requestHttp(hub.port, '/run-export/' + run + '/run', { headers: { authorization: 'Bearer ' + as.token } });
        assert.equal(reply.status, 200, 'the record of ' + run + ': ' + reply.body.slice(0, 300));
        return (JSON.parse(reply.body) as { run: Record<string, unknown> }).run;
      },
      async jobs(run, as = member) {
        const reply = await requestHttp(hub.port, '/run-export/' + run + '/jobs', { headers: { authorization: 'Bearer ' + as.token } });
        assert.equal(reply.status, 200, 'the jobs of ' + run + ': ' + reply.body.slice(0, 300));
        return (JSON.parse(reply.body) as { jobs: Job[] }).jobs;
      },
      async settle(verification, as = member) {
        let last: Job | undefined;
        for (let tries = 0; tries < 1200; tries++) {
          last = (await open.jobs(verification.run, as)).at(-1);
          if (last !== undefined && last.ended !== null) return last;
          await sleep(50);
        }
        throw new Error('the job of ' + verification.run + ' did not end: ' + JSON.stringify(last ?? 'no job was dispatched'));
      },
      async read(reference, as = member) {
        const answer = await (await clientOf(as)).call('get_nodes', { reference });
        return answer.isError ? null : answer.out.content?.text ?? null;
      },
      async tidy() {
        gateway.reset();
        // A job that was left frozen (its effect unknown) blocks the bed until an administrator disposes of it: the story's own clean-up.
        for (const { run, as } of verified.splice(0)) {
          for (const job of await open.jobs(run, as).catch(() => [] as Job[])) {
            if (job.frozen) await hub.hub.dispatch!.dispose(admin.principal, job.job, { choice: 'mark_failed', reason: '合成编译故事：清理上一个情形留下的冻结', acceptPossibleDuplicateEffects: true }).catch(() => undefined);
          }
        }
        await open.forceRelease('合成编译故事：每个情形开始前放回原状');
      },
      async close() {
        for (const client of connected.values()) await client.close().catch(() => undefined);
        for (const listener of moreEndpoints) await listener.close().catch(() => undefined);
        await endpoint?.close().catch(() => undefined);
        await specStore?.close().catch(() => undefined);
        await world.close().catch(() => undefined);
        await rm(staged, { recursive: true, force: true });
      },
    };
    return open;
  } catch (error) {
    await endpoint?.close().catch(() => undefined);
    await specStore?.close().catch(() => undefined);
    await world.close().catch(() => undefined);
    await rm(staged, { recursive: true, force: true });
    throw error;
  }
}
