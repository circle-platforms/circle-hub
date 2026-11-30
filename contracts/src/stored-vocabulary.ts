// Read-time conversion of stored records written before model 97 (decision 206 of docs/hub-r4-progress.md).
//
// Model 97 replaced the verdict, terminal, nature, partition and task-result words with the test-standards ones (TTCN-3
// verdicts, an epistemic axis, delivery dispositions and run phases). Records of the older Hub stay exactly as they were
// written: their bytes and digests never change and nothing is migrated or rebuilt. They are converted when they are read,
// here, and nowhere else: the old values and keys are named in this file only, and every table below is the one place that
// says what an old value comes to.
//
// What the conversion keeps to:
//  - It is pure and total over the old vocabulary: a value it knows is converted, a value that is none of the old or the
//    current words is left for the strict shape to refuse, and a value the body cannot decide throws (no default).
//  - It decides by the position in the shape, never by a key name: a `verdict` inside a claim statement, a check outcome or
//    an expected outcome is a V01 verdict; the `verdict` of a scenario-fidelity audit step ("preserved", "changed") that a
//    pack keeps in its own slot data is another axis and is not touched.
//  - It reads the body's own `reason`, layer or container where the old value alone does not decide: an old `unknown`
//    verdict, an `unchecked` or `incomplete` terminal and `nature: unknown`.
//  - It is idempotent: a body already in the current vocabulary comes back as the same object.
//  - It refuses a body that holds both vocabularies (StoredVocabularyError, problem "mixed"): one Hub version wrote it, so
//    two forms in one record mean it was altered.
//  - It never adds what the old record did not hold (a verdict summary, an attribution) and drops only what the current shape
//    forbids (the attribution of a verdict that was not run).
import { ATTRIBUTION_TO_IEEE1044 } from '../generated/protocol.ts';
import type { ProtocolCode } from '../generated/protocol.ts';
import type { Attribution, Epistemic, Reason, Verdict } from '../generated/vocabulary.ts';
import { REASON_VERDICT } from './validation.ts';

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);

export type StoredVocabularyProblem = 'mixed' | 'undecidable';

/** The protocol code registered for a stored record that cannot be read in the current vocabulary (model 98). */
export const STORED_VOCABULARY_CODE = 'RECORD_VOCABULARY_UNREADABLE' as const satisfies ProtocolCode;

/** A stored body that cannot be read in the current vocabulary: it mixes the two, or the body does not say what an old value comes to. */
export class StoredVocabularyError extends Error {
  /** The registered code of the refusal that reading this body gives. */
  readonly code = STORED_VOCABULARY_CODE;
  readonly problem: StoredVocabularyProblem;
  /** JSON Pointer, in the stored body, of the node the conversion stopped at. */
  readonly at: string;
  /** For "mixed": where the other vocabulary stands. */
  readonly other: string | null;
  constructor(problem: StoredVocabularyProblem, at: string, message: string, other: string | null = null) {
    super(message);
    this.name = 'StoredVocabularyError';
    this.problem = problem;
    this.at = at;
    this.other = other;
  }
}

// ---------------------------------------------------------------- the tables (the only place the old words are named)

/** Old verdict words (V01) with one current value. `unknown` is not here: the check's own reason decides it (REASON_VERDICT). */
export const VERDICT_BY_OLD_VERDICT = { support: 'pass', refute: 'fail', abstain: 'none' } as const satisfies Record<string, Verdict>;

/** Old nature words with one current value. `unknown` is decided by the claim's provenance (epistemicOfUnknownNature). */
export const EPISTEMIC_BY_OLD_NATURE = { fact: 'verified', judgment: 'model_judgment' } as const satisfies Record<string, Epistemic>;

/** Old partition keys of a validation result, by the delivery disposition that replaced them (V05). */
export const DISPOSITION_BY_OLD_PARTITION = { delivered: 'accepted', rejected: 'rejected', quarantined: 'quarantined', incomplete: 'pending' } as const;

/**
 * An old dynamic terminal where it stands without a reason of its own: a round of a repetition, the count of a distribution,
 * a dispatch report row. `no_verdict` is a round without a conclusion; `incomplete` there is a round the report has not
 * arrived for yet (the pending round note).
 */
export const VERDICT_BY_OLD_ROUND_TERMINAL = { pass: 'pass', fail: 'fail', no_verdict: 'inconc', not_run: 'none', incomplete: 'inconc' } as const satisfies Record<string, Verdict>;

/**
 * An old dynamic terminal in a position that maps a remote answer (an executor's status and result maps, the verdict a report
 * maps to). `incomplete` is not here: nothing in such a body says whether it meant `inconc` or `error`.
 */
export const VERDICT_BY_OLD_MAPPED_TERMINAL = { pass: 'pass', fail: 'fail', no_verdict: 'inconc', not_run: 'none' } as const satisfies Record<string, Verdict>;

/** Providers whose `nature: unknown` claim is a declaration of the client, not a conclusion of the Hub (the operation records of Circle). */
const DECLARED_PROVENANCE: ReadonlySet<string> = new Set(['client_captured']);

/** Verdict words the current shape knows. */
const CURRENT_VERDICT: ReadonlySet<string> = new Set(['none', 'pass', 'inconc', 'fail', 'error']);

// ---------------------------------------------------------------- one conversion pass

