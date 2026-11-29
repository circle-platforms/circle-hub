// What a publication takes along by itself (goal page step 05, situation 5: a new version replaces the old one; decision
// 204). Until now a new version of an installed generic skill stayed unused until an administrator ran `pack install`,
// and a new version of a workflow was released on no test environment until an administrator rewrote each executor's
// definition: two commands to remember after every publication. The publication does both itself and says in words what
// it did, or exactly what keeps it from doing it; it writes no value that only an administrator has.
import { packWarrant, versionOrder, type ExecutorRegistry } from '../dispatch/api.ts';
import type { Principal } from '../records/api.ts';
import type { OpenedPack, PackRegistry } from '../runs/api.ts';

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const reasonOf = (error: unknown): string => {
  const message = (error instanceof Error ? error.message : String(error)).trim().replace(/[。.]+$/u, '');
  const fix = isRecord(error) && typeof error.fix === 'string' && error.fix.trim() !== '' ? `（处理：${error.fix.trim().replace(/[。.]+$/u, '')}）` : '';
  return `${message}${fix}`;
};

export type WarrantFollow =
  | { kind: 'follow'; from: string; to: string }
  | { kind: 'left'; named: string; why: 'check_gone'; check: string }
  | { kind: 'left'; named: string; why: 'documents_missing'; slots: string[] };

/**
 * What the publication of `version` of the workflow `pack` means for one executor: its verification function follows when
 * the new version still has that check and the executor has registered a document for every slot the new version binds
 * to the executor. Null when the executor names no older version of a function of this pack (nothing to do).
 */
export function warrantFollow(proof: unknown, inputDocuments: unknown, pack: string, version: string, checks: ReadonlySet<string>, documentSlots: readonly string[]): WarrantFollow | null {
  const named = isRecord(proof) && proof.package === pack ? packWarrant(proof.warrant_id) : null;
  if (named === null || named.pack !== pack || versionOrder(named.version, version) >= 0) return null;
  const from = `${named.pack}.${named.check}@${named.version}`;
  if (!checks.has(named.check)) return { kind: 'left', named: from, why: 'check_gone', check: named.check };
  const registered = isRecord(inputDocuments) ? inputDocuments : {};
  const slots = documentSlots.filter((slot) => typeof registered[slot] !== 'string' || registered[slot] === '');
  return slots.length > 0 ? { kind: 'left', named: from, why: 'documents_missing', slots } : { kind: 'follow', from, to: `${named.pack}.${named.check}@${version}` };
}

/** The installation of a generic skill moves to the version just published; a skill nobody installed is only pointed out. */
export async function followSkill(registry: Pick<PackRegistry, 'installedSkills' | 'install'>, by: Principal, version: { id: string; version: string; digest: string }): Promise<string[]> {
  const ref = `${version.id}@${version.version}`;
  const installed = (await registry.installedSkills()).find((pack) => pack.info.id === version.id);
  if (installed === undefined) return [`通用技能 ${version.id} 没有安装：成员的客户端装不到它；只被工作流内嵌的技能不用安装，要让成员装到就执行 circle-hub pack install ${ref}`];
  if (installed.info.digest === version.digest) return [];
  if (versionOrder(installed.info.version, version.version) > 0) return [`通用技能 ${version.id} 已安装的是更高的版本 ${installed.info.version}，没有换成 ${version.version}`];
  try {
    await registry.install(by, ref, `发布 ${ref} 时随版本更换已安装的版本`);
    return [`通用技能 ${version.id} 已安装的版本由 ${installed.info.version} 换成 ${version.version}`];
  } catch (error) {
    return [`通用技能 ${version.id} 已安装的仍是 ${installed.info.version}，没有换成 ${version.version}：${reasonOf(error)}。改正后执行 circle-hub pack install ${ref}`];
  }
}

/** The enabled executors of a workflow follow the version just published, each one that can; the others are told why not. */
export async function followWorkflow(executors: Pick<ExecutorRegistry, 'sources' | 'update' | 'get'>, opened: OpenedPack, by: Principal): Promise<string[]> {
  if (opened.declarations.kind !== 'workflow') return [];
  const { id, version } = opened.info, ref = `${id} ${version}`;
  const checks = new Set(opened.declarations.checks.checks.map((check) => check.id));
  const documentSlots = opened.declarations.workflow.inputs.filter((input) => input.executor_document === true).map((input) => input.slot);
  const lines: string[] = [];
  for (const entry of await executors.sources(by)) {
    const source = entry.source as unknown as Record<string, unknown>;
    if (source.enabled !== true) continue;
    const follow = warrantFollow(source.proof, source.input_documents, id, version, checks, documentSlots);
    if (follow === null) continue;
    let target: unknown = source.target;
    try { target = (await executors.get(entry.id))?.definition.target ?? target; } catch { /* a variable without a value: the line goes without the test environment */ }
    const head = `${typeof target === 'string' && target !== '' && !target.includes('${') ? `测试环境 ${target} 的` : ''}执行器 ${entry.id}`;
    const blocked = `${version} 核验的结果在这个执行器上不放行上机验证`;
    if (follow.kind === 'left') {
      lines.push(follow.why === 'check_gone'
        ? `${head}：指定的核验函数是 ${follow.named}，${ref} 里没有检查 ${follow.check}，登记没有改；${blocked}。更新：按 ${version} 的检查名改定义里的 /proof/warrant_id，再执行 circle-hub executor update ${entry.id} <定义文件>`
        : `${head}：指定的核验函数是 ${follow.named}，${ref} 要求执行器登记输入槽 ${follow.slots.join('、')} 用的命名文档，这台执行器的登记里没有，登记没有改；${blocked}。更新：在定义的 /input_documents 里写上这些输入槽的文档名，再执行 circle-hub executor update ${entry.id} <定义文件>，之后重新发布这个版本，核验函数随之更新`);
      continue;
    }
    try {
      await executors.update(by, entry.id, { ...source, proof: { ...(source.proof as Record<string, unknown>), warrant_id: follow.to } }, `发布 ${id}@${version} 时随版本更新指定的核验函数`);
      lines.push(`${head}：指定的核验函数由 ${follow.from} 改为 ${follow.to}`);
    } catch (error) {
      lines.push(`${head}：指定的核验函数仍是 ${follow.from}，没有改成 ${follow.to}：${reasonOf(error)}；${blocked}。改正后执行 circle-hub executor update ${entry.id} <定义文件>`);
    }
  }
  return lines;
}
