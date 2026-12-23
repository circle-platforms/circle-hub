// The bookings a compile holds when a launch of the flow ends, settled by one set of rules for the delivery, for a stop the user asked for and for the end of a
// compile that delivers nothing. A launch settles the booking the compile ran on (the one its open record names) and, when it was given another, that one too.
// A booking is released only when this compile took it itself or the user asked for it, and one the flow state already records as released is not released
// again: what was released is written into the flow state (compile-checkpoint.json), where a later launch in the same work folder reads it.
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { RUN_ID } from './generated/skills/run-tools/hub-client/index.ts';
import { failCall, isRecord } from './text.ts';
import { replaceFile } from './whole-file.ts';
import { DEFAULT_DOCS, settledBooking, type GivenBooking, type OpenedBooking, type Settled } from '../tools/open-compile.ts';

/** The booking the compile ran on (the open record's), or the one this launch was given when that is another. */
export type BookingRole = 'ran_on' | 'given';
export interface BookingToSettle extends OpenedBooking { role: BookingRole }
export interface SettledBooking { role: BookingRole; settled: Settled }

/**
 * What a launch settles when it ends: the booking the compile ran on first, then the one this launch was given when it is another. A launch given the
 * record's own booking, or none, settles the record's; a record that names none leaves the booking this launch was given as the only one.
 */
export function bookingsToSettle(recorded: OpenedBooking | null, given: GivenBooking | null): BookingToSettle[] {
  const named = settledBooking(recorded, given);
  if (named === null) return [];
  if (recorded === null) return [{ ...named, role: 'given' }];
  if (named.run === recorded.run) return [{ ...recorded, role: 'ran_on' }];
  return [{ ...recorded, role: 'ran_on' }, { ...named, role: 'given' }];
}

export interface SettleFlags { keep: boolean; release: boolean }
export type Decision = { booking: BookingToSettle } & ({ act: 'release' } | { act: 'keep'; asked: boolean } | { act: 'already' } | { act: 'hold'; reason: string });

/** What is to be done with each booking, before the Hub is asked anything: the flow state's word that it was released comes first, then what the user asked for. */
export function decide(bookings: readonly BookingToSettle[], flags: SettleFlags, released: ReadonlySet<string>): Decision[] {
  return bookings.map((booking): Decision => {
    if (released.has(booking.run)) return { booking, act: 'already' };
    if (flags.keep) return { booking, act: 'keep', asked: true };
    if (!booking.acquired && !flags.release) return { booking, act: 'keep', asked: false };
    return { booking, act: 'release' };
  });
}

/** Leaves every booking that is not already released where it is, for a reason: devices still run, or the compile is still going. */
export const holdAll = (decisions: readonly Decision[], reason: string): Decision[] => decisions.map((decision) => (decision.act === 'already' ? decision : { booking: decision.booking, act: 'hold', reason }));

const recordedInventory = (booking: OpenedBooking): string | null => (typeof booking.inventory === 'string' && booking.inventory ? booking.inventory : null);
/** A record written before the open tool named the inventory has none: its booking was made with the default one. */
export const inventoryOrDefault = (booking: OpenedBooking): string => recordedInventory(booking) ?? DEFAULT_DOCS.inventory;
/** The delivery refuses before it writes anything when a booking it is to release has no inventory to release with. */
export function requireInventories(decisions: readonly Decision[]): void {
  if (decisions.some((decision) => decision.act === 'release' && recordedInventory(decision.booking) === null)) failCall('invalid_parameters', '开编译记录没有绑定的设备清单', '使用带本次预订清单的开编译记录');
}

/** Carries the decisions out in order; only a release asks the Hub. */
export async function carryOut(decisions: readonly Decision[], release: (run: string, inventory: string) => Promise<Settled>, inventoryOf: (booking: BookingToSettle) => string): Promise<SettledBooking[]> {
  const outcomes: SettledBooking[] = [];
  for (const decision of decisions) {
    const { booking } = decision;
    const settled: Settled = decision.act === 'already' ? { run: booking.run, state: 'released_before' }
      : decision.act === 'keep' ? { run: booking.run, state: 'kept', asked: decision.asked }
      : decision.act === 'hold' ? { run: booking.run, state: 'kept', asked: false, reason: decision.reason }
      : await release(booking.run, inventoryOf(booking));
    outcomes.push({ role: booking.role, settled });
  }
  return outcomes;
}

/** Whether the booking is released now, by this call or before it. */
export const isReleased = (settled: Settled): boolean => settled.state === 'released' || settled.state === 'released_before';

// ---------------------------------------------------------------- what the flow state records

export const CHECKPOINT_FILE = 'compile-checkpoint.json';
const checkpointFile = (statePath: string): string => join(dirname(statePath), CHECKPOINT_FILE);
const BASE_CHECKPOINT = { schema: 'compile-checkpoint@1', idempotency: {}, refusals: 0, batch_refusals: {}, verified: 0, counted_refusals: [], relaunch_resubmits: {}, stopped_unsent: {} };

