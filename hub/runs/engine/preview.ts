import {runReadableBy} from './grounds.ts';
// resolve_reference (T04, D06): a preview of how an exact value resolves against what is bound to a run: a reference given
// as text, a command through the locked catalogs, a quotation verbatim in the bound sources the reader may read. It returns
// the resolution state, the candidates citable as grounds with their text and the diagnostics; it is never evidence and
// writes nothing. An absent run or root is SOURCE_ABSENT, one the caller may not read SOURCE_NOT_PERMITTED (D05 R[3]).
import type { z } from 'zod';
import type { Resolution, ResolutionKind, SourceRole } from '../../../contracts/generated/vocabulary.ts';
import { Ground } from '../../../contracts/src/reference.ts';
import { ResolveReferenceInput, type ResolveReferenceOutput } from '../../../contracts/src/tools.ts';
import { recordExistence, type Principal } from '../../records/api.ts';
import type { CallContext, Untraced } from '../../ports.ts';
import { findQuote, normalizeReference } from '../../refs/api.ts';
import type { EngineContext } from './deps.ts';
import { missingError, protocolError, unavailableError } from './errors.ts';
import { buildRootScope, buildScope, createResolver, loadedCatalogs, resolveCommand, type RunScope } from './exact.ts';
import { canViewRun } from './readers.ts';
import { issuesOf } from './slots.ts';
import { runById } from './store.ts';
import { HubReadFailure } from './retry-read.ts';

export type ResolveAnswer = Untraced<z.infer<typeof ResolveReferenceOutput>>;

const PREVIEW = '这是预览，不是证据：提交时 Hub 会在边界上重新解析';
const EXCERPT = 400;

const excerpt = (text: string | null): string => (text === null ? '' : [...text].length > EXCERPT ? `${[...text].slice(0, EXCERPT).join('')}…` : text);

export async function previewReference(ctx: EngineContext, user: Principal, raw: unknown, call: CallContext): Promise<ResolveAnswer> {
  const parsed = ResolveReferenceInput.safeParse(raw);
  if (!parsed.success) return { call_result: 'error', errors: issuesOf(parsed.error, ''), references: [], diagnostics: [] };
  const input = parsed.data;

  if (input.run !== undefined) {
    const stored = await runById(ctx.deps.records.store, input.run);
    if (stored === null || !await runReadableBy(ctx,user,stored.body)) {
      ctx.log({ traceId: call.traceId, run: input.run, what: 'resolve_reference', detail: `run ${input.run} is unknown or not visible to ${user.id}` });
      if (stored !== null && await recordExistence(ctx.deps.records.store, user.id, stored) === 'neutral') return { call_result: 'error', errors: [unavailableError('/run')], references: [], diagnostics: [] };
      return { call_result: 'error', errors: [missingError(stored !== null, '/run', `运行 ${input.run}`, stored !== null ? '用你自己的运行，或请这个运行的运行者分享给你' : '检查运行号；运行号来自 start_run 的回答')], references: [], diagnostics: [] };
    }
    const workflow = await ctx.deps.workflows.byDigest(stored.body.pack_digest,stored.body.pack_space);
    if (workflow === null) {
      ctx.log({ traceId: call.traceId, run: input.run, what: 'resolve_reference', detail: `pack version ${stored.body.pack} is no longer loadable` });
      return { call_result: 'error', errors: [protocolError('SOURCE_READ_FAILED', `运行 ${input.run} 锁定的任务包版本 ${stored.body.pack} 读不出来`, { path: '/run', fix: '请管理员从备份恢复这个任务包版本后重读' })], references: [], diagnostics: [] };
    }
    if (ctx.parsers.forRun) {
      try { ctx = { ...ctx, parsers: await ctx.parsers.forRun(stored.body.run) }; }
      catch { return { call_result: 'error', errors: [{ code: 'SOURCE_READ_FAILED', message: `运行 ${stored.body.run} 锁定的解析 skill 包版本在包库中不可读取`, fix: '请管理员从发布库或备份恢复本运行锁定的 skill 包版本后重读，或重开一次运行' }], references: [], diagnostics: [] }; }
    }
    // What the model will be shown: text the model may read (consumer model).
    const artifacts = ctx.deps.records.artifacts;
    const scopedArtifacts = new Proxy(artifacts, { get(target, property) {
      if (property === 'source') return async (principal: Principal, sha: string, options: Parameters<typeof artifacts.source>[2]) =>
        await artifacts.source(principal,sha,options) ?? await artifacts.sourceForRun(principal,sha,stored.body.run,options);
      const value = Reflect.get(target,property,target);
      return typeof value === 'function' ? value.bind(target) : value;
    }});
    const readContext = {...ctx,deps:{...ctx.deps,records:{...ctx.deps.records,artifacts:scopedArtifacts}}};
    let scope = await buildScope(readContext, stored.body, workflow, user, 'model');
    // Why no command is looked up here, although what the run locks may have a command tree.
    let notLookedUp = loadedCatalogs(workflow).size === 0 ? '这次运行里的预览不载入命令树，没有查这个命令' : null;
    if (scope.catalogs.length > 0 && stored.body.product !== undefined && !(await ctx.deps.packs.readableProducts(user)).has(stored.body.product)) {
      scope = {...scope,catalogs:[]};
      notLookedUp = '当前账户不能读这条产品线的命令树，没有查这个命令';
    }
    const versionLabel = stored.body.build ?? stored.body.version ?? null;
    return resolveAgainstScope(readContext, scope, input, false, versionLabel, notLookedUp);
  }

  // ---------------------------------------------------- root mode
  if (input.root === undefined) {
    return { call_result: 'error', errors: [{ code: 'SUBMISSION_SCHEMA_VIOLATION', message: 'provide exactly one of run or root', fix: '给出 run 或 root 参数之一', path: '/root' }], references: [], diagnostics: [] };
  }

  const treeReader = ctx.deps.knowledge.treeReader();
  const hasRoot = treeReader.hasRoot !== undefined
    ? await treeReader.hasRoot(input.root, { user: user.id, role: user.role })
    : (await ctx.deps.knowledge.rootInfo(input.root)).length > 0;
  if (!hasRoot) {
    ctx.log({ traceId: call.traceId, run: null, what: 'resolve_reference', detail: `root ${input.root} is absent or not readable by ${user.id}` });
    const exists = treeReader.rootExists !== undefined ? await treeReader.rootExists(input.root) : null;
    // The same words as get_nodes for the same root (missingObject in hub/server/tools.ts).
    return { call_result: 'error', errors: [exists === null ? unavailableError() : missingError(exists, undefined, `知识树根 ${input.root}`, exists ? '请联系管理员为该账户分配一个绑定这条产品线的工作流或 skill；或改读当前账户运行锁定的根' : '检查知识根；知识根来自运行或 get_nodes')], references: [], diagnostics: [] };
  }

  if (input.text.trim().startsWith('rec:')) {
    return {
      call_result: 'error',
      errors: [{
        code: 'REFERENCE_UNRESOLVED',
        message: 'rec: 引用和回注层条目需要运行锁定的喂入层序列',
        fix: '改用 start_run 启动运行（如 start_run { pack: "<任务包名>" }）并在 resolve_reference 中传入 run 参数',
        path: '/text',
      }],
      references: [],
      diagnostics: [],
    };
  }

  const scope = await buildRootScope(ctx, input.root, user, 'model');
  return resolveAgainstScope(ctx, scope, input, true, scope.rootVersion ?? null);
}

