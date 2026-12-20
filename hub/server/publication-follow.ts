// What a publication takes along by itself (goal page step 05, situation 5: a new version replaces the old one; decision
// 204). Until now a new version of an installed generic skill stayed unused until an administrator ran `pack install`,
// a new version of a workflow was released on no test environment until an administrator rewrote each executor's
// definition, and a new version of a system pack left every resource made from the old one reading through a version that
// no longer exists until an administrator ran `resource update` for each: commands to remember after every publication.
// The publication does them itself and says in words what it did, or exactly what keeps it from doing it; it writes no
// value that only an administrator has.
import { isEnvironment, labelOf } from '../../contracts/generated/vocabulary.ts';
import type { ResourceAdmin } from '../connectors/api.ts';
import { packWarrant, versionOrder, type ExecutorRegistry } from '../dispatch/api.ts';
import type { Principal } from '../records/api.ts';
import { parsePackRef, type OpenedPack, type PackRegistry } from '../runs/api.ts';
import { shellWord } from './console/commands.ts';
import { updateResourceChecked } from './resource-update.ts';

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const reasonOf = (error: unknown): string => {
  const message = (error instanceof Error ? error.message : String(error)).trim().replace(/[。.]+$/u, '');
  // The fix a typed error carries (`fix`), or the hint of a refusal the command line shows (`hint`).
  const advice = isRecord(error) ? [error.fix, error.hint].find((text): text is string => typeof text === 'string' && text.trim() !== '') : undefined;
  const fix = advice === undefined ? '' : `（处理：${advice.trim().replace(/[。.]+$/u, '')}）`;
  return `${message}${fix}`;
};

export type WarrantFollow =
  | { kind: 'follow'; from: string; to: string }
  | { kind: 'left'; named: string; why: 'check_gone'; check: string }
  | { kind: 'left'; named: string; why: 'documents_missing'; slots: string[]; to: string };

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
  const to = `${named.pack}.${named.check}@${version}`;
  return slots.length > 0 ? { kind: 'left', named: from, why: 'documents_missing', slots, to } : { kind: 'follow', from, to };
}

/** The workflows in use that name this skill among their dependencies, as `id@version`. */
async function dependents(registry: Pick<PackRegistry, 'listPacks' | 'latestVersion'>, skill: string): Promise<string[]> {
  const found: string[] = [];
  for (const pack of await registry.listPacks()) {
    if (pack.kind === 'skill') continue;
    const inUse = await registry.latestVersion(pack.id);
    if (inUse !== null && (inUse.manifest.dependencies ?? []).some((dep) => dep.pack === skill && dep.space === undefined)) found.push(`${inUse.id}@${inUse.version}`);
  }
  return found;
}

/**
 * The installation of a generic skill moves to the version just published. A skill nobody installed is installed when a
 * workflow in use depends on it (its members cannot run that workflow otherwise); else it is only pointed out.
 */
export async function followSkill(registry: Pick<PackRegistry, 'installedSkills' | 'install' | 'listPacks' | 'latestVersion'>, by: Principal, version: { id: string; version: string; digest: string }): Promise<string[]> {
  const ref = `${version.id}@${version.version}`;
  const installed = (await registry.installedSkills()).find((pack) => pack.info.id === version.id);
  if (installed === undefined) {
    const needed = await dependents(registry, version.id);
    if (needed.length === 0) return [`通用 skill ${version.id} 没有安装：用户的客户端装不到它。发布依赖它的工作流时它会随之安装；单独给用户用就执行 circle-hub pack install ${ref}`];
    try {
      await registry.install(by, ref, `发布 ${ref} 时安装：工作流 ${needed.join('、')} 依赖它`);
      return [`通用 skill ${version.id} 没有安装，工作流 ${needed.join('、')} 依赖它，已安装 ${ref}`];
    } catch (error) {
      return [`通用 skill ${version.id} 没有安装，工作流 ${needed.join('、')} 依赖它，这次也没有装上：${reasonOf(error)}。改正后执行 circle-hub pack install ${ref}`];
    }
  }
  if (installed.info.digest === version.digest) return [];
  if (versionOrder(installed.info.version, version.version) > 0) return [`通用 skill ${version.id} 已安装的是更高的版本 ${installed.info.version}，没有换成 ${version.version}`];
  try {
    await registry.install(by, ref, `发布 ${ref} 时随版本更换已安装的版本`);
    return [`通用 skill ${version.id} 已安装的版本由 ${installed.info.version} 换成 ${version.version}`];
  } catch (error) {
    return [`通用 skill ${version.id} 已安装的仍是 ${installed.info.version}，没有换成 ${version.version}：${reasonOf(error)}。改正后执行 circle-hub pack install ${ref}`];
  }
}

/**
 * The generic skills a workflow depends on are installed with its publication: one that is published and was never
 * installed is installed at its version in use, so that members' clients get what the workflow dispatches (its subagents
 * and tools). A dependency that is not published is named: a run of the workflow cannot start without it.
 */
