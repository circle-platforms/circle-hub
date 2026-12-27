// The compiles of a work folder that were set aside, in a file that stays at its root. Their open runs, their jobs on the devices and the bookings they took themselves outlive the move of their files, a stop, a renewal and a further
// compile, and whoever ends a launch, sends a workbook or releases a booking has to know of them.
import { existsSync } from 'node:fs';
import { readdir, readFile, rename, mkdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { RUN_ID } from './generated/skills/run-tools/hub-client/index.ts';
import { isRecord } from './text.ts';
import { replaceFile } from './whole-file.ts';

export const PREVIOUS_FILE = 'previous-compiles.json';
export interface PreviousBooking { run: string; /** The compile took it itself. */ acquired: boolean; /** It was released by then. */ released?: true; inventory?: string; /** What the devices had when the compile was opened under it. */ build?: string }
export interface PreviousCompile {
  into: string; /** When it was set aside. */ at: string;
  /** What goes there, in this order. Kept before the first of it moves, so that a set-aside that was cut is finished by it. */ names: string[]; moved: boolean;
  /** The user wanted to begin anew. */ anew?: true;
  recompose_runs: string[]; plan_runs: string[]; merge_runs: string[]; bookings: PreviousBooking[]; inventory?: string;
  /** The runs that need nothing any more. */ ended?: string[]; /** Nothing of it is on the devices any more. */ jobs_over?: true;
}
const parse = (text: string): unknown => { try { return JSON.parse(text); } catch { return null; } };
const readJson = async (path: string): Promise<unknown> => parse(await readFile(path, 'utf8').catch(() => 'null'));

export async function previousCompiles(folder = '.'): Promise<PreviousCompile[]> {
  const kept = await readJson(join(folder, PREVIOUS_FILE));
  return isRecord(kept) && Array.isArray(kept.compiles) ? (kept.compiles.filter(isRecord) as unknown as PreviousCompile[]) : [];
}
export const keepPrevious = (compiles: readonly PreviousCompile[]): Promise<void> => replaceFile(PREVIOUS_FILE, JSON.stringify({ schema: 'previous-compiles@1', compiles }, null, 2) + '\n');

const TIME = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** When a run was opened: the first ten characters of its number are the time. NaN where they are none. */
export const openedAt = (run: string): number => { const digits = [...run.replace(/^run_/, '').slice(0, 10).toUpperCase()].map((one) => TIME.indexOf(one)); return digits.length === 10 && !digits.includes(-1) ? digits.reduce((all, one) => all * 32 + one, 0) : NaN; };
/** The files of a compile that name its runs, wherever its rounds and parts have them. */
const NAMING = new Set(['open-compile.json', 'open-compile.batches.json', 'pipeline.json', 'open-merge.json', 'merge-state.json']);
async function naming(name: string, depth = 3): Promise<string[]> {
  const inside = await readdir(name, { withFileTypes: true }).catch(() => []);
  return (await Promise.all(inside.map(async (one) => (one.isFile() ? (NAMING.has(one.name) ? [join(name, one.name)] : []) : one.isDirectory() && depth > 1 ? naming(join(name, one.name), depth - 1) : [])))).flat();
}
/** The runs and bookings of the compile whose files these are. */
export async function runsOfCompile(files: readonly string[], folders: readonly string[]): Promise<Pick<PreviousCompile, 'recompose_runs' | 'plan_runs' | 'merge_runs' | 'bookings' | 'inventory'>> {
  const recompose = new Set<string>(), plan = new Set<string>(), merge = new Set<string>(), bookings = new Map<string, PreviousBooking>();
  const into: Record<string, Set<string>> = { recompose_run: recompose, plan_run: plan, late_run: plan, batch_plan_run: plan, merge_run: merge }, histories: Record<string, Set<string>> = { plan_history: plan, recompose_history: recompose };
  const add = (set: Set<string>, run: unknown): void => { if (typeof run === 'string' && RUN_ID.test(run)) set.add(run); };
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (!isRecord(value)) return;
    for (const [key, one] of Object.entries(value)) {
      if (into[key]) add(into[key], one);
      else if (histories[key] && Array.isArray(one)) for (const row of one) if (isRecord(row)) add(histories[key], row.run);
      if (key !== 'cases') walk(one);
    }
  };
  let inventory: string | undefined;
  for (const file of [...files, ...(await Promise.all(folders.map((name) => naming(name)))).flat()]) {
    const value = await readJson(file);
    walk(value);
    if (!isRecord(value) || value.schema !== 'open-compile@1') continue;
    const own = typeof value.inventory === 'string' && value.inventory ? value.inventory : undefined;
    inventory ??= own;
    if (typeof value.booking === 'string' && RUN_ID.test(value.booking)) bookings.set(value.booking, { run: value.booking, acquired: value.booking_acquired === true || bookings.get(value.booking)?.acquired === true, ...(own ? { inventory: own } : {}), ...(typeof value.build === 'string' && value.build ? { build: value.build } : {}) });
  }
  return { recompose_runs: [...recompose], plan_runs: [...plan], merge_runs: [...merge], bookings: [...bookings.values()], ...(inventory ? { inventory } : {}) };
}

/** On Windows a file that somebody has open, or that a scanner looks at, cannot be moved for a moment. */
const HELD = new Set(['EPERM', 'EACCES', 'EBUSY']), TRIES = 6;
/** Moves what is still there of a set-aside, in its order. What stands at its new place already gets another name beside it: nothing is written over. */
export async function moveAside(one: PreviousCompile, pause = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); })): Promise<string[]> {
  const moved: string[] = [];
  for (const name of one.names) {
    if (!existsSync(name)) continue;
    let to = join(one.into, name);
    for (let n = 2; existsSync(to); n++) to = join(one.into, dirname(name), `${n}-${basename(name)}`);
    await mkdir(dirname(to), { recursive: true });
    for (let tries = 1; ; tries++) try { await rename(name, to); break; } catch (error) { if (tries === TRIES || !HELD.has(String((error as NodeJS.ErrnoException).code))) throw error; await pause(100 * tries); }
    moved.push(name);
  }
  return moved;
}
