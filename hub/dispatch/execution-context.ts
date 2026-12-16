import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { ExecutionProgress, ExecutionReceipt, ExecutionRequirement, type ExecutionRuntime } from '../../contracts/src/execution-context.ts';
import { at } from './definition.ts';

export type RequiredContexts = Record<string, ExecutionRequirement[]>;

/** Contexts are part of the verified artifact claim, never input from the caller of dispatch. */
export function requiredContexts(data: unknown, ids: unknown): RequiredContexts | null | undefined {
  const raw = at(data, '/execution_contexts');
  if (raw === undefined) return;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(ids)) return null;
  const items = new Set(ids), seen = new Set<number>();
  if (items.size !== ids.length || ids.some(id => typeof id !== 'string' || !id)) return null;
  const out: RequiredContexts = Object.create(null);
  for (const [id, rows] of Object.entries(raw)) {
    if (!items.has(id) || !Array.isArray(rows) || !rows.length) return null;
    const entries: ExecutionRequirement[] = [];
    for (const row of rows) {
      const parsed = ExecutionRequirement.safeParse(row);
      if (!parsed.success || seen.has(parsed.data.row) || parsed.data.row <= (entries.at(-1)?.row ?? 0)) return null;
      if (!!parsed.data.input_register !== !!parsed.data.selection) return null;
      if (parsed.data.selection && !validSelection(parsed.data.selection, parsed.data)) return null;
      seen.add(parsed.data.row);
      entries.push(parsed.data);
    }
    out[id] = entries;
  }
  return seen.size ? out : null;
}

const sameIdentity = (a: { segment: string | null; identity: string }, b: typeof a) =>
  a.segment === b.segment && a.identity === b.identity;

type Selection = NonNullable<ExecutionRequirement['selection']>;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
function validSelection(s: Selection, step: ExecutionRequirement) {
  const holes = s.template.match(/\{0?\}/g) ?? [];
  return s.source_row < s.selector_row && s.selector_row < step.row && s.column <= s.columns &&
    (!s.key_value || (s.columns === 2 && !!s.separator)) && !!s.row !== !!s.where &&
    (!s.where || s.where.every(w => w.column <= s.columns)) && digest(s.template) === step.command_sha256 &&
    holes.length > 0 && (holes.length === 1 || holes.every(h => h === '{0}')) &&
    !/[{}]/.test(s.template.replace(/\{0?\}/g, ''));
}

// Resolve from the original bytes returned in this item's protected sessions, never from a reported expansion.
function selectedValue(s: Selection, raw: string): string | undefined {
  let skip = s.header, index = 0, selected: string | undefined;
  for (const line of raw.split(/\r\n|[\r\n\v\f\u001c-\u001e\u0085\u2028\u2029]/u)) {
    if (/^[\p{White_Space}\u001c-\u001f]*$/u.test(line)) continue;
    const split = line.indexOf(s.separator);
    const values = s.key_value ? (split < 0 ? [] : [line.slice(0,split),line.slice(split + s.separator.length)]) :
      (s.separator ? line.split(s.separator) : [line]);
    if (values.length !== s.columns) continue;
    if (skip) { skip = false; continue; }
    index++;
    if (s.where ? s.where.some(c => values[c.column - 1] !== c.value) : s.row !== index) continue;
    if (selected !== undefined) return;
    selected = values[s.column - 1];
  }
  if (s.address_family && selected !== undefined) {
    // Only an address-typed selector permits horizontal padding around the selected value.
    selected = selected.replace(/^[ \t]+|[ \t]+$/g, '');
    if (selected.includes('%') || isIP(selected) !== (s.address_family === 'ipv4' ? 4 : 6)) return undefined;
  }
  return selected;
}