export async function followDependencies(registry: Pick<PackRegistry, 'installedSkills' | 'install' | 'latestVersion' | 'getVersion'>, opened: OpenedPack, by: Principal): Promise<string[]> {
  const who = `${opened.info.id} ${opened.info.version}`, lines: string[] = [];
  const installed = new Set((await registry.installedSkills()).map((pack) => pack.info.id));
  for (const dep of opened.info.manifest.dependencies ?? []) {
    if (dep.space !== undefined || installed.has(dep.pack)) continue;
    const wanted = dep.version === undefined ? await registry.latestVersion(dep.pack) : await registry.getVersion(dep.pack, dep.version);
    if (wanted === null || wanted.kind !== 'skill') {
      lines.push(`${who} 依赖的通用 skill ${dep.pack}${dep.version === undefined ? '' : `@${dep.version}`} 在这个 Hub 上没有发布，用这个工作流的运行开始不了。请先发布它，再把这个版本重新发布一次`);
      continue;
    }
    const ref = `${wanted.id}@${wanted.version}`;
    try {
      await registry.install(by, ref, `发布 ${opened.info.id}@${opened.info.version} 时安装它依赖的通用 skill`);
      installed.add(dep.pack);
      lines.push(`${who} 依赖的通用 skill ${dep.pack} 没有安装，已安装 ${ref}`);
    } catch (error) {
      lines.push(`${who} 依赖的通用 skill ${dep.pack} 没有安装，这次也没有装上：${reasonOf(error)}。改正后执行 circle-hub pack install ${ref}`);
    }
  }
  return lines;
}

/**
 * The enabled executors of a workflow follow the version just published, each one that can; the others are told why not. A
 * verification program follows as well: it is switched off by what it is (no resources of its own; the executors of the
 * environments bound to it are made from it), and left behind it would hand every environment bound to it afterwards a
 * version that is no longer in use. Any other executor that is switched off is left alone.
 */
export async function followWorkflow(executors: Pick<ExecutorRegistry, 'sources' | 'update' | 'get'>, opened: OpenedPack, by: Principal): Promise<string[]> {
  if (opened.declarations.kind !== 'workflow') return [];
  const { id, version } = opened.info, ref = `${id} ${version}`;
  const checks = new Set(opened.declarations.checks.checks.map((check) => check.id));
  const documentSlots = opened.declarations.workflow.inputs.filter((input) => input.executor_document === true).map((input) => input.slot);
  const lines: string[] = [];
  for (const entry of await executors.sources(by)) {
    const source = entry.source as unknown as Record<string, unknown>;
    const program = source.enabled === false && Array.isArray(source.resources) && source.resources.length === 0;
    if (source.enabled !== true && !program) continue;
    const follow = warrantFollow(source.proof, source.input_documents, id, version, checks, documentSlots);
    if (follow === null) continue;
    let target: unknown = source.target;
    try { target = (await executors.get(entry.id))?.definition.target ?? target; } catch { /* a variable without a value: the line goes without the test environment */ }
    const named = typeof target === 'string' && target !== '' && !target.includes('${') ? target : '';
    const head = program ? `验证程序 ${entry.id}${named === '' ? '' : `（${named}）`}` : `${named === '' ? '' : `测试环境 ${named} 的`}执行器 ${entry.id}`;
    const blocked = `${version} 核验的结果在这个执行器上不放行测试执行`;
    if (follow.kind === 'left') {
      lines.push(follow.why === 'check_gone'
        ? `${head}：指定的核验函数是 ${follow.named}，${ref} 里没有检查 ${follow.check}，登记没有改；${blocked}。更新：按 ${version} 的检查名执行 circle-hub executor warrant ${entry.id} ${id}.<检查名>@${version}`
        : `${head}：指定的核验函数是 ${follow.named}，${ref} 要求执行器登记输入槽 ${follow.slots.join('、')} 用的命名文档，这台执行器的登记里没有，登记没有改；${blocked}。更新：先执行 circle-hub executor warrant ${entry.id} ${follow.to}，再执行 circle-hub executor documents ${entry.id} ${follow.slots.map((slot) => `${slot}=<文档名>`).join(' ')}。先改核验函数：它现在指着被换掉的版本，输入槽没法按那个版本检查`);
      continue;
    }
    try {
      await executors.update(by, entry.id, { ...source, proof: { ...(source.proof as Record<string, unknown>), warrant_id: follow.to } }, `发布 ${id}@${version} 时随版本更新指定的核验函数`);
      lines.push(`${head}：指定的核验函数由 ${follow.from} 改为 ${follow.to}`);
    } catch (error) {
      lines.push(`${head}：指定的核验函数仍是 ${follow.from}，没有改成 ${follow.to}：${reasonOf(error)}；${blocked}。改正后执行 circle-hub executor warrant ${entry.id} ${follow.to}`);
    }
  }
  return lines;
}

