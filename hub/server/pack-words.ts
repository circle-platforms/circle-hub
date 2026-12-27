import { PACK_KIND_UI, type PackKind } from '../../contracts/generated/vocabulary.ts';
import type { WorkflowAbsence } from '../ports.ts';

// Why an account cannot use a pack: in Chinese for the person at the command line and for the download of local tools, in English for a
// model that called a tool. `start_run` (hub/runs/engine/start.ts, which cannot import this package) says the same facts with the same
// next steps.
const LIST_PACKS = '当前账户可用的工作流和 skill 用 list_task_packs 查看';

function packObjectWord(kind: PackKind | null | undefined): string {
  if (kind === 'workflow') return '工作流';
  if (kind === 'skill') return 'skill';
  if (kind === 'product') return PACK_KIND_UI.product;
  if (kind === 'system') return PACK_KIND_UI.system;
  return '工作流或 skill';
}

function unassignedPackFact(name: string, kind?: PackKind | null): string {
  const word = packObjectWord(kind);
  return `当前账户未获授权使用${word === 'skill' ? ' skill' : word}“${name}”`;
}

function unassignedPackNext(kind?: PackKind | null): string {
  const word = packObjectWord(kind);
  const assign =
    word === '工作流或 skill'
      ? '请联系管理员为该账户或所在团队分配此工作流或 skill'
      : `请联系管理员为该账户或所在团队分配此${word === 'skill' ? ' skill' : word}`;
  return `${assign}。${LIST_PACKS}`;
}

export function unassignedPackRefusal(name: string, kind?: PackKind | null): string {
  return `无权限：${unassignedPackFact(name, kind)}。${unassignedPackNext(kind)}。`;
}

const LIST_PACKS_ENGLISH = 'list_task_packs shows the workflows and skills that the account can use';

/** The same facts for a model: what is wrong with the pack that was named, and the next step. */
export function packRefusal(absence: Exclude<WorkflowAbsence, 'disabled'>, name: string, kind?: PackKind | null): { message: string; fix: string } {
  const word = kind === 'workflow' || kind === 'skill' ? kind : kind === 'product' || kind === 'system' ? `${kind} pack` : 'workflow or skill';
  switch (absence) {
    case 'unassigned': return { message: `The ${word} “${name}” is not assigned to this account`, fix: `Ask an administrator to assign it to the account or to its team. ${LIST_PACKS_ENGLISH}` };
    case 'withdrawn': return { message: `The Hub has no version of “${name}” that can be used: it was retired`, fix: LIST_PACKS_ENGLISH };
    case 'uninstalled': return { message: `The skill “${name}” is not installed on the Hub`, fix: `Ask an administrator to install it. ${LIST_PACKS_ENGLISH}` };
    case 'unknown': return { message: `The Hub has no workflow or skill named “${name}”`, fix: `Check the name. ${LIST_PACKS_ENGLISH}` };
  }
}
