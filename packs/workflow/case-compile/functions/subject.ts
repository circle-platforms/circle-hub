import {commandTokens} from './generated/skills/command-tools/command-check/grammar.ts';
import {readCommandPolicy,pathSegments,inverseLines} from './generated/skills/command-tools/command-check/command-policy.ts';
import {authorTexts} from './generated/skills/command-tools/command-check/command-policy.ts';
import {commandLines} from './generated/skills/command-tools/command-check/grammar.ts';
import {selectedExpectedNodes} from './expected-nodes.ts';
import {deviceCommandLines,confirmationSteps} from './plan-commands.ts';
import {undoNotAsked} from './command-obligations.ts';
// Frozen raw inputs are revalidated on every check. This pack only verifies the authored plan slots.
import { checkContractShape } from './checks.ts';
import { isRecord, readObjectByRef, sealed } from './text.ts';
import { parseRuntimeContract } from './runtime-contract.ts';
import { parseProfile, allowedCall } from './profile.ts';
import { parseManifest } from './manifest.ts';
import { readSlots } from './slots.ts';
import { blockPointer } from './blocks.ts';
import { bindArguments, hasBalancedCommandText } from './binding.ts';
import { authorPath } from './fidelity.ts';
import type { LeaseRow } from './bed.ts';
/**
 * One criterion declaration the Hub froze into this run after an account other than the author accepted it (W10, B03
 * R[0]): the whole text is resolved by the core, the pack only reads the fields it needs and compares them exactly.
 */
export interface FrozenItemCriterion {
  /** Where the criterion was in the sources bound to the declaring run. */
  criterion: string;
  assertion: string;
  old: string;
  /** The accepted new criterion: an expectation may be a verbatim fragment of exactly this text. */
  new: string;
  /** The quotes that carry the new criterion; each one is re-verified verbatim in this run's own boundary (B03 R[3]). */
  grounds: Array<{ reference: string; quote: string }>;
  /** rec: of the declaration in the submission, and of the review result; the account that accepted it. */
  declaration: string;
  review: string;
  reviewer: string;
  target: string;
}

/**
 * The frozen accepted criterion declarations of one item, by exact field shape and exact item identity. Nothing is read
 * out of any text: a declaration the core did not freeze for this item does not exist as far as this pack is concerned.
 */
export function criteriaOf(context: unknown, item: string): FrozenItemCriterion[] {
  const accepted = isRecord(context) && Array.isArray(context.accepted_criteria) ? context.accepted_criteria : [];
  const out: FrozenItemCriterion[] = [];
  for (const value of accepted) {
    if (!isRecord(value) || value.item !== item) continue;
    const grounds = Array.isArray(value.grounds)
      ? value.grounds.filter(isRecord).map((ground) => ({ reference: typeof ground.reference === 'string' ? ground.reference : '', quote: typeof ground.quote === 'string' ? ground.quote : '' })).filter((ground) => ground.reference !== '' && ground.quote !== '')
      : [];
    const text = (name: string): string => (typeof value[name] === 'string' ? (value[name] as string) : '');
    if (text('new') === '' || text('declaration') === '' || text('review') === '' || text('reviewer') === '' || grounds.length === 0) continue;
    out.push({ criterion: text('criterion'), assertion: text('assertion'), old: text('old'), new: text('new'), grounds, declaration: text('declaration'), review: text('review'), reviewer: text('reviewer'), target: text('target') });
  }
  return out;
}

/** The frozen declaration an expectation cites, by exact reference equality; null when it cites none of them. */
export function citedCriterion(criteria: readonly FrozenItemCriterion[], reference: string): FrozenItemCriterion | null {
  return criteria.find((criterion) => criterion.declaration === reference) ?? null;
}