/** What a publication of a system pack did to the resources made from its older versions. */
export interface SystemFollow {
  /** One line for each resource that moved, or that did not and why; it says nothing of a resource that needed nothing. */
  lines: string[];
  /**
   * The enabled resources it left on a version that does not work, because it could not move them (its check or its update
   * refused) or because they name a higher version that no longer works: reads through each fail until an administrator acts. A
   * resource it could not move whose own version still works goes on reading through it (B04 R[1]): its line says why it stayed and
   * what to run, and it is not counted. A disabled resource is named and not counted: nothing reads through it.
   */
  left: number;
}

/**
 * The resources of a system pack follow the version just published. A resource names the exact version it was made from. A new
 * version replaces the old one as the version in use, and a resource left on the old one goes on reading through the content it
 * was configured with until it is moved or that version is withdrawn (B04 R[1]); this moves it. Each enabled resource that names
 * an older version of the pack is moved by the call `circle-hub resource update <资源> --system-pack <pack>@<version>` makes (updateResourceChecked): the
 * connection check with the addresses and secrets the resource already has, which logs in at most once and never sends a
 * failed login again, and then the update. A resource whose check or update refuses stays as it is and its line says why;
 * a disabled one is not moved (nothing reads through it, and the publication sends no login for it): it is named with the two
 * commands that get it onto the version in use, the update, which a disabled resource has and which leaves it disabled, and
 * the enabling. A resource that names the version just published or a higher one that still works is left without a word;
 * one that names a higher version that no longer works (the version was withdrawn) is said, and never lowered by
 * itself. The number of enabled resources left on a version that does not work is what the command's exit code answers for.
 */
export async function followSystem(resources: Pick<ResourceAdmin, 'listResources' | 'describe' | 'verifyConnection' | 'updateResource'>, by: Principal, version: { id: string; version: string; kind: string }): Promise<SystemFollow> {
  const lines: string[] = [];
  let left = 0;
  if (version.kind !== 'system') return { lines, left };
  const to = `${version.id}@${version.version}`;
  const rows = await resources.listResources(by);
  // A command names a resource by its name when one resource has it, by its number when several do.
  const sharing = new Map<string, number>();
  for (const row of rows) sharing.set(row.name, (sharing.get(row.name) ?? 0) + 1);
  for (const row of rows) {
    const named = parsePackRef(row.system_pack);
    if (named === null || named.id !== version.id || named.version === null) continue;
    const order = versionOrder(named.version, version.version);
    // The version just published, or a higher one that works: nothing to do and nothing to say.
    if (order === 0 || (order > 0 && row.binding_error === undefined)) continue;
    const from = row.system_pack;
    const head = `资源 ${row.name}（环境 ${isEnvironment(row.environment) ? labelOf('environment', row.environment) : row.environment}）`;
    const ref = shellWord(sharing.get(row.name) === 1 ? row.name : row.id);
    const update = `circle-hub resource update ${ref} --system-pack ${to}`;
    // What the resource listing says of a version that is gone: reads through the resource fail with this reason.
    const unavailable = row.binding_error === undefined ? null : `${row.binding_error.message}，在换成 ${to} 以前，经这个资源的读取都会失败`;
    if (!row.enabled) {
      // The update of a disabled resource makes the connection check like any update and leaves the resource disabled; the enabling
      // is the next command. A resource whose version is gone cannot be enabled before that update.
      const stays = `${head}已停用：业务系统接入仍是 ${from}，没有换成 ${to}；停用的资源不随发布换。`;
      const then = `先执行 ${update}，它换了版本仍是停用的；再执行 circle-hub resource enable ${ref} 启用`;
      lines.push(row.binding_error === undefined ? `${stays}要用它时：${then}` : `${stays}${row.binding_error.message}，所以它现在启用不了。要继续用它：${then}`);
      continue;
    }
    if (order > 0) {
      left += 1;
      lines.push(`${head}：业务系统接入是更高的版本 ${from}，没有换成 ${to}；${unavailable}。要换成 ${to}，执行 ${update}`);
      continue;
    }
    try {
      const done = await updateResourceChecked(resources, by, row.id, { system_pack: to });
      const report = done.verified?.report ?? null;
      lines.push(`${head}：业务系统接入由 ${from} 换成 ${done.record.system_pack}${report === null ? '' : `（换之前做了连接验证：${report.auth.sent ? '登录 1 次' : '没有登录'}）`}`);
    } catch (error) {
      // A resource that stays on a version that still works goes on reading through it: the line says what to run, the exit code is not for it.
      if (row.binding_error !== undefined) left += 1;
      lines.push(`${head}：业务系统接入仍是 ${from}，没有换成 ${to}：${reasonOf(error)}${unavailable === null ? '' : `；${unavailable}`}。改正后执行 ${update}`);
    }
  }
  return { lines, left };
}
