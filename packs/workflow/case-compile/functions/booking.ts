// The bookings a compile holds when a launch of the flow ends, settled by one set of rules for the delivery, for a stop the user asked for and for the end of a
// compile that delivers nothing. A launch settles the booking the compile ran on (the one its open record names), the one that the round it is at is under, and the one it was given, each once.
// A booking is released only when this compile took it itself or the user asked for it, and one the flow state already records as released is not released
// again: what was released is written into the flow state (compile-checkpoint.json), where a later launch in the same work folder reads it.
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { RUN_ID } from './generated/skills/run-tools/hub-client/index.ts';
import type { PreviousCompile } from './previous-compiles.ts';
import { failCall, isRecord } from './text.ts';
import { replaceFile } from './whole-file.ts';
import { DEFAULT_DOCS, settledBooking, type GivenBooking, type OpenedBooking, type Settled } from '../tools/open-compile.ts';

/** The booking the compile ran on (the open record's), the one its round is under, or the one this launch was given, where they are others; and one that a compile set aside in this folder had taken itself (`previous`). */
export type BookingRole = 'ran_on' | 'round' | 'given' | 'previous';
export interface BookingToSettle extends OpenedBooking { role: BookingRole }
export interface SettledBooking { role: BookingRole; settled: Settled }

/**
 * What a launch settles when it ends: the booking the compile ran on first, then the one this launch was given when it is another. A launch given the
 * record's own booking, or none, settles the record's; a record that names none leaves the booking this launch was given as the only one. `round`: the one of the round's own record, which an earlier launch may have been given.
 */
export function bookingsToSettle(recorded: OpenedBooking | null, given: GivenBooking | null, round: OpenedBooking | null = null): BookingToSettle[] {
  if (round !== null && recorded !== null && round.run !== recorded.run) {
    const [first, ...others] = bookingsToSettle(recorded, given);
    // The record of the round says whether the compile took it itself, as that of the compile does for its own.
    return [first!, { ...round, role: others.some((one) => one.run === round.run) ? 'given' : 'round' }, ...others.filter((one) => one.run !== round.run)];
  }
  const named = settledBooking(recorded, given);
  if (named === null) return [];
  if (recorded === null) return [{ ...named, role: 'given' }];
  if (named.run === recorded.run) return [{ ...recorded, role: 'ran_on' }];
  return [{ ...recorded, role: 'ran_on' }, { ...named, role: 'given' }];
}

/**
 * With the bookings that compiles set aside in this folder had taken themselves: nobody else knows of them any more. They come first, and one that this compile runs on too is one that a compile took itself.
 * `over`: only those of compiles that have nothing on the devices any more.
 */
export function withPrevious(bookings: readonly BookingToSettle[], previous: readonly PreviousCompile[], over = false): BookingToSettle[] {
  const taken = new Map(previous.filter((one) => !over || one.jobs_over).flatMap((one) => one.bookings).filter((one) => one.acquired && !one.released).map((one) => [one.run, one] as const));
  return [...[...taken.values()].filter((one) => !bookings.some(({ run }) => run === one.run)).map((one) => ({ run: one.run, acquired: true, inventory: one.inventory, role: 'previous' as const })), ...bookings.map((one) => (taken.has(one.run) ? { ...one, acquired: true } : one))];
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

const SUBJECT = { single: '测试环境的预订', ran_on: '编译开始时用的测试环境预订', round: '编译现在用的测试环境预订', given: '这次启动给的测试环境预订', previous: '上一次编译的测试环境预订', both: '两份测试环境的预订' } as const;
/** Why the Hub did not release one, or did not say whether it had, is told to the model beside it (bookingNext, bookingJson). */
function sentence(settled: Settled, subject: string, both: boolean): string {
  const all = both ? '都' : '';
  switch (settled.state) {
    case 'released': return `${subject}${all}已释放。`;
    case 'released_before': return `${subject}之前${all}已经释放。`;
    case 'kept':
      if (settled.reason !== undefined) return `${subject}${all}还没有释放（${settled.reason.replace(/。+$/u, '')}）。不用时可以要求释放。`;
      return settled.asked ? `${subject}${all}按您的要求保留。` : `${subject}${all}还保留着（是您预订的）。不用时可以要求释放。`;
    default: return `${settled.state === 'unknown' ? `没能确认${subject}有没有释放` : `${subject}没有释放`}。请再要求释放一次，或请管理员检查。`;
  }
}
const alike = (a: Settled, b: Settled): boolean => a.state === b.state && (a.state === 'released' || a.state === 'released_before' || (a.state === 'kept' && b.state === 'kept' && a.asked === b.asked && a.reason === b.reason));

/** The sentences a user reads about the bookings of a launch, one line each and no run numbers: one booking in the words of the single booking, several by their roles, or two together when they ended alike. */
export function bookingLines(outcomes: readonly SettledBooking[]): string[] {
  const [first, second, third] = outcomes;
  if (first === undefined) return [];
  if (second === undefined) return [sentence(first.settled, SUBJECT.single, false)];
  if (third === undefined && alike(first.settled, second.settled)) return [sentence(first.settled, SUBJECT.both, true)];
  return outcomes.map((outcome) => sentence(outcome.settled, SUBJECT[outcome.role], false));
}

/** What the model is told to do about a booking that is still held, or may be, with the run it is about. */
export function bookingNext(settled: Settled): string[] {
  if (settled.state === 'kept' && !settled.asked && settled.reason === undefined) return [`The compile did not make the booking ${settled.run} and has not released it. When the user asks for that, start compile-flow again with release_booking true, or release it as the test-bed skill says.`];
  if (settled.state === 'not_released') return [`The booking ${settled.run} was not released, for the reason in booking.reason. Release it once more as the test-bed skill says. Where that is refused too, tell the user the words of the refusal.`];
  if (settled.state === 'unknown') return [`Whether the booking ${settled.run} is released is not known, for the reason in booking.reason. Release it once more as the test-bed skill says. An answer that this account does not hold it does not show that it was released: tell the user these words, and that whoever holds the booking or an administrator has to look.`];
  return [];
}

/** The same of all the bookings of a launch, as the field `next` of an answer; none where nothing is to be done. */
export const nextOf = (outcomes: readonly SettledBooking[]): { next?: string } => { const next = outcomes.flatMap(({ settled }) => bookingNext(settled)); return next.length ? { next: next.join(' ') } : {}; };

/** The machine form of one outcome: the run and what became of it, with the Hub's words when it gave some. */
export const bookingJson = (settled: Settled): { run: string; state: Settled['state']; reason?: string } => ({ run: settled.run, state: settled.state, ...('reason' in settled && settled.reason ? { reason: settled.reason } : {}) });