export interface PlanSubject {path?: string[];branch_notes?:unknown;source_atoms?:unknown;projection_unknowns?:string[];recomposition_requested?:boolean;recomposition?:any;recomposition_problem?:string;recomposition_waiting?:unknown;recomposition_late?:unknown;bed_services?:unknown;manifest_sha256?:string;criteria_review?:unknown; expected_nodes?:unknown; command_catalog?:unknown;command_identities?:unknown; execution_context?:unknown; item: string; location: string | null; data: unknown; contract: unknown; profile: unknown; manifest: unknown; leases: LeaseRow[]; now: string; case_texts: string[]; criteria: FrozenItemCriterion[] }
export function planDataOf(record: Record<string, unknown>): unknown {
  const slots = isRecord(record.slots) ? record.slots : {};
  const plan = Array.isArray(slots.plan) ? slots.plan[0] : slots.plan;
  return isRecord(plan) ? isRecord(plan.data) ? plan.data : plan : undefined;
}
export function planSubject(input: unknown): PlanSubject {
  const raw = isRecord(input) ? input : {};
  const context = isRecord(raw.context) ? raw.context : {};
  const groups = Array.isArray(context.groups) ? context.groups : [];
  const group = groups.find((v) => isRecord(v) && v.kind === 'case-compile');
  const frozen = isRecord(group) ? group : {};
  const leases = isRecord(frozen.leases) ? frozen.leases : {};
  const item = isRecord(raw.item) ? raw.item : {};
  const late = isRecord(item.late) ? item.late : {};
  const id = typeof raw.item === 'string' ? raw.item : typeof item.id === 'string' ? item.id : '';
  const inventory = parseManifest(readObjectByRef(raw.objects, frozen.manifest));
  const profileDoc = readObjectByRef(raw.objects, frozen.profile);
  const profile = isRecord(profileDoc) ? profileDoc : {};
  return {path: authorPath(item.fields),source_atoms:isRecord(item.fields)?item.fields.source_atoms:undefined,projection_unknowns:isRecord(item.fields)&&Array.isArray(item.fields.projection_unknowns)?item.fields.projection_unknowns as string[]:[],recomposition_requested:frozen.recomposition_requested===true||isRecord(planDataOf(raw))&&Object.hasOwn(planDataOf(raw) as object,'recomposition'),recomposition:late.recomposition!==undefined?late.recomposition:isRecord(item.fields)&&item.fields.recomposition!==undefined?item.fields.recomposition:frozen.recomposition,recomposition_problem:typeof late.recomposition_problem==='string'?late.recomposition_problem:isRecord(item.fields)&&typeof item.fields.recomposition_problem==='string'?item.fields.recomposition_problem:undefined,recomposition_waiting:isRecord(late.recomposition_waiting)?late.recomposition_waiting:undefined,recomposition_late:isRecord(item.fields)&&isRecord(item.fields.recomposition_late)?item.fields.recomposition_late:undefined,bed_services:inventory.ok?inventory.beds.find(bed=>bed.name===profile.bed)?.services:undefined,manifest_sha256:typeof frozen.manifest_sha256==='string'?frozen.manifest_sha256:undefined,criteria_review:frozen.criteria_review, expected_nodes:selectedExpectedNodes(isRecord(item.fields)?item.fields.expected_nodes:undefined,planDataOf(raw)),command_catalog:sealed(Array.isArray(raw.catalog)&&typeof context.root==='string'?{root:context.root,complete:raw.catalog_complete===true,entries:raw.catalog,...(context.command_policy!==undefined?{policy:context.command_policy}:{}),...(Array.isArray(raw.value_domains)?{value_domains:raw.value_domains}:{}),...(typeof raw.catalog_missing==='string'?{missing:raw.catalog_missing}:{})}:undefined),command_identities:isRecord(item.fields)?item.fields.command_identities:undefined,case_texts: authoredCaseTexts(item.fields), ...(isRecord(item.fields) && item.fields.execution_context !== undefined ? {execution_context: item.fields.execution_context} : {}), ...(isRecord(item.fields) && item.fields.branch_notes !== undefined ? {branch_notes: item.fields.branch_notes} : {}), item: id, location: typeof raw.location === 'string' ? raw.location : typeof item.location === 'string' ? item.location : null, data: planDataOf(raw), contract: frozen.contract, profile: frozen.profile, manifest: frozen.manifest, leases: Array.isArray(leases.entries) ? leases.entries as LeaseRow[] : [], now: typeof leases.now === 'string' ? leases.now : new Date(0).toISOString(), criteria: criteriaOf(context, id) };
}
export function commandSubject(input:unknown):unknown{return planSubject(input);}
export interface QuotePlace { quote: { reference: string; text: string }; place: string; frozen?: true }
export type QuotePlaces =
  | { kind: 'blocked'; blocked: Array<{ check: string; pointer: string; code: string }> }
  | { kind: 'gap'; item: string; location: string | null; missing: unknown; reason: unknown }
  | { kind: 'unreadable'; item: string }
  | { kind: 'quotes'; item: string; places: QuotePlace[] };