async function readCheckpoint(statePath: string): Promise<Record<string, unknown> | null> {
  try { const value: unknown = JSON.parse(await readFile(checkpointFile(statePath), 'utf8')); return isRecord(value) ? value : null; } catch { return null; }
}
/** The booking runs among the entries of a list, each once, in the order given. */
export const unionReleased = (...lists: readonly unknown[]): string[] => [...new Set(lists.flatMap((list) => (Array.isArray(list) ? list.filter((run): run is string => typeof run === 'string' && RUN_ID.test(run)) : [])))];

/** The bookings the flow state records as released: the compile's checkpoint beside the state file (none when there is no state file to name or no checkpoint yet). */
export async function releasedBookings(statePath: string | undefined): Promise<ReadonlySet<string>> {
  return new Set(statePath === undefined ? [] : unionReleased((await readCheckpoint(statePath))?.released_bookings));
}

/**
 * Writes what a launch settled into the checkpoint of the flow state, creating it when there is none: the bookings released only ever join the ones recorded, and
 * `patch` is what the caller says besides. The flow rewrites the whole checkpoint at its next step (pipeline.ts checkpoint), which keeps the released bookings.
 */
export async function recordReleased(statePath: string, runs: readonly string[], patch: Record<string, unknown> = {}): Promise<void> {
  if (!runs.length && !Object.keys(patch).length) return;
  const existing = await readCheckpoint(statePath), released = unionReleased(existing?.released_bookings, runs);
  const next = { ...BASE_CHECKPOINT, ...(existing ?? {}), ...patch, ...(released.length ? { released_bookings: released } : {}) };
  const target = checkpointFile(statePath);
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  await replaceFile(target, JSON.stringify(next, null, 2) + '\n');
}

// ---------------------------------------------------------------- what is said

const SUBJECT = { single: '测试环境的预订', ran_on: '编译开始时用的测试环境预订', given: '这次启动给的测试环境预订', both: '两份测试环境的预订' } as const;
const reasonWords = (reason: string): string => reason.replace(/。+$/u, '');
function sentence(settled: Settled, subject: string, both: boolean): string {
  const all = both ? '都' : '';
  switch (settled.state) {
    case 'released': return `${subject}${all}已释放。`;
    case 'released_before': return `${subject}在此前${all}已释放，这次没有再释放。`;
    case 'kept':
      if (settled.reason !== undefined) return `${subject}${all}暂未释放（${reasonWords(settled.reason)}）。不再使用时请要求释放。`;
      return settled.asked ? `${subject}${all}按要求保留。` : `${subject}${all}仍保留（不是这次编译预订的）。不再使用时请要求释放。`;
    default: return `${subject}${settled.state === 'unknown' ? '是否已释放未知' : '没有释放'}：${reasonWords(settled.reason)}。请再要求释放一次，或请管理员检查。`;
  }
}
const alike = (a: Settled, b: Settled): boolean => a.state === b.state && (a.state === 'released' || a.state === 'released_before' || (a.state === 'kept' && b.state === 'kept' && a.asked === b.asked && a.reason === b.reason));

/** The sentences a user reads about the bookings of a launch, one line each and no run numbers: one booking in the words of the single booking, two by their roles or together when they ended alike. */
export function bookingLines(outcomes: readonly SettledBooking[]): string[] {
  const [first, second] = outcomes;
  if (first === undefined) return [];
  if (second === undefined) return [sentence(first.settled, SUBJECT.single, false)];
  if (alike(first.settled, second.settled)) return [sentence(first.settled, SUBJECT.both, true)];
  return outcomes.map((outcome) => sentence(outcome.settled, SUBJECT[outcome.role], false));
}

/** What the machine part of an answer adds about a booking: the next step for the model, with the run it is about. */
export function bookingNext(settled: Settled): string[] {
  if (settled.state === 'kept' && !settled.asked && settled.reason === undefined) return [`预订 ${settled.run} 不是这次编译预订的，没有释放；用户要求时在重跑时加 \`--release-booking yes\`，或按 test-bed skill 的 release 释放`];
  if (settled.state === 'not_released') return [`预订 ${settled.run} 没有释放（原因见 booking.reason）：按 test-bed skill 的 release 再试一次，仍被拒绝就把原话告诉用户`];
  if (settled.state === 'unknown') return [`预订 ${settled.run} 是否已释放未知（原因见 booking.reason）：按 test-bed skill 的 release 再试一次；答复说没有持有这个预订的，不能当成已经释放，把原话告诉用户，请预订的持有人或管理员检查`];
  return [];
}

/** The machine form of one outcome: the run and what became of it, with the Hub's words when it gave some. */
export const bookingJson = (settled: Settled): { run: string; state: Settled['state']; reason?: string } => ({ run: settled.run, state: settled.state, ...('reason' in settled && settled.reason ? { reason: settled.reason } : {}) });
