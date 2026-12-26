// What a run of a case says where it says nothing of its plan: the runner carried a command out no further and wrote why (diag-<row>.txt, neverSent of delivery.ts), or the checks were given the output of other commands.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { failedChecksOfLog } from './failure-packet.ts';
import { misreadChecks } from './host-reply.ts';
import { isRecord } from './text.ts';

/** A row of the returns with the folder that holds it. */
export interface Returned { dir: string; row: Record<string, unknown> }
const textIn = async (dir: string, name: string): Promise<string> => (name === '' || name.startsWith('/') || name.split(/[\\/]/).includes('..') ? '' : readFile(join(dir, name), 'utf8').catch(() => ''));

/** The reasons of the runner, each once. `chars`: what there is room for. */
export async function runnerSaid({ dir, row }: Returned, chars = 750): Promise<string> {
  const said = new Set<string>();
  for (const name of Object.values(isRecord(row.sessions) ? row.sessions : {})) for (const line of (await textIn(dir, String(name))).split(/\r?\n/)) if (line.trim()) said.add(line.trim());
  return [...said].join('; ').slice(0, chars);
}

/** The host commands whose replies the failed checks of a case were given instead of their own, when that is true of every one of them; otherwise none. A run like that says nothing of the plan. */
export async function repliesOfOthers({ dir, row }: Returned): Promise<string[]> {
  // The passed checks are reviewed where the returns are read (download-returns.ts).
  if (Array.isArray(row.misread) && row.misread.length) return row.misread.map(String);
  if (row.verdict !== 'fail' || typeof row.log !== 'string') return [];
  const text = await textIn(dir, row.log), { checks } = failedChecksOfLog(text), misread = new Map(misreadChecks(text).map((one) => [one.n, one.command]));
  const read = checks.map((check) => misread.get(check.n) ?? check.late);
  return read.length && read.every((command) => command !== undefined) ? [...new Set(read as string[])] : [];
}