/** What one pass over one body has seen: which vocabulary stands where, so that a body holding both is refused. */
class Pass {
  #old: string | null = null;
  #current: string | null = null;
  old(at: string): void {
    if (this.#current !== null) throw mixed(at, this.#current);
    this.#old ??= at;
  }
  current(at: string): void {
    if (this.#old !== null) throw mixed(this.#old, at);
    this.#current ??= at;
  }
  get converted(): boolean { return this.#old !== null; }
}

const mixed = (oldAt: string, currentAt: string): StoredVocabularyError =>
  new StoredVocabularyError('mixed', oldAt, `the record holds the vocabulary before model 97 at ${oldAt} and the current one at ${currentAt}`, currentAt);

const undecidable = (at: string, what: string): StoredVocabularyError =>
  new StoredVocabularyError('undecidable', at, `${what} (at ${at}); the stored body does not say which current value it is, and no default is taken`);

function verdictOfReason(reason: unknown, at: string, what: string): Verdict {
  if (typeof reason === 'string' && Object.hasOwn(REASON_VERDICT, reason)) return REASON_VERDICT[reason as Reason];
  throw undecidable(at, `${what} needs the reason recorded beside it to become inconc or error`);
}

/** The attribution, as the IEEE 1044 anomaly classification pairs it (V04): the code is a function of the attribution. */
function anomalyCodeOf(attribution: unknown): string | null {
  return typeof attribution === 'string' && Object.hasOwn(ATTRIBUTION_TO_IEEE1044, attribution) ? ATTRIBUTION_TO_IEEE1044[attribution as Attribution].anomalyCode : null;
}

/**
 * The same object with some entries replaced, renamed, added or dropped. Its members stand in the order of the canonical form
 * (RFC 8785: by UTF-16 code unit), the order a record written now has when it is read, so that whatever walks the members of a
 * converted body meets them in the order it meets those of a body written in the current vocabulary.
 */
function rebuild(source: Obj, change: (key: string, value: unknown) => ReadonlyArray<readonly [string, unknown]>): Obj {
  const out: Array<[string, unknown]> = [];
  for (const [key, value] of Object.entries(source)) for (const entry of change(key, value)) out.push([entry[0], entry[1]]);
  return Object.fromEntries(out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));
}

function mapped<T>(items: readonly T[], convert: (item: T, at: string) => T, at: string): T[] | readonly T[] {
  let changed = false;
  const out = items.map((item, index) => {
    const next = convert(item, `${at}/${index}`);
    if (next !== item) changed = true;
    return next;
  });
  return changed ? out : items;
}

// ---------------------------------------------------------------- verdict values

/**
 * A verdict of a statement, a check outcome or an expected outcome (V01). `reason` is the one beside it. Without one an
 * `unknown` has no single current value, unless the position itself says (`whenReasonless`).
 */
function verdictValue(pass: Pass, value: unknown, reason: unknown, at: string, whenReasonless?: Verdict): unknown {
  if (typeof value !== 'string') return value;
  if (CURRENT_VERDICT.has(value)) { pass.current(at); return value; }
  if (Object.hasOwn(VERDICT_BY_OLD_VERDICT, value)) { pass.old(at); return VERDICT_BY_OLD_VERDICT[value as keyof typeof VERDICT_BY_OLD_VERDICT]; }
  if (value !== 'unknown') return value;
  pass.old(at);
  if (typeof reason === 'string' && Object.hasOwn(REASON_VERDICT, reason)) return REASON_VERDICT[reason as Reason];
  if (whenReasonless !== undefined && reason === undefined) return whenReasonless;
  throw undecidable(at, 'an unknown verdict needs the reason recorded beside it to become inconc or error');
}

function withVerdict(pass: Pass, source: Obj, at: string, whenReasonless?: Verdict): Obj {
  if (!Object.hasOwn(source, 'verdict')) return source;
  const next = verdictValue(pass, source.verdict, source.reason, `${at}/verdict`, whenReasonless);
  return next === source.verdict ? source : { ...source, verdict: next };
}

/** One entry of the expected outcomes of a sample (pack-sample, a submitted check's samples, an admission record). */
function expectedOutcome(pass: Pass, value: unknown, at: string): unknown {
  return isObj(value) ? withVerdict(pass, value, at) : value;
}

/** One check outcome (V01), as an admission record keeps it. */
function checkOutcome(pass: Pass, value: unknown, at: string): unknown {
  return isObj(value) ? withVerdict(pass, value, at) : value;
}

// ---------------------------------------------------------------- claims

/** The Hub's own claims about a dispatched job (warrant dispatch@1) keep the report's rows inside their data. */
const isDispatchClaim = (claim: Obj): boolean => isObj(claim.warrant) && claim.warrant.producer === 'function' && claim.warrant.id === 'dispatch@1';

function qualifier(pass: Pass, value: unknown, at: string): unknown {
  if (!isObj(value)) return value;
  const hasNature = Object.hasOwn(value, 'nature'), hasEpistemic = Object.hasOwn(value, 'epistemic');
  if (hasNature && hasEpistemic) throw mixed(`${at}/nature`, `${at}/epistemic`);
  if (hasEpistemic) { pass.current(`${at}/epistemic`); return value; }
  if (!hasNature) return value;
  const nature = value.nature;
  let next: Epistemic;
  if (nature === 'fact' || nature === 'judgment') next = EPISTEMIC_BY_OLD_NATURE[nature];
  else if (nature === 'unknown') next = typeof value.provenance === 'string' && DECLARED_PROVENANCE.has(value.provenance) ? 'model_judgment' : 'verified';
  else return value;
  pass.old(`${at}/nature`);
  return rebuild(value, (key, entry) => (key === 'nature' ? [['epistemic', next]] : [[key, entry]]));
}

/** The counts of rounds under the old terminals (any of them may be missing) as counts under all five verdicts; two old terminals can land on one verdict. */
function countsByVerdict(value: Obj, at: string): Record<Verdict, number> {
  const counts: Record<Verdict, number> = { none: 0, pass: 0, inconc: 0, fail: 0, error: 0 };
  for (const [key, count] of Object.entries(value)) {
    if (!Object.hasOwn(VERDICT_BY_OLD_ROUND_TERMINAL, key) || typeof count !== 'number') throw undecidable(`${at}/${key}`, 'a count of rounds under a word that is not a dynamic terminal');
    counts[VERDICT_BY_OLD_ROUND_TERMINAL[key as keyof typeof VERDICT_BY_OLD_ROUND_TERMINAL]] += count;
  }
  return Object.fromEntries(Object.entries(counts).sort((a, b) => (a[0] < b[0] ? -1 : 1))) as Record<Verdict, number>;
}

/** The distribution a dispatched claim keeps in its data: old when a word only the old terminals have is a key of it. */
function distribution(pass: Pass, value: unknown, at: string): unknown {
  if (!isObj(value)) return value;
  const old = ['no_verdict', 'not_run', 'incomplete'].some((key) => Object.hasOwn(value, key));
  const current = ['none', 'inconc', 'error'].some((key) => Object.hasOwn(value, key));
  if (old && current) throw mixed(at, at);
  if (current) { pass.current(at); return value; }
  if (!old) return value;
  pass.old(at);
  return countsByVerdict(value, at);
}

function reportCheck(pass: Pass, value: unknown, at: string): unknown {
  if (!isObj(value)) return value;
  const hasOld = Object.hasOwn(value, 'mapped_terminal'), hasCurrent = Object.hasOwn(value, 'mapped_verdict');
  if (hasOld && hasCurrent) throw mixed(`${at}/mapped_terminal`, `${at}/mapped_verdict`);
  if (hasCurrent) { pass.current(`${at}/mapped_verdict`); return value; }
  if (!hasOld) return value;
  const mappedTo = mappedTerminal(value.mapped_terminal, `${at}/mapped_terminal`);
  if (mappedTo === undefined) return value;
  pass.old(`${at}/mapped_terminal`);
  return rebuild(value, (key, entry) => (key === 'mapped_terminal' ? [['mapped_verdict', mappedTo]] : [[key, entry]]));
}

function mappedTerminal(value: unknown, at: string): Verdict | undefined {
  if (typeof value !== 'string') return undefined;
  if (Object.hasOwn(VERDICT_BY_OLD_MAPPED_TERMINAL, value)) return VERDICT_BY_OLD_MAPPED_TERMINAL[value as keyof typeof VERDICT_BY_OLD_MAPPED_TERMINAL];
  if (value === 'incomplete') throw undecidable(at, 'an incomplete terminal that an executor maps a remote answer to is neither inconc nor error');
  return undefined;
}

/** The data of a dispatch@1 claim: the row's terminal, the distribution of rounds, the report check and the judgments the row rests on. */
function dispatchData(pass: Pass, value: unknown, at: string): unknown {
  if (!isObj(value)) return value;
  const hasTerminal = Object.hasOwn(value, 'terminal'), hasVerdict = Object.hasOwn(value, 'verdict');
  if (hasTerminal && hasVerdict) throw mixed(`${at}/terminal`, `${at}/verdict`);
  if (hasVerdict) pass.current(`${at}/verdict`);
  let terminal: Verdict | undefined;
  if (hasTerminal) {
    const old = value.terminal;
    if (typeof old === 'string' && Object.hasOwn(VERDICT_BY_OLD_ROUND_TERMINAL, old) && old !== 'incomplete') terminal = VERDICT_BY_OLD_ROUND_TERMINAL[old as keyof typeof VERDICT_BY_OLD_ROUND_TERMINAL];
    else if (old === 'incomplete') throw undecidable(`${at}/terminal`, 'a dispatched row that is incomplete carries no reason to decide inconc or error by');
    if (terminal !== undefined) pass.old(`${at}/terminal`);
  }
  let changed = terminal !== undefined;
  const next = rebuild(value, (key, entry) => {
    if (key === 'terminal' && terminal !== undefined) return [['verdict', terminal]];
    if (key === 'distribution') { const out = distribution(pass, entry, `${at}/distribution`); if (out !== entry) changed = true; return [[key, out]]; }
    if (key === 'report_check') { const out = reportCheck(pass, entry, `${at}/report_check`); if (out !== entry) changed = true; return [[key, out]]; }
    if (key === 'judgment_premises' && Array.isArray(entry)) { const out = mapped(entry, (item, where) => claim(pass, item, where) , `${at}/judgment_premises`); if (out !== entry) changed = true; return [[key, out]]; }
    return [[key, entry]];
  });
  return changed ? next : value;
}

/** One claim (B01): a statement with a verdict, a qualifier with its nature, and the data a dispatched job's claim carries. */
function claim(pass: Pass, value: unknown, at: string): unknown {
  if (!isObj(value)) return value;
  const dispatched = isDispatchClaim(value);
  let next: Obj = value;
  if (isObj(value.statement)) {
    // A dispatched summary of rounds states no reason; it was never a fault, so its verdict is inconc.
    let statement = withVerdict(pass, value.statement, `${at}/statement`, dispatched ? 'inconc' : undefined);
    if (dispatched && Object.hasOwn(statement, 'data')) {
      const data = dispatchData(pass, statement.data, `${at}/statement/data`);
      if (data !== statement.data) statement = { ...statement, data };
    }
    if (statement !== value.statement) next = { ...next, statement };
  }
  if (Object.hasOwn(value, 'qualifier')) {
    const converted = qualifier(pass, value.qualifier, `${at}/qualifier`);
    if (converted !== value.qualifier) next = { ...next, qualifier: converted };
  }
  return next;
}

// ---------------------------------------------------------------- layers, requirements, items, partitions

function roundOf(pass: Pass, value: unknown, at: string): unknown {
  if (!isObj(value)) return value;
  const hasOld = Object.hasOwn(value, 'terminal'), hasCurrent = Object.hasOwn(value, 'verdict');
  if (hasOld && hasCurrent) throw mixed(`${at}/terminal`, `${at}/verdict`);
  if (hasCurrent) { pass.current(`${at}/verdict`); return value; }
  if (!hasOld) return value;
  const old = value.terminal;
  if (typeof old !== 'string' || !Object.hasOwn(VERDICT_BY_OLD_ROUND_TERMINAL, old)) return value;
  pass.old(`${at}/terminal`);
  const next = VERDICT_BY_OLD_ROUND_TERMINAL[old as keyof typeof VERDICT_BY_OLD_ROUND_TERMINAL];
  return rebuild(value, (key, entry) => (key === 'terminal' ? [['verdict', next]] : [[key, entry]]));
}

function distributionHolder(pass: Pass, value: unknown, at: string): unknown {
  if (!isObj(value)) return value;
  const hasOld = Object.hasOwn(value, 'by_terminal'), hasCurrent = Object.hasOwn(value, 'by_verdict');
  if (hasOld && hasCurrent) throw mixed(`${at}/by_terminal`, `${at}/by_verdict`);
  if (hasCurrent) { pass.current(`${at}/by_verdict`); return value; }
  if (!hasOld) return value;
  if (!isObj(value.by_terminal)) return value;
  pass.old(`${at}/by_terminal`);
  const counts = countsByVerdict(value.by_terminal, `${at}/by_terminal`);
  return rebuild(value, (key, entry) => (key === 'by_terminal' ? [['by_verdict', counts]] : [[key, entry]]));
}

/**
 * One layer of a requirement (V03). An old `unchecked` or `incomplete` terminal, and a dynamic `no_verdict`, is inconc or
 * error by the reason of the same layer (V01 R[2]); `judgment` is a pass that is not confirmed; `not_run` is none, which
 * carries no attribution; an attribution comes with its IEEE 1044 anomaly code.
 */
function layer(pass: Pass, value: unknown, at: string): unknown {
  if (!isObj(value)) return value;
  const hasOld = Object.hasOwn(value, 'terminal'), hasCurrent = Object.hasOwn(value, 'verdict');
  if (hasOld && hasCurrent) throw mixed(`${at}/terminal`, `${at}/verdict`);
  const children = (source: Obj): Obj => {
    let next = source;
    if (Array.isArray(source.rounds)) { const rounds = mapped(source.rounds, (round, where) => roundOf(pass, round, where), `${at}/rounds`); if (rounds !== source.rounds) next = { ...next, rounds }; }
    if (Object.hasOwn(source, 'distribution')) { const held = distributionHolder(pass, source.distribution, `${at}/distribution`); if (held !== source.distribution) next = { ...next, distribution: held }; }
    return next;
  };
  if (hasCurrent) { pass.current(`${at}/verdict`); return children(value); }
  if (!hasOld) return value;
  const terminal = value.terminal;
  let verdict: Verdict;
  let unconfirmed = false;
  if (value.layer === 'static') {
    if (terminal === 'pass') verdict = 'pass';
    else if (terminal === 'violation') verdict = 'fail';
    else if (terminal === 'judgment') { verdict = 'pass'; unconfirmed = true; }
    else if (terminal === 'unchecked' || terminal === 'incomplete') verdict = verdictOfReason(value.reason, `${at}/reason`, `a static ${terminal} layer`);
    else return value;
  } else if (value.layer === 'dynamic') {
    if (terminal === 'pass') verdict = 'pass';
    else if (terminal === 'fail') verdict = 'fail';
    else if (terminal === 'not_run') verdict = 'none';
    else if (terminal === 'no_verdict' || terminal === 'incomplete') verdict = verdictOfReason(value.reason, `${at}/reason`, `a dynamic ${terminal} layer`);
    else return value;
  } else return value;
  pass.old(`${at}/terminal`);
  const converted = rebuild(value, (key, entry) => {
    if (key === 'terminal') return unconfirmed ? [['verdict', verdict], ['confirmed', false]] : [['verdict', verdict]];
    if (key === 'attribution') {
      if (verdict === 'none') return [];
      const code = anomalyCodeOf(entry);
      return code !== null && !Object.hasOwn(value, 'anomaly_code') ? [[key, entry], ['anomaly_code', code]] : [[key, entry]];
    }
    return [[key, entry]];
  });
  return children(converted);
}

function requirement(pass: Pass, value: unknown, at: string): unknown {
  if (!isObj(value)) return value;
  let next: Obj = value;
  if (Array.isArray(value.layers)) { const layers = mapped(value.layers, (item, where) => layer(pass, item, where), `${at}/layers`); if (layers !== value.layers) next = { ...next, layers }; }
  if (Array.isArray(value.claims)) { const claims = mapped(value.claims, (item, where) => claim(pass, item, where), `${at}/claims`); if (claims !== value.claims) next = { ...next, claims }; }
  return next;
}

function item(pass: Pass, value: unknown, at: string): unknown {
  if (!isObj(value) || !Array.isArray(value.requirements)) return value;
  const requirements = mapped(value.requirements, (row, where) => requirement(pass, row, where), `${at}/requirements`);
  return requirements === value.requirements ? value : { ...value, requirements };
}

function partitions(pass: Pass, value: unknown, at: string): unknown {
  if (!isObj(value)) return value;
  const hasOld = ['delivered', 'incomplete'].some((key) => Object.hasOwn(value, key));
  const hasCurrent = ['accepted', 'pending'].some((key) => Object.hasOwn(value, key));
  if (hasOld && hasCurrent) throw mixed(`${at}/delivered`, `${at}/accepted`);
  if (hasCurrent) pass.current(`${at}/accepted`); else if (hasOld) pass.old(`${at}/delivered`);
  let changed = hasOld;
  const next = rebuild(value, (key, entry) => {
    const name = Object.hasOwn(DISPOSITION_BY_OLD_PARTITION, key) && hasOld ? DISPOSITION_BY_OLD_PARTITION[key as keyof typeof DISPOSITION_BY_OLD_PARTITION] : key;
    if (!Array.isArray(entry)) return [[name, entry]];
    const items = mapped(entry, (row, where) => item(pass, row, where), `${at}/${key}`);
    if (items !== entry) changed = true;
    return [[name, items]];
  });
  return changed ? next : value;
}

// ---------------------------------------------------------------- the stored shapes

/** A validation result (validation@1): partitions to delivery dispositions, layers, rounds, distributions and claims. */
function validationResult(pass: Pass, value: unknown): unknown {
  if (!isObj(value)) return value;
  let next: Obj = value;
  if (Object.hasOwn(value, 'partitions')) { const parts = partitions(pass, value.partitions, '/partitions'); if (parts !== value.partitions) next = { ...next, partitions: parts }; }
  if (Array.isArray(value.cross_item)) { const cross = mapped(value.cross_item, (row, where) => claim(pass, row, where), '/cross_item'); if (cross !== value.cross_item) next = { ...next, cross_item: cross }; }
  return next;
}

const RUN_CLAIM_ARRAYS = ['target_basis', 'device_observations', 'device_help', 'device_reads'] as const;

/**
 * A determined note of the pack's own (a group the projection returned that states a fact with its grounds, which a production
 * run promotes into a claim at its start). The groups of a run are the pack's data and are not touched, except these: the engine
 * took a group for a note when its nature was fact and its verdict support, and that is the position that is converted. A group
 * with a `verdict` of another axis ("preserved") or another `nature` is not one.
 */
function determinedNote(pass: Pass, value: unknown, at: string): unknown {
  if (!isObj(value) || value.nature !== 'fact' || value.verdict !== 'support') return value;
  pass.old(`${at}/nature`);
  return rebuild(value, (key, entry) => (key === 'nature' ? [['epistemic', 'verified']] : key === 'verdict' ? [['verdict', 'pass']] : [[key, entry]]));
}

/** A run record (run@1): the claims it keeps beside the submission, and the determined notes among its groups. */
function runRecord(pass: Pass, value: unknown): unknown {
  if (!isObj(value)) return value;
  let next: Obj = value;
  if (Array.isArray(value.groups)) { const groups = mapped(value.groups, (group, at) => determinedNote(pass, group, at), '/groups'); if (groups !== value.groups) next = { ...next, groups }; }
  for (const key of RUN_CLAIM_ARRAYS) {
    const held = value[key];
    if (!Array.isArray(held)) continue;
    const converted = mapped(held, (row, where) => claim(pass, row, where), `/${key}`);
    if (converted !== held) next = { ...next, [key]: converted };
  }
  return next;
}

/** A submission (submission@1): the nature of the cross-item entries, and the expected outcomes of the samples of its checks. */
function submission(pass: Pass, value: unknown): unknown {
  if (!isObj(value)) return value;
  let next: Obj = value;
  if (Array.isArray(value.cross_item)) {
    const cross = mapped(value.cross_item, (row, at): unknown => {
      if (!isObj(row)) return row;
      const hasOld = Object.hasOwn(row, 'nature'), hasCurrent = Object.hasOwn(row, 'epistemic');
      if (hasOld && hasCurrent) throw mixed(`${at}/nature`, `${at}/epistemic`);
      if (hasCurrent) { pass.current(`${at}/epistemic`); return row; }
      if (!hasOld || (row.nature !== 'fact' && row.nature !== 'judgment')) return row;
      pass.old(`${at}/nature`);
      const epistemic = EPISTEMIC_BY_OLD_NATURE[row.nature];
      return rebuild(row, (key, entry) => (key === 'nature' ? [['epistemic', epistemic]] : [[key, entry]]));
    }, '/cross_item');
    if (cross !== value.cross_item) next = { ...next, cross_item: cross };
  }
  if (Array.isArray(value.checks)) {
    const checks = mapped(value.checks, (check, at): unknown => {
      if (!isObj(check) || !Array.isArray(check.samples)) return check;
      const samples = mapped(check.samples, (sample, where): unknown => {
        if (!isObj(sample) || !Array.isArray(sample.expect)) return sample;
        const expect = mapped(sample.expect, (row, place) => expectedOutcome(pass, row, place), `${where}/expect`);
        return expect === sample.expect ? sample : { ...sample, expect };
      }, `${at}/samples`);
      return samples === check.samples ? check : { ...check, samples };
    }, '/checks');
    if (checks !== value.checks) next = { ...next, checks };
  }
  return next;
}

// ---------------------------------------------------------------- the dispatch journal

/** One row of a dispatch report (journal round notes, the projection a job stores): the row's terminal and what the target reported. */
function dispatchRow(pass: Pass, value: unknown, at: string): unknown {
  if (!isObj(value)) return value;
  const hasOld = Object.hasOwn(value, 'dynamic_terminal'), hasCurrent = Object.hasOwn(value, 'verdict');
  if (hasOld && hasCurrent) throw mixed(`${at}/dynamic_terminal`, `${at}/verdict`);
  if (hasCurrent) pass.current(`${at}/verdict`);
  let changed = false;
  const next = rebuild(value, (key, entry) => {
    if (key === 'dynamic_terminal' && typeof entry === 'string') {
      let verdict: Verdict;
      if (Object.hasOwn(VERDICT_BY_OLD_ROUND_TERMINAL, entry) && entry !== 'incomplete') verdict = VERDICT_BY_OLD_ROUND_TERMINAL[entry as keyof typeof VERDICT_BY_OLD_ROUND_TERMINAL];
      else if (entry === 'incomplete') verdict = verdictOfReason(value.reason, `${at}/reason`, 'a dispatched row that is incomplete');
      else return [[key, entry]];
      pass.old(`${at}/dynamic_terminal`);
      changed = true;
      return [['verdict', verdict]];
    }
    if (key === 'reported_terminal' && typeof entry === 'string') {
      const reported = mappedTerminal(entry, `${at}/reported_terminal`);
      if (reported === undefined) return [[key, entry]];
      pass.old(`${at}/reported_terminal`);
      changed = true;
      return [['reported_verdict', reported]];
    }
    if (key === 'qualifier' && isObj(entry) && Object.hasOwn(entry, 'nature')) {
      const hasEpistemic = Object.hasOwn(entry, 'epistemic');
      if (hasEpistemic) throw mixed(`${at}/qualifier/nature`, `${at}/qualifier/epistemic`);
      if (entry.nature !== 'judgment' && entry.nature !== 'unknown' && entry.nature !== 'fact') return [[key, entry]];
      pass.old(`${at}/qualifier/nature`);
      changed = true;
      // The target's report is a judgment whether or not the facts it needs were all there.
      const epistemic: Epistemic = entry.nature === 'fact' ? 'verified' : 'model_judgment';
      return [[key, rebuild(entry, (name, held) => (name === 'nature' ? [['epistemic', epistemic]] : [[name, held]]))]];
    }
    if (key === 'report_check') { const out = reportCheck(pass, entry, `${at}/report_check`); if (out !== entry) changed = true; return [[key, out]]; }
    if (key === 'judgment_premises' && Array.isArray(entry)) { const out = mapped(entry, (row, where) => claim(pass, row, where), `${at}/judgment_premises`); if (out !== entry) changed = true; return [[key, out]]; }
    return [[key, entry]];
  });
  return changed ? next : value;
}

/** The projection (the report object) a dispatched job stores: its rows and its round notes. */
export function upcastProjection(value: unknown): { value: unknown; converted: boolean } {
  const pass = new Pass();
  if (!isObj(value)) return { value, converted: false };
  let next: Obj = value;
  if (Array.isArray(value.rows)) { const rows = mapped(value.rows, (row, at) => dispatchRow(pass, row, at), '/rows'); if (rows !== value.rows) next = { ...next, rows }; }
  if (Array.isArray(value.rounds)) { const rounds = mapped(value.rounds, (row, at) => roundOf(pass, row, at), '/rounds'); if (rounds !== value.rounds) next = { ...next, rounds }; }
  return { value: next, converted: pass.converted };
}

/** An admission record a validate action keeps (the samples a submitted check was admitted on): expected outcomes and the outcomes they were compared with. */
function admission(pass: Pass, value: unknown, at: string): unknown {
  if (!isObj(value) || !Array.isArray(value.samples)) return value;
  const samples = mapped(value.samples, (sample, where): unknown => {
    if (!isObj(sample)) return sample;
    let next: Obj = sample;
    if (Array.isArray(sample.expect)) { const expect = mapped(sample.expect, (row, place) => expectedOutcome(pass, row, place), `${where}/expect`); if (expect !== sample.expect) next = { ...next, expect }; }
    if (Array.isArray(sample.outcome)) { const outcome = mapped(sample.outcome, (row, place) => checkOutcome(pass, row, place), `${where}/outcome`); if (outcome !== sample.outcome) next = { ...next, outcome }; }
    return next;
  }, `${at}/samples`);
  return samples === value.samples ? value : { ...value, samples };
}

/** An action record (action@1): the dispatch journal's round, result and terminal events, and the admission a validate action keeps. */
function actionBody(pass: Pass, value: unknown): unknown {
  if (!isObj(value) || !isObj(value.detail)) return value;
  const detail = value.detail;
  let next: Obj = detail;
  if (value.component === 'dispatch@1') {
    if (detail.phase === 'round') {
      const converted = roundOf(pass, detail, '/detail');
      if (converted !== detail) next = converted as Obj;
      if (Array.isArray(detail.rows)) { const rows = mapped(detail.rows, (row, at) => dispatchRow(pass, row, at), '/detail/rows'); if (rows !== detail.rows) next = { ...next, rows }; }
    } else if (detail.phase === 'result') {
      const hasOld = Object.hasOwn(detail, 'no_verdict'), hasCurrent = Object.hasOwn(detail, 'unresolved');
      if (hasOld && hasCurrent) throw mixed('/detail/no_verdict', '/detail/unresolved');
      if (hasCurrent) pass.current('/detail/unresolved');
      else if (hasOld) { pass.old('/detail/no_verdict'); next = rebuild(detail, (key, entry) => (key === 'no_verdict' ? [['unresolved', entry]] : [[key, entry]])); }
    } else if (detail.phase === 'terminal' && isObj(detail.reported_state)) {
      const state = detail.reported_state;
      const hasOld = Object.hasOwn(state, 'dynamic_terminal'), hasCurrent = Object.hasOwn(state, 'verdict');
      if (hasOld && hasCurrent) throw mixed('/detail/reported_state/dynamic_terminal', '/detail/reported_state/verdict');
      if (hasCurrent) pass.current('/detail/reported_state/verdict');
      else if (hasOld) {
        // The journal keeps what the executor's status map said when the target reported: evidence, which no code reads back. An
        // `incomplete` there has no single current word and is left as it was written; stopping the read of a whole job for it
        // would help nobody.
        let verdict: Verdict | undefined;
        try { verdict = mappedTerminal(state.dynamic_terminal, '/detail/reported_state/dynamic_terminal'); } catch (error) { if (!(error instanceof StoredVocabularyError) || error.problem !== 'undecidable') throw error; }
        if (verdict !== undefined) {
          pass.old('/detail/reported_state/dynamic_terminal');
          next = { ...next, reported_state: rebuild(state, (key, entry) => (key === 'dynamic_terminal' ? [['verdict', verdict]] : [[key, entry]])) };
        }
      }
    }
  }
  if (Array.isArray(detail.admission)) {
    const rows = mapped(detail.admission, (row, at) => admission(pass, row, at), '/detail/admission');
    if (rows !== detail.admission) next = { ...next, admission: rows };
  }
  return next === detail ? value : { ...value, detail: next };
}

// ---------------------------------------------------------------- an executor definition

function stateOf(pass: Pass, value: unknown, at: string): unknown {
  if (!isObj(value)) return value;
  const hasOld = Object.hasOwn(value, 'dynamic_terminal'), hasCurrent = Object.hasOwn(value, 'verdict');
  if (hasOld && hasCurrent) throw mixed(`${at}/dynamic_terminal`, `${at}/verdict`);
  if (hasCurrent) { pass.current(`${at}/verdict`); return value; }
  if (!hasOld) return value;
  const verdict = mappedTerminal(value.dynamic_terminal, `${at}/dynamic_terminal`);
  if (verdict === undefined) return value;
  pass.old(`${at}/dynamic_terminal`);
  return rebuild(value, (key, entry) => (key === 'dynamic_terminal' ? [['verdict', verdict]] : [[key, entry]]));
}

/**
 * An executor definition or the source it was resolved from (executor@1): the verdict each remote status maps to, and the
 * verdict each reported item outcome maps to. An `incomplete` there has no single current value and stops the conversion.
 */
export function upcastExecutorDefinition(value: unknown): { value: unknown; converted: boolean } {
  const pass = new Pass();
  if (!isObj(value)) return { value, converted: false };
  let next: Obj = value;
  if (isObj(value.status) && isObj(value.status.map)) {
    const map = value.status.map;
    let changed = false;
    const states = rebuild(map, (key, entry) => { const out = stateOf(pass, entry, `/status/map/${key}`); if (out !== entry) changed = true; return [[key, out]]; });
    if (changed) next = { ...next, status: { ...value.status, map: states } };
  }
  if (isObj(value.result) && isObj(value.result.map)) {
    const map = value.result.map;
    let changed = false;
    const answers = rebuild(map, (key, entry) => {
      if (typeof entry !== 'string') return [[key, entry]];
      if (CURRENT_VERDICT.has(entry)) { if (entry !== 'pass' && entry !== 'fail') pass.current(`/result/map/${key}`); return [[key, entry]]; }
      if (entry === 'no_verdict' || entry === 'not_run' || entry === 'incomplete') {
        const verdict = mappedTerminal(entry, `/result/map/${key}`)!;
        pass.old(`/result/map/${key}`);
        changed = true;
        return [[key, verdict]];
      }
      return [[key, entry]];
    });
    if (changed) next = { ...next, result: { ...value.result, map: answers } };
  }
  return { value: next, converted: pass.converted };
}

// ---------------------------------------------------------------- the entry points

export interface UpcastResult { body: unknown; converted: boolean }

/** The record kinds whose bodies carry a vocabulary that model 97 changed. */
export const UPCAST_RECORD_KINDS = ['claim', 'run', 'submission', 'validation_result', 'action'] as const;

/**
 * A stored record body in the current vocabulary. Bodies of kinds and schemas that model 97 did not touch, and bodies already
 * in the current vocabulary, come back as the same object. A `result_summary` of the older shape is not converted: it is a
 * projection of its result and a reader that finds it in the wrong shape reads the result instead (result-summary.ts).
 */
export function upcastRecordBody(kind: string, schema: string, body: unknown): UpcastResult {
  const pass = new Pass();
  let next: unknown = body;
  if (kind === 'claim' && schema === 'claim@1') next = claim(pass, body, '');
  else if (kind === 'run' && schema === 'run@1') next = runRecord(pass, body);
  else if (kind === 'submission' && schema === 'submission@1') next = submission(pass, body);
  else if (kind === 'validation_result' && schema === 'validation@1') next = validationResult(pass, body);
  else if (kind === 'action' && schema === 'action@1') next = actionBody(pass, body);
  return { body: next, converted: pass.converted };
}

// ---------------------------------------------------------------- references into older records

/** The name a partition of an older validation result has now. */
const renamePartition = (token: string): string => (Object.hasOwn(DISPOSITION_BY_OLD_PARTITION, token) ? DISPOSITION_BY_OLD_PARTITION[token as keyof typeof DISPOSITION_BY_OLD_PARTITION] : token);

/** Tokens under one claim: where the nature stood, the epistemic axis now stands. */
function claimTokens(tokens: readonly string[], from: number, out: string[]): string[] {
  const rest = tokens.slice(from);
  if (rest[0] === 'qualifier' && rest[1] === 'nature') return [...out, 'qualifier', 'epistemic', ...rest.slice(2)];
  return [...out, ...rest];
}

/**
 * A JSON Pointer into a stored record, as the older Hub wrote it (`rec:<digest>#/partitions/delivered/2`), as a pointer into
 * the body that is read now. Tokens already in the current vocabulary come back as they are. Null when the place no longer
 * exists as one place: two old terminals that one verdict now counts together cannot be told apart in a distribution.
 */
export function translateRecordPointer(kind: string, schema: string, tokens: readonly string[]): string[] | null {
  const copy = [...tokens];
  if (kind === 'claim' && schema === 'claim@1') return claimTokens(tokens, 0, []);
  if (kind === 'run' && schema === 'run@1') {
    return (RUN_CLAIM_ARRAYS as readonly string[]).includes(tokens[0] ?? '') && tokens.length > 2 ? claimTokens(tokens, 2, tokens.slice(0, 2)) : copy;
  }
  if (kind === 'submission' && schema === 'submission@1') {
    return tokens[0] === 'cross_item' && tokens[2] === 'nature' ? [tokens[0], tokens[1], 'epistemic', ...tokens.slice(3)] : copy;
  }
  if (kind === 'validation_result' && schema === 'validation@1') {
    if (tokens[0] === 'cross_item') return tokens.length > 2 ? claimTokens(tokens, 2, tokens.slice(0, 2)) : copy;
    if (tokens[0] !== 'partitions') return copy;
    const out = ['partitions'];
    if (tokens.length > 1) out.push(renamePartition(tokens[1]));
    if (tokens.length < 6 || tokens[3] !== 'requirements') return [...out, ...tokens.slice(2)];
    out.push(tokens[2], 'requirements', tokens[4]);
    if (tokens[5] === 'claims') return tokens.length > 7 ? claimTokens(tokens, 7, [...out, 'claims', tokens[6]]) : [...out, ...tokens.slice(5)];
    if (tokens[5] !== 'layers' || tokens.length < 8) return [...out, ...tokens.slice(5)];
    out.push('layers', tokens[6]);
    const key = tokens[7];
    if (key === 'terminal') return [...out, 'verdict', ...tokens.slice(8)];
    if (key === 'rounds' && tokens.length > 9) return [...out, 'rounds', tokens[8], tokens[9] === 'terminal' ? 'verdict' : tokens[9], ...tokens.slice(10)];
    if (key === 'distribution' && tokens[8] === 'by_terminal') {
      if (tokens.length === 9) return [...out, 'distribution', 'by_verdict'];
      const word = tokens[9];
      // pass, fail and not_run each have one verdict; no_verdict and incomplete are counted together under inconc now.
      if (word === 'pass' || word === 'fail') return [...out, 'distribution', 'by_verdict', word, ...tokens.slice(10)];
      if (word === 'not_run') return [...out, 'distribution', 'by_verdict', 'none', ...tokens.slice(10)];
      return null;
    }
    return [...out, ...tokens.slice(7)];
  }
  if (kind === 'action' && schema === 'action@1' && tokens[0] === 'detail') {
    if (tokens[1] === 'terminal') return ['detail', 'verdict', ...tokens.slice(2)];
    if (tokens[1] === 'no_verdict') return ['detail', 'unresolved', ...tokens.slice(2)];
    if (tokens[1] === 'rows' && tokens[3] === 'dynamic_terminal') return ['detail', 'rows', tokens[2], 'verdict', ...tokens.slice(4)];
  }
  return copy;
}

// ---------------------------------------------------------------- what is not converted: pack content published before model 97

/** The verdict words the check outcomes of a pack used before model 97. */
export const RETIRED_VERDICTS = ['support', 'refute', 'unknown', 'abstain'] as const;
const RETIRED_VERDICT_SET: ReadonlySet<string> = new Set(RETIRED_VERDICTS);

/**
 * Whether a JSON file of a published pack still holds a word model 97 retired, in the position the pack shapes give it: the
 * expected verdict of a sample, the outcome an expected refutation of a requirement names, the verdict an empty range gives. A pack
 * is code and declarations, not a record: nothing of it is converted, since what its functions return cannot be; a version published
 * before this change is refused where it is used (named, with the next step). Returns the position and the word, or null.
 */
export function retiredVocabularyInPackFile(path: string, value: unknown): string | null {
  if (!isObj(value)) return null;
  if (path === 'requirements.json' && Array.isArray(value.requirements)) {
    for (const [index, row] of value.requirements.entries()) {
      const overrides = isObj(row) && isObj(row.expected) && Array.isArray(row.expected.overrides) ? row.expected.overrides : [];
      for (const [at, override] of overrides.entries()) if (isObj(override) && override.outcome === 'refute') return `${path} 的 /requirements/${index}/expected/overrides/${at}/outcome 写着 refute`;
    }
  }
  if (path.startsWith('samples/') && Array.isArray(value.expect)) {
    for (const [at, row] of value.expect.entries()) if (isObj(row) && typeof row.verdict === 'string' && RETIRED_VERDICT_SET.has(row.verdict)) return `${path} 的 /expect/${at}/verdict 写着 ${row.verdict}`;
  }
  if (path.startsWith('tables/') && Array.isArray(value.checks)) {
    for (const [at, row] of value.checks.entries()) {
      const empty = isObj(row) && isObj(row.threshold) ? row.threshold.empty : undefined;
      if (empty === 'refute' || empty === 'support') return `${path} 的 /checks/${at}/threshold/empty 写着 ${empty}`;
    }
  }
  return null;
}

/** The retired verdict words a pack function returned, read from the structure of what it returned (an array of objects with a verdict). */
export function retiredVerdictsReturned(output: unknown): string[] {
  if (!Array.isArray(output)) return [];
  return [...new Set(output.flatMap((row) => (isObj(row) && typeof row.verdict === 'string' && RETIRED_VERDICT_SET.has(row.verdict) ? [row.verdict] : [])))];
}
