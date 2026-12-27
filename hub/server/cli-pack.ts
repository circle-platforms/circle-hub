import { teamOf } from './cli-team.ts';
import { isAdmin } from '../records/api.ts';
import { uiLabelOf } from '../../contracts/generated/vocabulary.ts';
import { copyFile, lstat, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { labelOf } from '../../contracts/generated/vocabulary.ts';
import {
  packChanges,
  packVersionKey,
  parsePackRef,
  readPackDirectory,
  unruledShapes,
  validatePack,
  type EmbeddedSkill,
  type PackProblem,
  type PublishCheck,
  type PublishReport,
} from '../runs/api.ts';
import { discoverPackBundle, formatMissingDependencies, PackBundleError, planPackBundle } from './pack-bundle.ts';
import { CliError, UsageError } from './errors.ts';
import { parse, decided } from './cli-arguments.ts';
import type { Session } from './cli-session.ts';
import { staleExecutorLines } from './cli-job.ts';
import { followDependencies, followSkill, followSystem, followWorkflow } from './publication-follow.ts';
export const PACK_USAGE =
  'pack install <通用 skill@版本> | uninstall <通用 skill> | publish <目录> [--stage] [--dry-run] [--answer-request <请求摘要> ...] | grant-publish <用户> | revoke-publish <用户> | transfer <包> <用户> [--reason=<理由>] | assign <用户> <工作流> | assign <工作流> --team=<团队名或ID> | unassign <用户> <工作流> | unassign <工作流> --team=<团队名或ID> | activate <产品知识来源> | deactivate <产品知识来源> | list | shapes <工作流>';
function problemLine(problem: PackProblem): string {
  const where = [problem.file, problem.field ?? (problem.line === undefined ? '' : `第 ${problem.line} 行`)].filter((part) => part !== '').join(' ');
  return `- [${problem.rule}] ${where}：${problem.message}（处理：${problem.fix}）`;
}

const MAX_CHANGE_LINES = 50;

function changeLines(checked: PublishCheck & { ok: true }): string[] {
  const current = checked.current;
  if (current === null) return [`包 ${checked.manifest.id} 还没有已发布的版本，没有可比较的当前版本`];
  const from = `${current.id}@${current.version}`;
  if (current.digest === checked.digest) return [`与当前版本 ${from} 内容相同`];
  const changes = packChanges(current.manifest, checked.manifest);
  const count = (change: string): number => changes.filter((c) => c.change === change).length;
  const lines = [`当前版本 ${from}，本次 ${checked.manifest.id}@${checked.manifest.version}：${labelOf('change_kind', 'added')} ${count('added')} 个文件，${labelOf('change_kind', 'modified')} ${count('modified')} 个，${labelOf('change_kind', 'removed')} ${count('removed')} 个`];
  for (const change of changes.slice(0, MAX_CHANGE_LINES)) lines.push(`  ${labelOf('change_kind', change.change)} ${change.path}`);
  if (changes.length > MAX_CHANGE_LINES) lines.push(`  另有 ${changes.length - MAX_CHANGE_LINES} 个文件有变化`);
  return lines;
}

async function stagePackDirectory(source: string, packRef?: string): Promise<string> {
  let manifest: { id?: unknown; version?: unknown; files?: Array<{ path?: unknown }> };
  try {
    manifest = JSON.parse(await readFile(join(source, 'pack.json'), 'utf8'));
  } catch {
    throw new CliError(
      packRef ? `读不出包 ${packRef} 里的 pack.json` : `读不出 ${source} 里的 pack.json`,
      '目录要含 pack.json，它列出包的文件',
    );
  }
  const label =
    packRef ??
    (typeof manifest.id === 'string' && manifest.id.trim() !== ''
      ? typeof manifest.version === 'string' && manifest.version.trim() !== ''
        ? `${manifest.id}@${manifest.version}`
        : manifest.id
      : null);
  const manifestSubject = label !== null ? `包 ${label} 的 pack.json` : 'pack.json';
  if (!Array.isArray(manifest.files)) throw new CliError(`${manifestSubject} 没有 files 清单`, '先按包的工具生成 pack.json');
  const root = await mkdtemp(join(tmpdir(), 'circle-hub-stage-'));
  const target = join(root, 'pack');
  try {
    await mkdir(target);
    for (const path of ['pack.json', ...manifest.files.map((f) => f.path)]) {
      if (typeof path !== 'string' || path.startsWith('/') || path.split('/').some((part) => part === '' || part === '.' || part === '..')) {
        throw new CliError(`${manifestSubject} 里有不合法的文件路径：${String(path).slice(0, 120)}`);
      }
      const from = join(source, path);
      const info = await lstat(from).catch(() => null);
      // The check of the copy names every listed file that is not there, and not the first alone.
      if (info === null) continue;
      if (!info.isFile()) throw new CliError(`${manifestSubject} 列出的 ${path} 不是目录里的普通文件`, '补上这个文件，或重新生成 pack.json');
      await mkdir(dirname(join(target, path)), { recursive: true });
      await copyFile(from, join(target, path));
    }
    return target;
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}

export function packIdOf(ref: string, what: string): string {
  const parsed = parsePackRef(ref);
  if (parsed === null || parsed.version !== null) throw new UsageError(`${what}按包号写，不带版本：${ref.slice(0, 120)}`);
  return parsed.id;
}

export async function packCommand(session: Session, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args;
  switch (sub) {
    case 'install': {
      const {positionals}=parse(rest,{},1);const by=await session.admin();const hub=await session.hub();
      const decision=await decided(()=>hub.registry.install(by,positionals[0]));
      session.out(`通用 skill 已安装；决定 ${decision.digest}`);return 0;
    }
    case 'uninstall': {
      const {positionals}=parse(rest,{},1);const by=await session.admin();const hub=await session.hub();
      const decision=await decided(()=>hub.registry.uninstall(by,positionals[0]));
      session.out(`通用 skill 已卸载；旧运行仍按冻结摘要复核；决定 ${decision.digest}`);return 0;
    }
    case 'shapes': {
      const {positionals,values}=parse(rest,{as:{type:'string'}},1);
      const viewer=await session.viewer(values.as);
      const pack=packIdOf(positionals[0],'查看判定形状');
      const hub=await session.hub();
      const shapes=await unruledShapes(hub.records.store,viewer,pack);
      if(!shapes.length)session.out('没有未裁定的形状');
      for(const shape of shapes)session.out(`${shape.requirement}\t${shape.interpreter}\t${shape.count}\t${shape.latest_run}`);
      return 0;
    }
    case 'publish': {
      const { positionals, values } = parse(rest, { stage: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, 'answer-request':{type:'string',multiple:true} }, 1);
      const source = isAbsolute(positionals[0]) ? positionals[0] : resolve(session.ctx.io.cwd, positionals[0]);
      const admin = await session.admin();
      const hub = await session.hub();
      const refused = (
        outcome: { problems: PackProblem[]; report: PublishReport | null },
        what: string,
        packRef: string | null = null,
      ): never => {
        if (packRef !== null) session.err(`包 ${packRef} 未通过校验：`);
        for (const problem of outcome.problems) session.err(problemLine(problem));
        for (const problem of outcome.report?.warnings ?? []) session.err(`注意：${problemLine(problem).slice(2)}`);
        const fix = outcome.problems.some((p) => p.rule === 'publish.no_right') ? `管理员先授予发布权：circle-hub pack grant-publish ${admin.name}` : '按上面每条问题的处理改好后重新发布';
        throw new CliError(`${what}：${outcome.problems.length} 个问题`, fix);
      };
      const options = { answerRequests: values['answer-request'] ?? [] };
      let discovered;
      try {
        discovered = await discoverPackBundle(source);
      } catch (error) {
        if (error instanceof PackBundleError) throw new CliError(error.message, '目录内每个包都要有有效的 pack.json');
        throw error;
      }

      const publishTargets: Array<{ dir: string; ref: string | null }> = [];
      const isBundle = discovered?.mode === 'bundle';
      if (discovered === null || (!isBundle && typeof hub.registry.publications !== 'function')) {
        const first = discovered?.packs[0];
        publishTargets.push({ dir: first?.dir ?? source, ref: first ? `${first.id}@${first.version}` : null });
      } else {
        const published = await hub.registry.publications();
        const plan = planPackBundle(discovered, published);
        if (plan.duplicate !== null) throw new CliError(plan.duplicate, '去掉重复版本后重新发布');
        if (plan.cycle !== null) throw new CliError(plan.cycle, '调整包之间的依赖关系以消除循环');
        if (plan.missing.length > 0) {
          throw new CliError(
            formatMissingDependencies(plan.missing),
            '把缺少的依赖包放到同一个目录后重跑，或先分别发布缺少的依赖包',
          );
        }
        if (isBundle && options.answerRequests.length > 0) {
          throw new UsageError('组合包发布不能同时指定 --answer-request，请对单个包单独发布');
        }
        for (const entry of plan.ordered) {
          publishTargets.push({ dir: entry.dir, ref: `${entry.id}@${entry.version}` });
        }
      }

      const precheckTargets = async (reportOutput: boolean): Promise<void> => {
        const stagedEmbedded = new Map<string, EmbeddedSkill>();
        for (const item of publishTargets) {
          const staged = values.stage === true ? await stagePackDirectory(item.dir, item.ref ?? undefined) : null;
          let checked;
          try {
            const targetDir = staged ?? item.dir;
            checked = await decided(() =>
              hub.registry.check(admin, targetDir, {
                ...options,
                ...(stagedEmbedded.size > 0 ? { stagedSkills: stagedEmbedded } : {}),
              }),
            );
            if (checked.ok && checked.manifest.kind === 'skill') {
              const read = await readPackDirectory(targetDir);
              if (read.ok) {
                const validated = await validatePack(read.pack);
                if (validated.ok && validated.pack.declarations.kind === 'skill') {
                  const skillDecl = validated.pack.declarations.skill;
                  stagedEmbedded.set(packVersionKey(checked.manifest.id, checked.manifest.version), {
                    manifest: checked.manifest,
                    withdrawn: false,
                    modules: skillDecl.modules?.map((m) => m.id) ?? [],
                    declared: skillDecl.modules ?? [],
                    parsers: skillDecl.parsers.length,
                  });
                }
              }
            }
          } finally {
            if (staged !== null) await rm(dirname(staged), { recursive: true, force: true });
          }
          if (!checked.ok) {
            const verb = reportOutput ? '未通过发布校验' : '没有发布';
            return refused(
              checked,
              isBundle && item.ref !== null ? `发布内容 ${item.ref} ${verb}` : `发布内容${verb}`,
              !isBundle ? item.ref : null,
            );
          }
          if (!reportOutput) continue;
          const ref = `${checked.manifest.id}@${checked.manifest.version}`;
          const samples = checked.report.samples;
          session.out(
            checked.existing === null
              ? `发布校验通过：${ref}（${uiLabelOf('pack_kind', checked.manifest.kind)}，摘要 ${checked.digest}）：样例 ${samples.passed}/${samples.total} 通过`
              : `${ref} 已经以同样的内容发布过（摘要 ${checked.digest}），发布不会产生新的记录`,
          );
          for (const line of changeLines(checked)) session.out(line);
          for (const warning of checked.report.warnings) session.err(`注意：${problemLine(warning).slice(2)}`);
        }
      };

      if (values['dry-run'] === true) {
        await precheckTargets(true);
        session.out('试运行：没有发布，也没有写入任何内容；去掉 --dry-run 即发布');
        return 0;
      }

      // Multi-pack bundles validate every target completely before writing any pack publication.
      if (isBundle || publishTargets.length > 1) await precheckTargets(false);

      // The enabled resources a publication of a system pack left on a version that does not work, over every pack it published.
      let stranded = 0;
      for (const item of publishTargets) {
        const staged = values.stage === true ? await stagePackDirectory(item.dir, item.ref ?? undefined) : null;
        let outcome;
        try {
          outcome = await decided(() => hub.registry.publish(admin, staged ?? item.dir, options));
        } finally {
          if (staged !== null) await rm(dirname(staged), { recursive: true, force: true });
        }
        if (!outcome.ok) {
          return refused(
            outcome,
            isBundle && item.ref !== null ? `发布内容 ${item.ref} 没有发布` : '发布内容没有发布',
            !isBundle ? item.ref : null,
          );
        }
        const version = outcome.version;
        const ref = `${version.id}@${version.version}`;
        const samples = outcome.report.samples;
        session.out(
          outcome.created
            ? `已发布 ${ref}（${uiLabelOf('pack_kind', version.kind)}，摘要 ${version.digest}）：样例 ${samples.passed}/${samples.total} 通过`
            : `${ref} 已经以同样的内容发布过（摘要 ${version.digest}），包版本没有新的记录`,
        );
        if (values['answer-request']?.length) session.out(`请求作答：发布记录 rec:${version.record} 对应 ${new Set(values['answer-request']).size} 个指定请求（重复作答不增写）`);
        for (const warning of outcome.report.warnings) session.err(`注意：${problemLine(warning).slice(2)}`);
        if (version.kind === 'product' && !(await hub.registry.isActive(version.id))) session.out(`产品知识来源启用后才生效：circle-hub pack activate ${version.id}`);
        if (version.kind === 'workflow') session.out(`工作流对启用的管理员默认可用；普通用户分配后可用：circle-hub pack assign <用户> ${version.id}`);
        if (version.kind === 'skill') {
          // What the publication takes along (decision 204): the installed version of this skill moves to the one just published.
          try {
            for (const line of await followSkill(hub.registry, admin, version)) session.out(line);
          } catch {
            session.err(`注意：没有读到通用 skill 的安装状态，已安装的版本没有随这次发布更换；用 circle-hub pack install ${ref} 安装`);
          }
        }
        if (version.kind === 'workflow') {
          // The publication stands whatever happens here. When this version is the one in use, the executors of the workflow
          // follow it (decision 204); an executor that cannot is told why. Another version only has the stale ones pointed out.
          try {
            const inUse = (await hub.registry.latestVersion(version.id))?.version ?? null;
            const opened = inUse === version.version ? await hub.registry.open(version.digest) : null;
            if (opened !== null) for (const line of [...(await followDependencies(hub.registry, opened, admin)), ...(await followWorkflow(hub.executorRegistry, opened, admin))]) session.out(line);
            else for (const line of await staleExecutorLines(hub.records, admin, version.id, inUse)) session.out(line);
          } catch {
            session.err('注意：没有读到执行器登记或工作流现行的版本，没有检查执行器指定的核验函数是不是现行版本的；用 circle-hub executor list 检查');
          }
        }
        if (version.kind === 'system') {
          session.out(`业务系统接入实例化为资源后才读取：circle-hub resource add ${version.id} --name <名字> --environment <环境> --origin <角色>=<地址>`);
          // The publication stands whatever happens here. When this version is the one in use, the resources made from an older
          // version of the pack follow it (decision 204); one that cannot is told why.
          try {
            const inUse = (await hub.registry.latestVersion(version.id))?.version ?? null;
            if (inUse === version.version) {
              const followed = await followSystem(hub.connectors.admin, admin, version);
              for (const line of followed.lines) session.out(line);
              stranded += followed.left;
            }
          } catch {
            session.err('注意：没有读到资源的登记或业务系统接入现行的版本，没有检查资源用的是不是现行版本；用 circle-hub resource list 检查');
          }
        }
      }
      // The publication stands, and the lines above say what is left to do; the exit code says there is something.
      if (stranded > 0) {
        session.err(`注意：发布已完成，但有 ${stranded} 个启用的资源没有换成新版本，经它们的读取在换成以前都会失败。按上面每个资源写的命令处理`);
        return 1;
      }
      return 0;
    }
    case 'grant-publish':
    case 'revoke-publish': {
      const { positionals } = parse(rest, {}, 1);
      const admin = await session.admin();
      const user = await session.user(positionals[0]);
      const kit = await session.records();
      if (sub === 'grant-publish') await decided(() => kit.authorizations.grantPublishRight(admin, user.id));
      else await decided(() => kit.authorizations.revokePublishRight(admin, user.id));
      session.out(`${user.deleted_at?uiLabelOf('account_display_name','deleted_member'):user.name}（${user.id}）${sub === 'grant-publish' ? '有了发布权' : '的发布权已撤销'}`);
      return 0;
    }
    case 'transfer': {
      const { positionals, values } = parse(rest, { reason: { type: 'string' } }, 2);
      const packId = packIdOf(positionals[0], '转移所有者');
      const admin = await session.admin();
      const target = await session.user(positionals[1]);
      const hub = await session.hub();
      await decided(() => hub.registry.transferOwner(admin, packId, target.id, values.reason ?? null));
      session.out(`已把包 ${packId} 的所有者转移给 ${target.deleted_at ? uiLabelOf('account_display_name', 'deleted_member') : target.name}（${target.id}）`);
      return 0;
    }
    case 'assign':
    case 'unassign': {
      const { positionals, values } = parse(rest, { team: { type: 'string' }, note: { type: 'string' } }, 1, 2);
      if (values.team !== undefined) {
        if (positionals.length !== 1) throw new UsageError('团队分配只给一个包ID，不能同时指定个人');
        const pack = packIdOf(positionals[0], '分配');
        const by = await session.admin(), hub = await session.hub();
        const team = await teamOf(hub.records.teams, by, values.team);
        if (sub === 'assign') await decided(() => hub.registry.assignTeam(by, team, pack, { note: values.note }));
        else await decided(() => hub.registry.unassignTeam(by, team, pack, values.note));
        const teamRow = await hub.records.teams.get(by, team);
        const teamName = teamRow?.name ?? '团队';
        const packTitle = (await hub.registry.latestVersion(pack))?.title ?? pack;
        session.out(sub === 'assign' ? `已把 ${packTitle} 分配给团队 ${teamName}` : `已撤回团队 ${teamName} 的 ${packTitle} 分配`);
        return 0;
      }
      if (positionals.length !== 2) throw new UsageError('个人分配须给出账户和工作流；团队分配使用 --team=<团队名或ID>');
      const packId = packIdOf(positionals[1], '分配');
      const admin = await session.admin();
      const user = await session.user(positionals[0]);
      const hub = await session.hub();
      if (sub === 'assign') await decided(() => hub.registry.assign(admin, user.id, packId, { note: values.note }));
      else await decided(() => hub.registry.unassign(admin, user.id, packId, values.note));
      const name=user.deleted_at?uiLabelOf('account_display_name','deleted_member'):user.name;
      const packTitle = (await hub.registry.latestVersion(packId))?.title ?? packId;
      // The withdrawal is of the personal assignment only: what a team of the account is assigned stays usable.
      session.out(sub === 'assign' ? `已把 ${packTitle} 分配给 ${name}` : `已撤回 ${name} 的 ${packTitle} 个人分配；经团队分配的不受影响`);
      return 0;
    }
    case 'activate':
    case 'deactivate': {
      const { positionals } = parse(rest, {}, 1);
      const packId = packIdOf(positionals[0], sub === 'activate' ? '启用' : '停用');
      const admin = await session.admin();
      const hub = await session.hub();
      if (sub === 'activate') await decided(() => hub.registry.activate(admin, packId));
      else await decided(() => hub.registry.deactivate(admin, packId));
      session.out(sub === 'activate' ? `产品知识来源 ${packId} 已对整个 Hub 启用` : `产品知识来源 ${packId} 已停用`);
      return 0;
    }
    case 'list': {
      const { values } = parse(rest, { as: { type: 'string' } }, 0);
      const viewer = await session.viewer(values.as);
      const hub = await session.hub();
      const listings = await hub.catalog.list(viewer);
      if (listings.length === 0) {
        session.out(isAdmin(viewer) ? '还没有发布任何内容' : '当前账户没有可用的工作流');
        return 0;
      }
      const names = await session.names();
      for (const pack of listings) {
        const state = uiLabelOf('pack_status', pack.withdrawn ? 'retired' : pack.kind === 'product' ? (pack.active ? 'enabled' : 'inactive') : 'published');
        const fields = [`${pack.id}@${pack.version}`, uiLabelOf('pack_kind', pack.kind), pack.title, state];
        if (isAdmin(viewer)) {
          fields.push(`所有者 ${names.get(pack.owner) ?? pack.owner}`, pack.published_at);
          if (pack.kind === 'workflow') fields.push(`分配给 ${(pack.assigned_to ?? []).map((id) => names.get(id) ?? id).join('、') || '无'}`);
        }
        session.out(fields.join('\t'));
      }
      return 0;
    }
    default:
      throw new UsageError(`pack 的子命令：${PACK_USAGE}`);
  }
}
