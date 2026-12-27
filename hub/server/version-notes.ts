// What the answers of start_run and get_nodes say of a version beyond its own tree (15-2, 08-12): that its manual is not there and
// what he may do about it, and the sources he set for it. Facts come from the knowledge package (manualOf, the supplements of
// his own knowledge bases); this module only words them, for the model that called the tool.
import type { RunSummary } from '../../contracts/src/run.ts';
import type { ManualState } from '../ports.ts';
import type { Principal } from '../records/api.ts';
import type { ServerDeps } from './api.ts';
import type { KnowledgeSupplement } from '../../contracts/src/tools.ts';
import { said } from './for-model.ts';

/** What a run that locked a version tells its runner of the manual of that version and of the sources he set for it. */
export function versionNoticeLines(manual: ManualState | null, product: string, attached: readonly { title: string }[]): string[] {
  const lines: string[] = [];
  if (manual !== null) {
    const label = manual.asked.find((row) => row.label !== null)?.label;
    const system = label ? said(label) : 'the document server';
    const which = `build ${manual.build}${manual.line === null ? '' : ` (version line ${manual.line})`}`;
    const names = manual.asked.map((row) => row.external).join(', ');
    if (manual.state === 'absent') {
      lines.push(`The manual of ${which} is not published yet: ${system} has no ${names}.`);
      if (attached.length === 0) {
        lines.push(`The user has to choose: wait until it is published, or go on without it (“强行继续”). To go on, the user makes a knowledge base of other sources, such as the specification of the development or SVN, declares product ${product}${manual.line === null ? '' : ` and version line ${manual.line}`} in it, and adds it to this version before the compile. Only the user can read it, and it is not the released manual.`);
      }
    } else if (manual.state === 'published') {
      lines.push(`The manual of ${which} is published on ${system}, and the knowledge of this version in the Hub does not have it yet. An administrator has to sync the version again.`);
    } else {
      lines.push(`The manual of ${which} was not read, and it is not known whether ${system} has it. An administrator has to check the connection to ${system}.`);
    }
  }
  if (attached.length > 0) {
    lines.push(`The user added sources to this version: ${attached.map((row) => `“${row.title}”`).join(', ')}. They come with its knowledge. Only the user can read them, and they are not the released manual.`);
  }
  return lines;
}

/** The notice lines of one run's locked version; a failure to find out is noted for the administrator and says nothing to the member. */
export async function versionNotices(
  deps: Pick<ServerDeps, 'knowledge'>,
  principal: Principal,
  run: Pick<RunSummary, 'product' | 'root' | 'target_basis'> | undefined,
  adminNote: (reason: string) => void,
): Promise<string[]> {
  if (run?.product === undefined || run.root === undefined) return [];
  let manual: ManualState | null = null;
  let attached: ReadonlyArray<{ title: string }> = [];
  try {
    manual = (await deps.knowledge.manualOf?.(run.product, run.root, principal)) ?? null;
  } catch (error) {
    adminNote(`the manual of the locked version could not be looked up: ${error instanceof Error ? error.message : String(error)}`.slice(0, 1000));
  }
  try {
    attached = (await deps.knowledge.flows?.supplementsOf(principal, run.root, { withText: false }))?.supplements ?? [];
  } catch (error) {
    adminNote(`the sources of the knowledge bases attached to the locked version could not be listed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 1000));
  }
  const lines = versionNoticeLines(manual, run.product, attached);
  if (run.target_basis?.some(({ statement }) => statement.data?.field === 'build' && statement.data.refresh_confirmed === false)) {
    lines.unshift('The Hub could not confirm whether the manual is up to date. This run uses the material already in the Hub.');
  }
  return lines;
}

/** What his own knowledge bases add to the knowledge of the version a root is the knowledge of, read now; none when nothing is attached. */
export async function supplementsOf(
  deps: Pick<ServerDeps, 'knowledge'>,
  principal: Principal,
  root: string,
  adminNote: (reason: string) => void,
): Promise<KnowledgeSupplement[]> {
  const flows = deps.knowledge.flows;
  if (flows === undefined) return [];
  try {
    const found = await flows.supplementsOf(principal, root);
    for (const note of found.notes) adminNote(note.slice(0, 1000));
    return found.supplements;
  } catch (error) {
    adminNote(`the sources attached to the knowledge root could not be read: ${error instanceof Error ? error.message : String(error)}`.slice(0, 1000));
    return [];
  }
}