export function observationVerdict(expected: readonly ExecutionRequirement[], raw: unknown) {
  const parsed = ExecutionReceipt.safeParse(raw);
  if (!parsed.success) return 'inconc';
  let missing = false;
  for (const [i,step] of expected.entries()) {
    const actual = parsed.data.rows[i]?.observations;
    if (actual?.length !== step.observations?.length) return 'inconc';
    if (actual && actual.some((v,k) => v.id !== step.observations?.[k]?.id || v.resource !== step.observations?.[k]?.resource)) return 'inconc';
    for (const [k,criterion] of (step.observations ?? []).entries()) {
      const value = actual?.[k];
      if (!value) return 'inconc';
      // A measured rejection can precede a complete response. Missing and invalid readings prove neither result.
      for (const [name,rejected] of Object.entries(criterion.reject_when ?? {})) {
        if (!Object.hasOwn(value.facts,name)) continue;
        if (typeof value.facts[name] !== 'boolean') missing = true;
        else if (value.facts[name] === rejected) return 'fail';
      }
      for (const [name,range] of Object.entries(criterion.ranges ?? {})) {
        const measured = value.facts[name];
        if (typeof measured !== 'number' || measured < range.valid_minimum || measured > range.valid_maximum) missing = true;
        else if (measured < range.minimum || measured > range.maximum) return 'fail';
      }
      if (!value.complete) { missing = true; continue; }
      for (const [name,wanted] of Object.entries(criterion.equals)) {
        if (!Object.hasOwn(value.facts,name) || typeof value.facts[name] !== typeof wanted) missing = true;
        else if (value.facts[name] !== wanted) return 'fail';
      }
    }
  }
  return missing ? 'inconc' : 'pass';
}

const parseVersion = (v: unknown) => typeof v === 'string' && /^[1-9]\d{7}-[1-9]\d{0,8}$/.test(v)
  ? BigInt(v.slice(0,8)) * 1000000000n + BigInt(v.slice(9)) : null;

const SHA256_RE = /^[a-f0-9]{64}$/;
const SRC_SHA256_RE = /^src:[a-f0-9]{64}$/;
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function validClientRejection(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  const { response_sha256, source, applications } = value;
  return typeof response_sha256 === 'string' && SHA256_RE.test(response_sha256) &&
    typeof source === 'string' && SRC_SHA256_RE.test(source) &&
    Array.isArray(applications) && applications.length > 0 &&
    applications.every(a => typeof a === 'string' && a.length > 0);
}

function allowedRunners(
  required: { protocol?: string; interface_sha256: string; runners: Record<string, string> },
  certified?: ExecutionRuntime,
): Record<string, string> | null {
  if (!certified) return required.runners;
  if ((required.protocol && certified.protocol !== required.protocol) ||
      certified.interface_sha256 !== required.interface_sha256) return required.runners;
  for (const [version, hash] of Object.entries(certified.runners)) {
    if (Object.hasOwn(required.runners, version) && required.runners[version] !== hash) return null;
  }
  return { ...required.runners, ...certified.runners };
}

export function runtimeReady(runtime: ExecutionRuntime, reading: unknown, services: unknown,
  certifiedRuntime?: ExecutionRuntime): boolean | null {
  const release = at(reading,'/version'), minimum = parseVersion(runtime.minimum), installed = parseVersion(release);
  if (!minimum || !installed || typeof release !== 'string' || !at(reading,'/source_sha256') || !at(reading,'/interface_sha256') ||
      !at(reading,'/protocol')) return null;
  const runners = allowedRunners(runtime, certifiedRuntime);
  if (!runners || runtime.protocol !== at(reading,'/protocol') || installed < minimum ||
      runtime.interface_sha256 !== at(reading,'/interface_sha256') || !Object.hasOwn(runners,release) ||
      runners[release] !== at(reading,'/source_sha256')) return false;
  if (runtime.initialization_sha256 !== at(reading,'/initialization_sha256')) return false;
  if (runtime.bindings) {
    const given = at(reading,'/bindings');
    if (!Array.isArray(given)) return null;
    const active = new Set(given);
    if (active.size !== given.length || !runtime.bindings.every(binding => active.has(binding))) return false;
  }
  for (const expected of runtime.services) {
    if (!Array.isArray(services)) return null;
    const found = services.filter(s => at(s,'/name') === expected.name);
    if (found.length !== 1) return null;
    const item = found[0];
    if (!isPlainObject(item)) return null;
    if (item.registered === false) return false;
    if (!item.binding_sha256) return null;
    if (item.binding_sha256 !== expected.binding_sha256) return false;
    if (item.ok === false && item.available === false && validClientRejection(item.client_rejection)) continue;
    if (item.provisioned_in_task === true && item.ok === null && item.available === null && isPlainObject(item.upstream)) {
      const upstream = item.upstream;
      if (upstream.registered === false || upstream.ok === false || upstream.available === false || upstream.authenticated === false) return false;
      if (upstream.ok !== true || upstream.available !== true ||
          typeof upstream.binding_sha256 !== 'string' || !SHA256_RE.test(upstream.binding_sha256) ||
          (expected.file && !upstream.file)) return null;
      if (expected.file && (!isPlainObject(upstream.file) ||
          upstream.file.bytes !== expected.file.bytes || upstream.file.sha256 !== expected.file.sha256)) return false;
      continue;
    }
    if (item.ok === false || item.available === false || item.authenticated === false) return false;
    if (item.ok !== true || item.available !== true) return null;
    if (expected.file && item.file && (!isPlainObject(item.file) ||
        item.file.bytes !== expected.file.bytes || item.file.sha256 !== expected.file.sha256)) return false;
    if ((expected.authenticated && item.authenticated !== true) || (expected.file && !item.file)) return null;
  }
  return true;
}