export function quotePlaces(input: unknown): QuotePlaces {
  const raw = isRecord(input) ? input : {};
  const objects = raw.objects;
  const subject = planSubject(input); const outcomes = checkContractShape({subject, objects}); const blocked=outcomes.filter(v=>v.verdict==='fail'&&v.pointer&&v.code).map(v=>({check:'contract_shape',pointer:v.pointer!,code:v.code!}));if(blocked.length)return {kind:'blocked',blocked}; const gap = outcomes.find(v => v.verdict === 'inconc'); if (gap) return { kind: 'gap', item: subject.item, location: subject.location, missing: gap.missing, reason: gap.reason }; const read = readSlots(subject.data); const contract = parseRuntimeContract(readObjectByRef(objects, subject.contract)); const beds = parseManifest(readObjectByRef(objects, subject.manifest));
  const profile = contract.ok && beds.ok ? parseProfile(readObjectByRef(objects, subject.profile), contract.contract, beds.beds) : null;
  // quote@1 has no required option: an explicit missing-field record produces missing_input, never a fictitious quote.
  if (!read.ok || !contract.ok || !beds.ok || !profile?.ok) return { kind: 'unreadable', item: subject.item };
  // An expectation taken from a frozen accepted criterion cites the declaration, which quote@1 cannot read as a source:
  // what has to be verbatim in an expected source of this run is the declaration's own grounds (W10 step two, B03 R[3]).
  const places: QuotePlace[] = [];
  const placeOf = (pointer: string): string => blockPointer(read.slots, pointer);
  for (const [index, v] of read.slots.expects.entries()) {
    const criterion = citedCriterion(subject.criteria, v.quote.reference);
    const place = placeOf(`/expects/${index}/quote`);
    if (criterion === null || criterion.new !== v.quote.text) places.push({ quote: v.quote, place });
    else for (const ground of criterion.grounds) places.push({ quote: { reference: ground.reference, text: ground.quote }, place });
  }
  for (const [index, step] of read.slots.steps.entries()) if (step.precondition_source) places.push({ quote: step.precondition_source, place: placeOf(`/steps/${index}/precondition_source`) });
  if(read.slots.blocks.length){
    const context=read.slots.block_context;
    for(const name of ['preconditions','causal_links','responders'])for(const [index,row] of (Array.isArray(context?.[name])?context![name] as unknown[]:[]).entries())if(isRecord(row)&&isRecord(row.quote)&&typeof row.quote.reference==='string'&&typeof row.quote.text==='string')places.push({quote:{reference:row.quote.reference,text:row.quote.text},place:`/block_context/${name}/${index}/quote`});
    for(const [index,row] of (Array.isArray(subject.expected_nodes)?subject.expected_nodes:[]).entries())if(isRecord(row)&&row.declaration!==undefined&&typeof row.reference==='string')places.push({quote:{reference:row.reference+'/@assertion',text:JSON.stringify(row.declaration)},place:`/fields/expected_nodes/${index}`,frozen:true});
  }
  return { kind: 'quotes', item: subject.item, places };
}
export function quoteSubject(input: unknown): unknown {
  const found = quotePlaces(input);
  switch (found.kind) {
    case 'blocked': return { blocked: found.blocked };
    case 'gap': return { item: found.item, location: found.location, missing: found.missing, reason: found.reason };
    case 'unreadable': return { item: found.item, quotes: [{}], unreadable: true };
    case 'quotes': return { item: found.item, quotes: found.places.map((row) => row.quote) };
  }
}