async function resolveAgainstScope(
  ctx: EngineContext,
  scope: RunScope,
  input: { text: string; expect?: ResolutionKind },
  isRootMode: boolean,
  versionLabel: string | null = null,
  notLookedUp: string | null = null,
): Promise<ResolveAnswer> {
  const resolver = createResolver(ctx, scope, 'model');
  const expect = input.expect ?? null;
  const diagnostics: string[] = [PREVIEW];
  const references: { reference: string; text: string; role?: SourceRole }[] = [];
  const answer = (resolution: Resolution, commandCheck?: ResolveAnswer['command_check']): ResolveAnswer => ({
    call_result: 'ok',
    errors: [],
    resolution,
    references,
    diagnostics,
    ...(commandCheck !== undefined ? { command_check: commandCheck } : {}),
  });

  /** What a passage that was not found was looked for in: `found` says so where every source was read, and else what was not read is named, since it may be there (A05 R[0]). */
  const notFound = async (found: readonly string[]): Promise<void> => {
    const all = scope.sources.size, unread = (await scope.unread()).length;
    if (all === 0) diagnostics.push(isRootMode ? '这个根没有来源原文，没有查这段文字' : '这次运行没有绑定来源原文，没有查这段文字');
    else if (unread === all) diagnostics.push(`这里读不到任何一份来源的文字（共 ${all} 份），没有查这段文字`);
    else diagnostics.push(...found, ...(unread > 0 ? [`另有 ${unread} 份来源的文字这里读不到，没有在其中查`] : []));
    if (isRootMode && ((await ctx.deps.knowledge.spaces?.version(scope.root!))?.body.products.length ?? 0) > 0) diagnostics.push('没有查这个根下面的各条版本线');
  };

  let asReference: string | null = null;
  if (expect === 'reference' || expect === null) {
    try {
      asReference = normalizeReference(input.text);
    } catch {
      asReference = null;
    }
  }
  if (asReference !== null) {
    if (isRootMode && asReference.startsWith('rec:')) {
      return {
        call_result: 'error',
        errors: [{
          code: 'REFERENCE_UNRESOLVED',
          message: 'rec: 引用和回注层条目需要运行锁定的喂入层序列',
          fix: '改用 start_run 启动运行（如 start_run { pack: "<任务包名>" }）并在 resolve_reference 中传入 run 参数',
          path: '/text',
        }],
        references: [],
        diagnostics: [],
      };
    }

    const r = await resolver.resolve(asReference);
    if (!r.ok) {
      if (r.retryable) {
        return { call_result: 'error', errors: [{ code: r.code ?? 'SOURCE_UNAVAILABLE', message: r.message, fix: r.fix ?? '管理员恢复来源验证能力后重新解析', path: '/text' }], references: [], diagnostics: [] };
      }
      if (isRootMode && (r.code === 'SOURCE_UNAVAILABLE' || r.code === 'SOURCE_ABSENT' || r.code === 'SOURCE_NOT_PERMITTED')) {
        return { call_result: 'error', errors: [r.code === 'SOURCE_UNAVAILABLE' ? unavailableError() : protocolError(r.code, r.message, r.fix ? { fix: r.fix } : {})], references: [], diagnostics: [] };
      }
      diagnostics.push(r.message);
      return answer('unresolved');
    }
    if (Ground.safeParse(r.value.reference).success) references.push({ reference: r.value.reference, text: excerpt(r.value.text), ...(r.value.role !== null ? { role: r.value.role } : {}) });
    else diagnostics.push('这个引用解析得出，但不能单独作根据（知识条目请按知识树地址引用）');
    if (r.value.text === null) diagnostics.push('原文对你不可读（只许函数读取或含凭据）');
    return answer('resolved');
  }

  if (expect === 'command' || expect === null) {
    // Without an expectation only the catalog is asked here; a verbatim occurrence is found by the quotation search below.
    const found = await resolveCommand(scope, input.text, [], { search: expect === 'command' });
    if (found.resolution !== 'unresolved' || expect === 'command') {
      try { await resolver.prefetch(found.references); }
      catch (error) {
        if (!(error instanceof HubReadFailure)) throw error;
        return {call_result:'error',errors:[{code:'SOURCE_RETRYABLE',message:error.message,fix:error.fix,path:'/text'}],references:[],diagnostics:[]};
      }
      for (const reference of found.references) {
        if (!Ground.safeParse(reference).success) continue;
        const read = await resolver.resolve(reference);
        references.push({ reference, text: read.ok ? excerpt(read.value.text) : '', role: read.ok && read.value.role !== null ? read.value.role : 'expected' });
      }
      if (found.resolution === 'ambiguous') diagnostics.push(`可能指 ${found.options.length} 个命令：${found.options.slice(0, 10).join('；')}`);
      if (found.resolution !== 'unresolved' && expect === null) diagnostics.push('按命令解析');
      const treePresent = scope.catalogs.length > 0;
      const treeComplete = scope.catalogs.some((c) => c.complete);
      if (found.resolution === 'unresolved') {
        // Without a tree the command was not looked up, and a tree that is not complete does not say that there is no such command.
        diagnostics.push(notLookedUp ?? (!treePresent ? (isRootMode ? '这个根里没有命令树，没有查这个命令' : '这次运行锁定的内容里没有命令树，没有查这个命令')
          : treeComplete ? '锁定的目录里没有这个命令' : '锁定的目录里没有这个命令，而这个目录不完整'));
        await notFound(['已绑定的原文里也找不到这段文字']);
      }
      let commandCheck: ResolveAnswer['command_check'] | undefined;
      if (expect === 'command' && notLookedUp === null) {
        if (found.resolution === 'resolved') {
          commandCheck = { command: input.text.trim(), version: versionLabel, tree_present: treePresent, tree_complete: treeComplete, evidence_status: 'found' };
        } else if (found.resolution === 'unresolved') {
          if (!treePresent) {
            commandCheck = { command: input.text.trim(), version: versionLabel, tree_present: false, tree_complete: false, evidence_status: 'tree_absent' };
          } else if (treeComplete) {
            commandCheck = { command: input.text.trim(), version: versionLabel, tree_present: true, tree_complete: true, evidence_status: 'not_in_manual' };
          }
        }
      }
      return answer(found.resolution, commandCheck);
    }
  }

  const search = findQuote(await scope.candidates(), input.text, { limit: 10 });
  for (const m of search.matches) references.push({ reference: m.ranged, text: excerpt(m.text), ...(m.role !== null ? { role: m.role } : {}) });
  if (search.resolution === 'unresolved') await notFound(search.diagnostics);
  else diagnostics.push(...search.diagnostics);
  if (search.total > search.matches.length) diagnostics.push(`共 ${search.total} 处，只列出前 ${search.matches.length} 处`);
  return answer(search.resolution);
}
