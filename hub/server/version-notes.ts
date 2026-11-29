// What the answers of start_run and get_nodes say of a version beyond its own tree (15-2, 08-12): that its manual is not there and
// what he may do about it, and the sources he set for it. Facts come from the knowledge package (manualOf, the supplements of
// his own knowledge bases); this module only words them, in the terms of the goal page: 手册, 文档服务器, 强行继续.
import type { ManualState } from '../ports.ts';
import type { Principal } from '../records/api.ts';
import type { ServerDeps } from './api.ts';
import type { KnowledgeSupplement } from '../../contracts/src/tools.ts';

/** What a run that locked a version tells its runner of the manual of that version and of the sources he set for it. */
export function versionNoticeLines(manual: ManualState | null, product: string, attached: readonly { title: string }[]): string[] {
  const lines: string[] = [];
  if (manual !== null) {
    const system = manual.asked.find((row) => row.label !== null)?.label ?? '文档服务器';
    const which = `构建 ${manual.build}${manual.line === null ? '' : `（版本线 ${manual.line}）`}`;
    const names = manual.asked.map((row) => row.external).join('、');
    if (manual.state === 'absent') {
      lines.push(`${which}的手册还没有在${system}上发布：Hub 按产品包的声明去找手册 ${names}，${system}答的是没有。`);
      if (attached.length === 0) {
        lines.push('请选择：等文档发布后再用这个版本，或者强行继续。');
        lines.push(`强行继续，是把研发的 spec 文档、SVN 等设成知识库的来源（定义里写上产品 ${product}${manual.line === null ? '' : `、版本线 ${manual.line}`}），挂到这个版本的知识上再编译；用的是你自己设的来源，只有你用得到，不是正式发布的手册。`);
      }
    } else if (manual.state === 'published') {
      lines.push(`${which}的手册现在在${system}上读得到，可 Hub 里这个版本的知识还没有它；状态未知；原因缺资料；下一步由管理员重新同步这个版本。`);
    } else {
      lines.push(`${which}的手册没有读到，也没能确认${system}上有没有；状态未知；原因缺资料；下一步由管理员核对${system}的连接。`);
    }
  }
  if (attached.length > 0) {
    lines.push(`你为这个版本设了补充来源「${attached.map((row) => row.title).join('」「')}」：读这个版本的知识时带着它，只有你用得到，不是正式发布的手册。`);
  }
  return lines;
}

/** The notice lines of one run's locked version; a failure to find out is noted for the administrator and says nothing to the member. */
export async function versionNotices(
  deps: Pick<ServerDeps, 'knowledge'>,
  principal: Principal,
  run: { product?: string; root?: string } | undefined,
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
  return versionNoticeLines(manual, run.product, attached);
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