/** Authored source text is distinct from the model's final step values. */
export function authoredCaseTexts(value: unknown): string[] {return authorTexts(value);}

/**
 * Workbook input is frozen by projection; only original metadata and current submitted slots are joined here. The Hub holds the object of one case to 8 MiB and
 * gives one to every case: what the cases share is carried packed, as the projection froze it, and nothing stands in the object twice. The check takes the
 * services, the inventory digest, the criteria review, the recomposition and the command catalog from the subject itself, not from the fields.
 */
export function workbookSubject(input: unknown): unknown {
  const raw = isRecord(input) ? input : {}; const context = isRecord(raw.context) ? raw.context : {};
  const groups = Array.isArray(context.groups) ? context.groups : []; const group = groups.find((v) => isRecord(v) && v.kind === 'case-compile');
  const frozen = isRecord(group) ? group : {}; const item = isRecord(raw.item) ? raw.item : {};
  const subject = planSubject(input), { recomposition: _recomposition, ...fields } = isRecord(item.fields) ? item.fields : {};
  return { ...subject, fields: { ...fields, expected_nodes: subject.expected_nodes }, workbook: frozen.workbook ?? null, generation: frozen.generation ?? null, manifest_sha256: frozen.manifest_sha256 ?? null };
}

/** Only frozen contract/profile roles choose device CLI slots; no scanning prose or author identities. */
export function selectCommandCatalog(input:unknown):unknown{
 const raw=isRecord(input)?input:{},objects=raw.objects,context=isRecord(raw.context)?raw.context:{};
 const subject=planSubject(input),contract=parseRuntimeContract(readObjectByRef(objects, subject.contract)),manifest=parseManifest(readObjectByRef(objects, subject.manifest)),slots=readSlots(subject.data);
 const profile=contract.ok&&manifest.ok?parseProfile(readObjectByRef(objects, subject.profile),contract.contract,manifest.beds):null;
 // A declared answer is dialogue, not a command: it needs no catalog entry. Behind any other question the catalog says whether the word is a command, so it is asked for.
 const answers=contract.ok&&profile?.ok&&slots.ok?confirmationSteps(contract.contract,profile.profile,slots.slots,readCommandPolicy(context.command_policy),()=>true).answers:new Set<number>();
 const sent=contract.ok&&profile?.ok&&slots.ok?deviceCommandLines(contract.contract,profile.profile,slots.slots,answers):[];
 let lines=sent.map(value=>value.line);
 if(slots.ok&&slots.slots.steps.some(step=>step.restore_for!==undefined)){
  const policy=readCommandPolicy(context.command_policy);
  const targets=new Set(slots.slots.steps.flatMap(step=>step.restore_for!==undefined?[step.restore_for]:[]));
  const restoreLines=contract.ok&&profile?.ok?deviceCommandLines(contract.contract,profile.profile,{...slots.slots,steps:slots.slots.steps.filter((_,index)=>targets.has(index+1))}).map(row=>row.line):[];
  if(policy)for(const line of restoreLines){const tokens=commandTokens(line);if(!tokens)continue;for(const rule of policy.inverse_rules){const prefix=pathSegments(rule.source_prefix)?.slice(1),inverse=pathSegments(rule.inverse_prefix)?.slice(1);if(prefix&&inverse&&prefix.every((word,index)=>tokens[index]?.value===decodeURIComponent(word)&&!tokens[index].quoted))lines.push([...inverse.map(decodeURIComponent),...tokens.slice(prefix.length).map(token=>token.raw)].join(' '));}}
 }

 const selected=[...new Set([...lines,...subject.case_texts.flatMap(text=>commandLines(text).map(line=>line.text))])];
 return {base:'/commands',lines:[...selected,...inverseLines(readCommandPolicy(context.command_policy),selected,undoNotAsked(sent,selected,contract.ok?contract.contract.cleanup:undefined))]};
}
