// A synthetic merge run with plans of a given size: what the projection freezes for its workbook, and what the Hub hands the pack for each case of it.
import { projectItems } from '../functions/project.ts';
import { generateWorkbookSet, GENERATOR, type GenerationInput } from '../functions/generate.ts';
import { checkInput } from '../functions/plan-boundary.ts';
import { planCommands } from '../functions/plan-commands.ts';
import type { PlanSlots } from '../functions/slots.ts';
import { bedsOf, COMMAND_CATALOG, CONTRACT_DOC, contractOf, goodData, MANIFEST_DOC, packObjects, PROFILE_DOC } from '../functions/test-support.ts';
import { parseProfile } from '../functions/profile.ts';
import { isRecord } from '../functions/text.ts';
import FORMAT from '../tables/workbook-format.json' with { type: 'json' };
import { frozenRun } from './frozen-run.ts';
import { mindmapSubject } from './parsed-mindmap.ts';
import { TEMPLATE_HEADER_ROW, templateDocument } from './template.ts';
import { coreModel, digest } from './workbook-model.ts';

/** The synthetic profile with a template of so many rows. */
const withRows = (rows: number): typeof PROFILE_DOC => ({ ...PROFILE_DOC, workbook: { ...PROFILE_DOC.workbook, template: templateDocument(PROFILE_DOC.workbook, CONTRACT_DOC.runtime.minimum_version, CONTRACT_DOC.original.contract_sha256, TEMPLATE_HEADER_ROW, rows) } });
const PLAN_RUN = 'run_00000000000000000000000000', BUILD = 'Fixture_Build_A', STEP_CHARS = 1900;
/** What a case brings beside its plan in a real batch: about 146 KB of command catalog, the same commands in most of the cases. */
const CATALOG_BYTES = 146_000;
const words = 'alpha bravo charlie delta echo foxtrot golf hotel india juliett kilo lima mike november oscar papa quebec romeo sierra tango uniform victor whiskey xray yankee zulu'.split(' ');
/** Words in an order of their own for every seed: text that repeats no other. */
function prose(seed: number, chars: number): string {
  let state = seed * 2654435761 >>> 0, text = '';
  while (text.length < chars) { state = Math.imul(state ^ state >>> 15, 2246822519) + 1013904223 >>> 0; text += `${words[state % words.length]}${state >>> 8 & 1023} `; }
  return text.slice(0, chars).trimEnd();
}
const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));

