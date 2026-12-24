// The files of the work directory that the task of a writer is made from (functions/writer-task.ts): the plan in its output file, the logs of the runs, the reads of the test hosts and
// the commands that an analysis asked to be looked at.
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { HOST_READS_DIRECTORY } from '../functions/device-read-lines.ts';
import type { HostRead } from '../functions/host-facts.ts';
import { PLAN_IR_SCHEMA_VERSION } from '../functions/generated/skills/command-tools/plan-lowering/index.ts';
import { isRecord } from '../functions/text.ts';
import type { HeldPlan } from '../functions/writer-task.ts';

const text = (path: string): Promise<string | null> => readFile(path, 'utf8').catch(() => null);
const json = async (path: string): Promise<unknown> => { try { return JSON.parse((await text(path)) ?? 'null'); } catch { return null; } };
const rows = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);

/** What the output file holds: a draft with the files it names, or the plan in the form it was sent in. `became` is what the pipeline knows of it (HeldPlan.was). */
export async function heldPlan(cwd: string, out: string, became?: string): Promise<HeldPlan | null> {
  const plan = await json(join(cwd, out)), was = (['passed', 'ran', 'new'] as const).find((one) => one === became), known = was === undefined ? {} : { was };
  if (!isRecord(plan)) return null;
  if (plan.schema !== PLAN_IR_SCHEMA_VERSION) return isRecord(plan.slots) || Array.isArray(plan.steps) || Array.isArray(plan.blocks) ? { form: 'sent', beside: [], ...known } : null;
  const calls = [...rows(plan.steps), ...rows(plan.blocks).map((block) => block.call).filter(isRecord)];
  const names = [...rows(plan.scripts).filter((script) => script.program === undefined).map((script) => script.name), ...calls.map((call) => (isRecord(call.file) ? call.file.from : undefined))];
  return { form: 'draft', beside: [...new Set(names.filter((name): name is string => typeof name === 'string' && basename(name) === name && existsSync(join(cwd, dirname(out), name))))], ...known };
}

export async function hostReads(cwd: string): Promise<{ python: HostRead[]; environment: HostRead[] }> {
  const dir = join(cwd, HOST_READS_DIRECTORY), names = (await readdir(dir).catch(() => [] as string[])).sort();
  const of = async (kind: string): Promise<HostRead[]> => { const found: HostRead[] = []; for (const name of names) { const hit = new RegExp(`^${kind}-(.+)\\.txt$`).exec(name), words = hit && await text(join(dir, name)); if (hit && words) found.push({ host: hit[1]!, text: words }); } return found; };
  return { python: await of('python'), environment: await of('env') };
}

/** The commands an analysis of the last run asks the next writer to look at. They stand beside its note, in the folder of the analyses. */
export async function askedCommands(cwd: string, priorNotes: string | undefined, out: string): Promise<string[]> {
  const last = priorNotes?.split(',').map((one) => one.trim()).filter(Boolean).at(-1);
  if (last === undefined || last === '-') return [];
  const hints = await json(join(cwd, dirname(last), 'analysis', `${basename(out, '.json')}.hints.json`));
  return isRecord(hints) && Array.isArray(hints.commands_to_check) ? hints.commands_to_check.filter((one): one is string => typeof one === 'string') : [];
}
/** The sessions of a run as they were returned. They lie beside its log. */
export async function sessionsOf(cwd: string, evidence: { logFile: string | null; sessionFiles: Readonly<Record<string, string | null>> } | null | undefined): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  if (evidence?.logFile) for (const [name, file] of Object.entries(evidence.sessionFiles)) { const words = file && await text(join(cwd, dirname(evidence.logFile), basename(file))); if (words) found[name] = words; }
  return found;
}
export const logOf = (cwd: string, file: string | null | undefined): Promise<string | null> => (file ? text(join(cwd, file)) : Promise.resolve(null));