export function checkedProgress(required: RequiredContexts, raw: unknown, request: unknown, workbook: string, task: unknown) {
  const parsed = ExecutionProgress.safeParse(raw);
  if (!parsed.success) return null;
  const progress = parsed.data;
  if (progress.request_id !== request || progress.task_id !== task || progress.sha256 !== workbook) return null;
  const expected = Object.entries(required).flatMap(([item,steps]) => steps.map(step => ({item,step})))
    .sort((a,b) => a.step.row - b.step.row);
  const byItem = new Map<string, typeof progress.rows>();
  for (const [i,row] of progress.rows.entries()) {
    const target = expected[i];
    if (!target || target.item !== row.item || target.step.row !== row.row || row.command_sha256 !== target.step.command_sha256 ||
        !!row.sent_sha256 !== !!row.executed_sha256 ||
        (i < progress.rows.length - 1 && (!row.sent_sha256 || !row.restored_sha256))) return null;
    const events = byItem.get(row.item) ?? [];
    events.push(row);
    byItem.set(row.item,events);
  }
  return byItem;
}

/** The response is retained as raw evidence. A different job, row order, actor or restoration cannot satisfy this claim. */
export function matchesExecutionReceipt(expected: readonly ExecutionRequirement[], raw: unknown,
  request: unknown, sha256: string, item: string, outputs?: unknown, taskId?: unknown, certifiedRuntime?: ExecutionRuntime): boolean {
  if (!expected.length || expected.some((step, index) => step.row <= (expected[index - 1]?.row ?? 0))) return false;
  const parsed = ExecutionReceipt.safeParse(raw);
  if (!parsed.success) return false;
  const receipt = parsed.data;
  if (receipt.request_id !== request || receipt.sha256 !== sha256 || receipt.item !== item || receipt.rows.length !== expected.length) return false;
  return receipt.rows.every((entry, index) => {
    const step = expected[index];
    if (step.runtime) {
      const runner = receipt.runner;
      const runners = allowedRunners(step.runtime, certifiedRuntime);
      if (!runner || !taskId || !runners || runner.task_id !== taskId || runner.initialization_sha256 !== step.runtime.initialization_sha256 ||
          runner.interface_sha256 !== step.runtime.interface_sha256 ||
          !Object.hasOwn(runners,runner.version) || runners[runner.version] !== runner.source_sha256) return false;
      const actual = parseVersion(runner.version), minimum = parseVersion(step.runtime.minimum);
      if (!actual || !minimum || actual < minimum) return false;
    }
    if (entry.row !== step.row || entry.object !== step.object || entry.method !== step.method || entry.context !== step.context ||
        entry.timeout !== step.timeout || entry.channel !== step.channel || entry.command_sha256 !== step.command_sha256 || !sameIdentity(entry.entered, step) || !sameIdentity(entry.executing, step) ||
        !sameIdentity(entry.restored, entry.before)) return false;
    if (!step.input_register) return !step.selection && !entry.input && entry.executed_sha256 === step.command_sha256;
    const input = entry.input;
    const selector = step.selection;
    if (!selector || !validSelection(selector, step) || !input || input.register !== step.input_register ||
        input.source_row !== selector.source_row || !outputs || typeof outputs !== 'object') return false;
    const raw = at(outputs, '/' + input.source_row);
    if (typeof raw !== 'string' || !raw.isWellFormed() || digest(raw) !== input.source_sha256) return false;
    const value = selectedValue(selector,raw);
    if (!value || /[\r\n\0{}]/.test(value) || digest(value) !== input.selected_sha256 || input.selected_sha256 !== input.consumed_sha256) return false;
    return digest(selector.template.replace(/\{0?\}/g, () => value)) === entry.executed_sha256;
  });
}