export interface LargeMerge {
  /** The input of a subject builder for each case, as the Hub makes it, without the documents all of them share. */
  inputs: Array<Record<string, unknown>>;
  objects: Record<string, unknown>;
  recipes: GenerationInput[];
  /** What the projection of the merge run is given, and the group it froze. `planBytes`: the bytes of the plans. */
  start: Record<string, unknown>;
  group: Record<string, any>;
  planBytes: number;
  sha256: string;
}
/** `stepChars`: how long a line of a plan is, by which its bytes are more or fewer rows. `templateRows`: as many as a workbook may have where nothing is said. */
export function largeMerge(cases: number, planBytes: number, { stepChars = STEP_CHARS, templateRows = FORMAT.max_rows }: { stepChars?: number; templateRows?: number } = {}): LargeMerge {
  const PROFILE = withRows(templateRows);
  const subject = mindmapSubject(Array.from({ length: cases }, (_, k) => ({ id: `case-${k + 1}`, autoid: String(990000000000000100n + BigInt(k)), title: `合成用例 ${k + 1}`, step: '配置健康检查间隔', expect: '健康检查间隔设置成功' })));
  const documents = [{ slot: 'contract', model: CONTRACT_DOC }, { slot: 'inventory', model: MANIFEST_DOC }, { slot: 'profile', model: PROFILE }];
  const objects = packObjects(documents.map(({ slot, model }) => [slot, model])), digests = Object.keys(objects);
  let started: Record<string, unknown> = {};
  const start = (parameters: Record<string, unknown>, extra: unknown[]): Record<string, any> => {
    const context = { product: 'widget', root: COMMAND_CATALOG.root, build: BUILD, product_pack_digest: 'c'.repeat(64), leases: { now: '2026-10-23T02:00:00.000Z', entries: [] } };
    const items = Array.from({ length: cases }, (_, k) => ({ id: `recompose-${k + 1}`, fields: { source_ref: `src:${subject.sha256}`, node: `n/case-${k + 1}` } }));
    const recomposed = { slot: 'recomposition_run', external: null, meta: { kind: 'run', record: 'f'.repeat(64) }, model: { kind: 'run', body: { ...context, run: 'run_recompose', pack: 'recompose@1.3.2', pack_digest: 'd'.repeat(64), predecessor: null, items } } };
    started = { inputs: [{ slot: 'subject', ...subject }, ...documents.map((row, k) => ({ ...row, sha256: digests[k] })), recomposed, ...extra], parameters, context: { ...context, late_inputs: [{ slot: 'recomposition_result', run: 'run_recompose' }] } };
    const out = projectItems(started);
    if (!isRecord(out) || out.error !== undefined) throw new Error(JSON.stringify(out));
    return out;
  };
  const contract = contractOf(), profile = parseProfile(PROFILE, contract, bedsOf()); if (!profile.ok) throw new Error('invalid synthetic profile');
  const steps = Math.max(1, Math.round(planBytes / cases / stepChars)), chars = Math.max(20, stepChars - 1 - bytesOf({ ...goodData().steps[1], args: ['echo '] }));
  const planOf = (k: number): PlanSlots => { const plan = goodData(), [configure, observe, pause] = plan.steps; plan.steps = [configure, ...Array.from({ length: steps }, (_, i) => ({ ...observe, args: [`echo ${prose(k * 4096 + i + 1, chars)}`] })), pause]; return plan; };
  const filler = Array.from({ length: 24 }, (_, i) => ({ words: ['widget', `option-${i}`], reference: `tree:${COMMAND_CATALOG.root}/commands/widget/option-${i}`, signatures: [{ id: `option-${i}`, reference: `src:${COMMAND_CATALOG.root}/xml@1/x/option-${i}`, params: [{ name: 'value', type: 'enum', values: prose(i + 1, CATALOG_BYTES / 24 - 400).split(' ') }] }] }));
  const plans = Array.from({ length: cases }, (_, k) => planOf(k));
  const catalogs = plans.map((plan) => { const catalog = planCommands(contract, profile.profile, plan, COMMAND_CATALOG).catalog as Record<string, any>; return { ...catalog, entries: [...catalog.entries, ...filler] }; });
  const planned = start({}, []), items = planned.items as Array<{ id: string; label: string; fields: Record<string, any> }>;
  const recipes: GenerationInput[] = items.map(({ fields }, k) => ({ slots: plans[k], contract, profile: profile.profile, plan_run: PLAN_RUN, build: BUILD,
    fields: { autoid: fields.autoid, title: fields.title, path: fields.path, priority: fields.priority, steps: fields.steps, source_atoms: fields.source_atoms, expected_nodes: fields.expected_nodes, command_catalog: catalogs[k] } }));
  const workbook = generateWorkbookSet(recipes), sha256 = digest(workbook);
  const accepted = items.map(({ id }, k) => ({ item: id, requirements: [
    { requirement: 'plan', status: 'satisfied', claims: [{ statement: { text: '合成计划', data: plans[k] } }] },
    { requirement: 'commands_known', status: 'satisfied', claims: [{ statement: { verdict: 'pass', data: { command_catalog: catalogs[k] } } }] },
  ] }));
  const result = { slot: 'plan_result', external: null, meta: { kind: 'validation_result', record: 'e'.repeat(64) }, model: { kind: 'validation_result', body: { schema: 'validation@1', acceptance: 'accepted', run: PLAN_RUN, locks: { pack: GENERATOR }, partitions: { accepted } } } };
  const merged = start({ plan_run: PLAN_RUN }, [{ slot: 'workbook', parser: 'xlsx@1', sha256, model: coreModel(workbook) }, result]);
  // The recomposition of the cases is no matter of the workbook: the run is given as one that was not recomposed.
  const group = { ...merged.groups[0], recomposition_requested: false };
  const run = frozenRun({ run: 'run_merge', root: COMMAND_CATALOG.root, command_policy: COMMAND_CATALOG.policy, groups: [group], items: items.map(({ fields: { recomposition_late: _late, ...fields }, ...item }) => ({ ...item, location: `src:${subject.sha256}`, fields })) });
  const inputs = (run.items as Array<Record<string, unknown>>).map((item, k) => checkInput(run, item, { plan: [{ text: '合成计划', data: plans[k] }] }, { entries: COMMAND_CATALOG.entries, complete: true }));
  return { inputs, objects, recipes, start: started, group, planBytes: plans.reduce((sum, plan) => sum + bytesOf(plan), 0), sha256 };
}
