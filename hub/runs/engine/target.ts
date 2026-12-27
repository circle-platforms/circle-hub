// The run target (W03 R[0], R[5], W06 F[6], K01 R[6], R[10]): the product line (any of its names, one line), the version
// line and the build, each with its basis as a claim. A build the caller names is a declaration; otherwise the product pack's
// select_build rule chooses (projected), or, when the product has none, the newest released build of the line with a root
// (the documented default), with alternatives the caller may name instead. The run locks the root of the chosen build: the
// current one, or the one the runs it takes accepted results from locked (K01 R[6], decision 253).
import type { ProvenanceType } from '../../../contracts/generated/vocabulary.ts';
import type { ProtocolCode } from '../../../contracts/generated/protocol.ts';
import { Claim, type Warrant } from '../../../contracts/src/claim.ts';
import type { ProtocolError } from '../../../contracts/src/common.ts';
import { SelectBuildInput, SelectBuildOutput, type KnownBuild } from '../../../contracts/src/product.ts';
import type { RunRecord } from '../../../contracts/src/run.ts';
import type { StartRunInput } from '../../../contracts/src/tools.ts';
import type { z } from 'zod';
import type { Principal } from '../../records/api.ts';
import type { EnsureVersionResult, LoadedWorkflow, ProductHandle, RootInfo } from '../../ports.ts';
import {parseReference} from '../../refs/api.ts';
import { treeReference } from '../../refs/api.ts';
import { callPackFunction } from '../../rules/api.ts';
import type { EngineContext } from './deps.ts';
import { Refusal, describe, protocolError } from './errors.ts';

export interface Target {
  product: ProductHandle | null;
  build: KnownBuild | null;
  /** The build name the run records: as the caller gave it, or the one the rule chose. */
  buildName: string | null;
  line: string | null;
  root: RootInfo | null;
  unversionedRoot?: RootInfo<null> | null;
  basis: Claim[];
  /** The unfiltered list already read to select a build, reused only inside this start call. */
  knownBuilds?: KnownBuild[];
}

type Input = z.infer<typeof StartRunInput>;

const DEFAULT_RULE = 'runs.newest_released@1';
const BINDING_RULE = 'runs.product_binding@1';
const LINE_RULE = 'runs.line_of_build@1';
/** The lookup of a build name: the name or an alias, case folded, followed along its aliases to the build it rests on. */
const NAME_RULE = 'runs.build_name@1';
/** The most options a refusal names; a longer list says how many it left out and where they are (A05 R[1]). */
const MAX_OPTIONS = 400;

/** The claim fields an unresolved target adds besides its options (D05 R[8]). */
type Extra = Pick<ProtocolError, 'options_coverage' | 'coverage' | 'warrant' | 'provenance' | 'collected_at' | 'missing'>;

function unresolved(path: string, message: string, options: string[], fix?: string, extra: Extra = {}, adminNote: string | null = null): Refusal {
  const { options_coverage, ...claim } = extra;
  const listed = options.slice(0, MAX_OPTIONS);
  const list = options.length === 0 ? {} : { options: listed, options_coverage: options_coverage ?? { complete: listed.length === options.length, examined: listed.length, total: options.length } };
  return new Refusal([protocolError('REFERENCE_UNRESOLVED', message, { path, ...list, ...(fix ? { fix } : {}), ...claim })], adminNote);
}

/** A build list as unresolved() takes it: the options and, in the extra fields, their coverage and the lookup's claim. */
function withBuilds(builds: readonly KnownBuild[], what: string, claim: Omit<Extra, 'options_coverage'> = {}): [string[], Extra] {
  const { options, options_coverage } = buildOptions(builds, what);
  return [options, { ...claim, options_coverage }];
}

/**
 * What a build refusal says when it has no build to list (issue 131, D05 R[8]): never "pick one listed below" over an empty
 * list. The missing fact is which builds the knowledge base lacks; the next step, when someone can take it, is the
 * administrator's knowledge sync, which reads the build sources the product pack declares (product.json `sync`) and
 * produces the roots. A product pack without that declaration gives the Hub no source of builds: the step is then its
 * owner's, who declares one and publishes the pack, and the code's generic fix (resolve_reference) is never the answer.
 */
function searchedSummary(ensured: EnsureVersionResult | null | undefined): string {
  if (!ensured || ensured.searched.length === 0) return '';
  const places = [...new Set(ensured.searched.map((s) => `${s.system_label ? `${s.system_label} ` : ''}${s.kind}:${s.location}（${s.outcome}）`))];
  const shown = places.slice(0, 8).join('、');
  const suffix = places.length > 8 ? ` 等 ${places.length} 处` : '';
  const q = ensured.query.length > 0 ? `；检索关键词：${ensured.query.join('、')}` : '';
  return `；已检索来源：${shown}${suffix}${q}`;
}

/**
 * What a member is told of the reason a reading gave (D05 R[3]): that the source systems definitely lack a source the version
 * needs, when the reason's code says so, and nothing else. The reason's own words are the administrator's: its code is set when any
 * source of the build was absent, so the words may be of another failure. Null when the code does not say absent.
 */
const ABSENT_SAID = '来源系统里确定没有这个版本要用的一项来源（SOURCE_ABSENT），是哪一项记在管理员的调用日志里';
const absentSaid = (given: { reason?: string; reason_code?: ProtocolCode } | null | undefined): string | null => given?.reason !== undefined && given.reason_code === 'SOURCE_ABSENT' ? ABSENT_SAID : null;

/**
 * What the Hub's own reading for the version asked for ended with when it produced no knowledge (K01): the reason, and when the
 * answer is one kept from a reading, when that reading ran and until when the Hub answers with it instead of reading again.
 * The reason's own words go to the administrator's call log (readingAdminNote), never to the member.
 */
function readingNote(ensured: EnsureVersionResult | null | undefined): string {
  if (!ensured || ensured.root !== null || ensured.pending !== undefined) return '';
  const { read } = ensured;
  if (ensured.reason === undefined) return read === undefined ? '' : `；这是 Hub 在 ${read.since} 至 ${read.ended} 那次读取的结果，${read.again_at} 之前 Hub 不重读来源系统`;
  const why = absentSaid(ensured) ?? '原因记在管理员的调用日志里';
  // A kept answer is of a reading made for an earlier call; nothing was read for this one.
  return read === undefined
    ? `；Hub 为这次调用读取资料，没有产出这个版本的资料：${why}`
    : `；Hub 在 ${read.since} 至 ${read.ended} 读取资料，没有产出这个版本的资料：${why}；${read.again_at} 之前 Hub 不重读来源系统`;
}

/** The reason of the reading, whole, for the administrator's call log; null when the reading gave none. */
function readingAdminNote(ensured: EnsureVersionResult | null | undefined): string | null {
  if (!ensured || ensured.reason === undefined) return null;
  return `按需读取没有产出知识根${ensured.reason_code === undefined ? '' : `（${ensured.reason_code}）`}：${ensured.reason}${ensured.read === undefined ? '' : `；读取自 ${ensured.read.since} 至 ${ensured.read.ended}`}`;
}

/** The administrator's step after a reading that gave a reason: repair it, then sync the line, which is what makes the root. */
function readingRepair(product: ProductHandle, line: string | undefined, ensured: EnsureVersionResult | null | undefined): string | null {
  if (!ensured || ensured.reason === undefined) return null;
  return `这个版本的资料 Hub 没有产出：请管理员按调用日志里这次调用记下的原因修复，再同步这条版本线（${syncCommand(product, line)}），同步出根后用同样的参数重试`;
}

/**
 * The administrator's command that syncs a product line, or one version line of it. A value that is not plain is put in single
 * quotes, where a shell expands nothing: the line may be the caller's own words, and the command is one an administrator pastes.
 */
function syncCommand(product: ProductHandle, line: string | undefined): string {
  const plain = (value: string): string => /^[\w.-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
  return `circle-hub knowledge sync --product ${plain(product.product.names[0] ?? product.product.id)}${line === undefined ? '' : ` --line ${plain(line)}`}`;
}

function noBuildToList(product: ProductHandle, known: readonly KnownBuild[], line: string | undefined, ensured?: EnsureVersionResult | null): { fix?: string; missing: string } {
  const pid = product.product.id;
  const scope = line === undefined ? `产品线 ${pid}` : `产品线 ${pid} 版本线 ${line}`;
  const inScope = line === undefined ? known : known.filter((b) => b.line === line);
  const elsewhere = [...new Set(known.map((b) => b.line))].sort(compareLines);
  const searchedNote = searchedSummary(ensured);
  const lacking = inScope.length > 0
    ? `${scope}已知的 ${inScope.length} 个构建都还没有知识根，所在版本线也没有树苗根${searchedNote}`
    : known.length === 0
      ? `${scope}在知识库里一个构建也没有${ensured ? searchedNote || '（未在已连接系统检索到该版本构建）' : '：这条产品线还没有同步出构建'}`
      : `${scope}在知识库里没有构建（这条产品线已知的 ${known.length} 个构建在版本线 ${elsewhere.slice(0, 20).join('、')}${elsewhere.length > 20 ? ` 等 ${elsewhere.length} 条` : ''}）${searchedNote}`;
  if (product.product.sync === undefined) return {
    missing: `${lacking}；产品包 ${product.id}@${product.version} 没有声明构建同步（product.json 的 sync），Hub 没有读出这条产品线构建的来源`,
    fix: `由产品包负责人在 product.json 里声明 sync（构建来源的起始页和计划函数）并发布新版本（circle-hub pack publish）${ensured ? '' : '，再由管理员同步这条产品线（circle-hub knowledge sync）'}`,
  };
  if (ensured && ensured.searched.length > 0) {
    return {
      missing: `没有${scope}的资料（手册、命令树）：${lacking}`,
      fix: `没有该版本的资料（手册、命令树）${searchedNote}；请检查产品或版本号，或选择等待官方手册发布后重试，也可指定研发 Spec 或 SVN 路径继续`,
    };
  }
  const command = syncCommand(product, line);
  return { missing: lacking, fix: `由管理员同步这条产品线（${command}）：它从产品包声明的构建来源读出构建并产出知识根，同步报告逐个写明没产出根的构建和原因；同步后用报告里的构建名重试` };
}

/** Version lines newest first: dotted parts compared as numbers when both are numbers, a missing part counting as 0. */
function compareLines(a: string, b: string): number {
  const pa = a.split('.');
  const pb = b.split('.');
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '0';
    const y = pb[i] ?? '0';
    if (/^\d+$/.test(x) && /^\d+$/.test(y)) {
      if (Number(x) !== Number(y)) return Number(y) - Number(x);
    } else if (x !== y) return x < y ? 1 : -1;
  }
  return 0;
}

/**
 * Builds as the options of a refusal, with their coverage (A05 R[1]): version lines newest first and, inside a line, the
 * builds with a knowledge root of their own first. A list longer than MAX_OPTIONS names every build with a root of its own
 * first; the note counts every line, so the caller sees what was left out and how to list one line in full.
 */
function buildOptions(builds: readonly KnownBuild[], what: string): Required<Pick<ProtocolError, 'options' | 'options_coverage'>> {
  const lines = new Map<string, { own: KnownBuild[]; other: KnownBuild[] }>();
  for (const build of builds) {
    const row = lines.get(build.line) ?? { own: [], other: [] };
    (build.root !== null ? row.own : row.other).push(build);
    lines.set(build.line, row);
  }
  const ordered = [...lines.entries()].sort(([a], [b]) => compareLines(a, b));
  const byLine = ordered.flatMap(([, row]) => [...row.own, ...row.other]);
  const fits = byLine.length <= MAX_OPTIONS;
  const listed = fits ? byLine : [...ordered.flatMap(([, row]) => row.own), ...ordered.flatMap(([, row]) => row.other)].slice(0, MAX_OPTIONS);
  const counts = ordered.map(([line, row]) => `${line} ${row.own.length + row.other.length} 个${row.other.length > 0 ? `（有自己知识根的 ${row.own.length} 个）` : ''}`).join('、');
  const order = fits ? '按版本线从新到旧，每条线先列有自己知识根的' : '先按版本线从新到旧列出全部有自己知识根的，再列其余的';
  const rest = fits ? '' : '；没列出的：start_run 写上 version（版本线），这里就只列这条线的全部构建';
  return {
    options: listed.map((build) => build.name),
    options_coverage: { complete: fits, examined: listed.length, total: byLine.length, note: `${what}，${order}；各版本线：${counts}${rest}` },
  };
}

function basisClaim(input: {
  field: 'product' | 'version' | 'build' | 'unversioned_root';
  text: string;
  data: Record<string, unknown>;
  provenance: ProvenanceType;
  warrant: Warrant;
  grounds: string[];
  bound: string[];
  at: string;
}): Claim {
  return Claim.parse({
    statement: { text: input.text, data: { field: input.field, ...input.data } },
    qualifier: {
      epistemic: 'verified',
      provenance: input.provenance,
      ...(input.provenance === 'projected' ? { basis_rank: 'rule_over_claims' as const } : {}),
      marks: [],
      collected_at: input.at,
    },
    grounds: input.grounds,
    warrant: input.warrant,
    validity: { status: 'valid', bound: [...new Set(input.bound)].sort(), premises: [] },
  });
}

const provides = (product: ProductHandle, catalogs: readonly string[]): boolean => catalogs.every((id) => product.product.catalogs.some((c) => c.id === id));
const namesOf = (products: readonly ProductHandle[]): string[] => products.flatMap((p) => p.product.names);

/**
 * A build as select_build sees it (SelectBuildInput.candidates): its single sources only. A role that lists external objects
 * (BuildInfo.sources, for example every case document a build covers) can hold thousands of ids per build, which would make
 * the sandbox input of the choice grow with the knowledge base; a choice of build never needs them.
 */
export function selectCandidate(build: KnownBuild): KnownBuild {
  return { ...build, sources: Object.fromEntries(Object.entries(build.sources).filter(([, value]) => typeof value === 'string')) };
}

/** A root as a run's basis records it. */
interface Recorded { root: string; composition: string }

/**
 * The roots these runs locked, when they all locked the same ones: the versioned root with the composition each basis gives for it,
 * and the product-wide root with it (null when none of them had one). Null when they differ in either, or when a basis does not
 * give the composition of what its run locked: the two roots are locked together (K01 R[6]), so nothing is said of one alone.
 */
export function lockedTogether(runs: readonly Pick<RunRecord, 'target_basis' | 'root' | 'unversioned_root'>[]): { root: Recorded; unversioned: Recorded | null } | null {
  const composed = (run: (typeof runs)[number], field: 'build' | 'unversioned_root', root: string): string | null => {
    for (const claim of run.target_basis) {
      const data = claim.statement.data;
      if (data?.field === field && data.root === root && typeof data.composition === 'string') return data.composition;
    }
    return null;
  };
  const one = (field: 'build' | 'unversioned_root', pick: (run: (typeof runs)[number]) => string | undefined): Recorded | null | undefined => {
    const seen = new Set(runs.map((run) => { const root = pick(run); return root === undefined ? '' : root + ' ' + (composed(run, field, root) ?? '?'); }));
    const [only] = seen;
    if (seen.size !== 1 || only === undefined || only.endsWith(' ?')) return undefined;
    if (only === '') return null;
    const [root, composition] = only.split(' ') as [string, string];
    return { root, composition };
  };
  const root = one('build', (run) => run.root), unversioned = one('unversioned_root', (run) => run.unversioned_root);
  return root === undefined || root === null || unversioned === undefined ? null : { root, unversioned };
}

/**
 * `taken` are the runs whose results the new run is bound to by run number through slots declared from_runs
 * (defaultPredecessorInputs). Where those of them that locked a root of this product line are all runs of the build resolved here,
 * made with the same version of the product pack, and all locked the same roots, the new run locks those roots instead of the current ones.
 * `beside` is the run the caller named with knowledge_of: it is counted with them. Where its roots are not the ones this run locks in
 * the end, the basis says so; the start is not refused for it.
 */
export async function resolveTarget(ctx: EngineContext, user: Principal, workflow: LoadedWorkflow, input: Input, at: string, traceId: string, taken: readonly RunRecord[] = [], beside?: RunRecord): Promise<Target> {
  const { packs, knowledge } = ctx.deps;
  const binding = workflow.workflow.product;
  const readable = await packs.readableProducts(user);
  const human: Warrant = { producer: 'human', id: user.id };
  // A workflow that names no product and requires no catalog is bound to no product line (see boundProducts in runs/packs).
  const unbound = binding.id === undefined && binding.catalogs.length === 0 && workflow.workflow.contribution === undefined;
  // It may still run for one build the caller names exactly, product and build together, among the products the caller can
  // read: the run then locks that build's root (W03 R[0]: a declared build), so what it reads feeds that product's layer.
  // A product alone would let the default rule lock an unrelated build, and stays refused.
  const declaredTarget = unbound && input.product !== undefined && input.build !== undefined;
  const eligible = async (): Promise<ProductHandle[]> => {
    if (unbound) return [];
    if (binding.id !== undefined) {
      const fixed = await packs.productById(binding.id);
      return fixed !== null && readable.has(fixed.product.id) ? [fixed] : [];
    }
    return (await packs.products()).filter((p) => provides(p, binding.catalogs) && readable.has(p.product.id));
  };

  // ---- product line
  let product: ProductHandle | null = null;
  /** Set when the build the caller named chose the line among this many lines that qualify. */
  let settledByBuild: number | null = null;
  let declaredProduct = false;
  if (input.product !== undefined) {
    // A name of the line, or the line's id: a run reports its line by the id, and a caller that hands that back names the same line.
    const named = await packs.productByName(input.product) ?? await packs.productById(input.product);
    const ok = (!unbound || declaredTarget) && named !== null && readable.has(named.product.id) && (unbound || (binding.id !== undefined ? named.product.id === binding.id : provides(named, binding.catalogs)));
    if (!ok) {
      if (unbound && !declaredTarget) throw unresolved('/product', '这个任务包不绑定产品线，不写 build 时不能指定产品', [], '去掉 product 参数；要按某个构建读取并锁定它的知识根时，product 和 build 两项都写');
      const options = namesOf(unbound ? (await packs.products()).filter((p) => readable.has(p.product.id)) : await eligible());
      // With no product line to list, the answer says which fact is missing instead of pointing at an empty list (issue 131).
      throw unresolved('/product', `产品“${input.product}”不是这个任务包能用的产品线`, options, options.length > 0 ? '改用下面列出的产品名称之一（同一产品线的任何名称都可以）' : undefined, options.length > 0 ? {} : { missing: `已安装的产品包里没有这个任务包能用、你又能读的产品线（共查 ${(await packs.products()).length} 个产品包）；产品包由管理员安装和分配` });
    }
    product = named;
    declaredProduct = true;
  } else if (binding.id !== undefined || binding.catalogs.length > 0) {
    const candidates = await eligible();
    if (candidates.length === 0) throw unresolved('/product', '没有能提供这个任务包所需目录的产品线', [], '请管理员安装对应的产品包');
    if (candidates.length > 1) {
      // A build the caller names is a build of the lines that have one of that name (the lookup of the build step below: the whole
      // name or an alias, never a part of it). With exactly one such line among those that qualify, the build settles the line:
      // no other line could run it, so asking for the line would ask for nothing. None or several: the caller names the line.
      const owners = input.build === undefined ? [] : (await Promise.all(candidates.map(async (candidate) => ((await knowledge.resolveBuild(candidate.product.id, input.build!)) !== null ? candidate : null)))).filter((candidate): candidate is ProductHandle => candidate !== null);
      if (owners.length !== 1) throw unresolved('/product', `有 ${candidates.length} 条产品线都能用，请用 product 参数指定一条`, namesOf(candidates), '用 product 参数写明产品名称');
      product = owners[0];
      settledByBuild = candidates.length;
    } else product = candidates[0];
  }
  if (product === null) {
    if (input.version !== undefined || input.build !== undefined) {
      throw new Refusal([protocolError('SUBMISSION_SCHEMA_VIOLATION', '这个任务包不绑定产品线，不能指定版本或构建', { path: input.build !== undefined ? '/build' : '/version', fix: unbound && input.build !== undefined ? '去掉 build 参数；要按这个构建读取时同时写 product' : '去掉 version 和 build 参数' })]);
    }
    // A workflow bound to no product line locks no knowledge root: the member has nothing to act on, and the run has no basis to say so in.
    if (beside !== undefined) ctx.log({ traceId, run: null, what: 'start_run', detail: `knowledge_of ${beside.run} has nothing to act on: the workflow is bound to no product line` });
    return { product: null, build: null, buildName: null, line: null, root: null, basis: [] };
  }
  const pid = product.product.id;
  const basis: Claim[] = [
    basisClaim({
      field: 'product',
      text: `产品线 ${pid}（${product.product.names.join('、')}）${settledByBuild === null ? '' : `：能用的 ${settledByBuild} 条产品线里，只有它有运行者指定的构建 ${input.build}`}`,
      data: { value: pid, names: product.product.names, ...(input.product !== undefined ? { requested: input.product } : {}), ...(settledByBuild === null ? {} : { by_build: input.build, lines_examined: settledByBuild }) },
      provenance: declaredProduct ? 'declared' : 'projected',
      warrant: declaredProduct ? human : { producer: 'function', id: BINDING_RULE },
      grounds: [],
      bound: [workflow.pack.digest, product.digest],
      at,
    }),
  ];

  // ---- build and root
  let structuralLines:string[]=[];
  if(workflow.workflow.feeding?.require_version&&input.version===undefined&&input.build===undefined&&knowledge.feeding){
    for(const supplied of Object.values(input.inputs).flat()){
      if('reference'in supplied){const ref=parseReference(supplied.reference);if(ref.scheme==='src')structuralLines.push(...await knowledge.feeding.sourceLines(user,ref.sha256,{product:pid}));}
      else if('external'in supplied&&await ctx.deps.external.accepts(supplied.external,{principal:user,purpose:'按来源结构选择版本'})){
        const read=await ctx.deps.external.read(supplied.external,{principal:user,purpose:'按来源结构选择版本'});if(!read.ok)continue;const chosen=read.artifacts.find(row=>row.name==='content')??read.artifacts.find(row=>row.name==='original');if(chosen)structuralLines.push(...await knowledge.feeding.sourceLines(user,chosen.artifact.body.sha256,{product:pid,sourceRecord:chosen.artifact.digest,metaSource:read.artifacts.find(row=>row.name==='meta')?.artifact.body.sha256,metaRecord:read.artifacts.find(row=>row.name==='meta')?.artifact.digest,readManifest:read.manifest}));
      }
    }
    structuralLines=[...new Set(structuralLines)];if(structuralLines.length!==1)throw unresolved('/version',structuralLines.length?'来源结构存在多个版本层，不能自动选择':'来源结构未声明版本；缺版本事实，请在 start_run 指定版本', [...new Set((await knowledge.builds(pid)).map(build=>build.line))]);
  }
  const named = (name: string): string => name.normalize('NFC').toLowerCase();
  /**
   * The roots the runs among `runs` that locked a root of this product line all locked, when they are all runs of this run's target
   * (the build `buildName` or another name of it, the same version of the product pack); else the roots of `now`, the current ones. `odd` is
   * the first of them that is not of this target, `found` whether the roots they locked are the ones returned.
   */
  const lockedBy = async (runs: readonly RunRecord[], buildName: string, now: { root: RootInfo | null; unversionedRoot: RootInfo<null> | null } = { root: null, unversionedRoot: null }) => {
    const rooted = runs.filter((run) => run.product === pid && run.root !== undefined);
    let base: string | null | undefined;
    let odd: { run: RunRecord; of: 'product_pack' | 'build' } | null = null;
    for (const run of rooted) {
      if (run.product_pack_digest !== product.digest) odd = { run, of: 'product_pack' };
      else if (run.build === undefined) odd = { run, of: 'build' };
      // The same name, or another name of the build whose tree this one uses (both followed to the end of their aliases).
      else if (named(run.build) !== named(buildName)) {
        base ??= (await knowledge.resolveBuild(pid, buildName))?.base ?? null;
        if (base === null || (await knowledge.resolveBuild(pid, run.build))?.base !== base) odd = { run, of: 'build' };
      }
      if (odd !== null) break;
    }
    const theirs = rooted.length > 0 && odd === null ? lockedTogether(rooted) : null;
    let { root, unversionedRoot } = now, found = false;
    if (theirs !== null) {
      const versioned = theirs.root.root === now.root?.root
        ? now.root
        : (await knowledge.rootInfo(theirs.root.root)).find((row): row is RootInfo => row.product === pid && row.build !== null && row.composition === theirs.root.composition);
      const productWide = theirs.unversioned === null ? null
        : theirs.unversioned.root === now.unversionedRoot?.root ? now.unversionedRoot
          : (await knowledge.rootInfo(theirs.unversioned.root)).find((row): row is RootInfo<null> => row.product === pid && row.build === null && row.composition === theirs.unversioned!.composition);
      // Both or neither: a root that cannot be found by the composition its run recorded leaves the default for the two.
      if (versioned !== undefined && productWide !== undefined) { root = versioned; unversionedRoot = productWide; found = true; }
    }
    return { rooted, odd, theirs, root, unversionedRoot, found };
  };
  /** The runs this one is bound to, with the one it is opened beside. */
  const withNamed = beside === undefined || taken.some((run) => run.run === beside.run) ? taken : [...taken, beside];
  // The sources of the current knowledge are checked before a run locks it, and the start waits for that check, up to 45 s. A run whose build the
  // caller names and whose roots these runs settle locks them whatever the check finds, so it does not ask for one: 12 of the 60 starts of one
  // compile took 47 s on average (2026-12-23). A start that names no build does ask: the rule chooses the build from what the check leaves.
  const settled = input.build !== undefined && ((await lockedBy(withNamed, input.build)).found || (withNamed !== taken && (await lockedBy(taken, input.build)).found));
  const requestedLine=input.version??structuralLines[0];
  const ensuredVersion = settled ? null : await knowledge.ensureVersionReady?.(pid, { build: input.build ?? null, line: requestedLine ?? null }, user) ?? null;
  if (ensuredVersion?.pending !== undefined) {
    // The version is still being read from the source systems and this call has waited its bounded time (K01). No run is opened on a
    // version whose knowledge is not settled: the caller is told the missing fact and when to ask again, and the reading goes on.
    const what = input.build !== undefined ? `构建 ${input.build}` : requestedLine !== undefined ? `版本线 ${requestedLine}` : `产品线 ${pid}`;
    // A reading that follows one which made no knowledge says so: the caller is not told a bare "still being read" about a version
    // whose last reading ended, and the reason of that reading is what an administrator repairs meanwhile.
    const before = ensuredVersion.pending.previous;
    const earlier = before === undefined ? '' : `Hub 上一次读取在 ${before.ended} 结束，没有产出这份资料${absentSaid(before) === null ? '' : `（${ABSENT_SAID}）`}；`;
    throw new Refusal([protocolError('SOURCE_RETRYABLE', `缺少${what} 的资料（手册、命令树）：${earlier}Hub 自 ${ensuredVersion.pending.since} 起在${before === undefined ? '' : '重新'}从来源系统读取，还没有读完；下一次重读时间 ${ensuredVersion.pending.retry_at}`, {
      path: input.build !== undefined ? '/build' : input.version !== undefined ? '/version' : '/product',
      fix: before === undefined
        ? '读取在 Hub 上继续进行，不需要重新发起；到这个时刻后用同样的参数再调用 start_run'
        : before.reason === undefined
          ? '重读在 Hub 上继续进行，不需要重新发起；到这个时刻后用同样的参数再调用 start_run'
          : `重读在 Hub 上继续进行，不需要重新发起；到这个时刻后用同样的参数再调用 start_run。上一次没有产出的原因记在管理员的调用日志里，原因不变时这一次的结果相同：请管理员先按它修复，再同步这条版本线（${syncCommand(product, requestedLine)}）`,
    })], before?.reason === undefined ? null : `上一次按需读取（${before.ended} 结束）没有产出知识根${before.reason_code === undefined ? '' : `（${before.reason_code}）`}：${before.reason}`);
  }
  let knownBuilds: Promise<KnownBuild[]> | undefined;
  const allKnown = (): Promise<KnownBuild[]> => knownBuilds ??= knowledge.builds(pid);
  const seeds = new Map<string, Promise<Awaited<ReturnType<NonNullable<typeof knowledge.feeding>['seedFor']>>>>();
  const seed = (line:string) => {
    let value=seeds.get(line);
    if(!value){value=knowledge.feeding?.seedFor(pid,line)??Promise.resolve(null);seeds.set(line,value);}
    return value;
  };
  const seedlings = new Map<string, Promise<RootInfo | null>>();
  const seedling = (line:string) => {
    let value=seedlings.get(line);
    if(!value){value=knowledge.seedlingRoot?.(pid,line)??Promise.resolve(null);seedlings.set(line,value);}
    return value;
  };
  const withRoot = async (): Promise<KnownBuild[]> => {
    const out:KnownBuild[]=[];
    for(const build of await allKnown()){
      if(requestedLine!==undefined){const a=await seed(requestedLine),b=await seed(build.line);if(a&&b?a.root!==b.root:build.line!==requestedLine)continue;}
      if(build.root!==null||await seedling(build.line))out.push(build);
    }
    return out;
  };
  let build: KnownBuild;
  let buildName: string;
  let buildText: string;
  let buildWarrant: Warrant;
  let alternatives: string[] = [];
  if (input.build !== undefined) {
    const found = await knowledge.resolveBuild(pid, input.build);
    if (found === null) {
      // The statement is the result of one lookup over every build of the line: say the rule, the scope and when (B01).
      const all = await allKnown();
      const [options, extra] = withBuilds(await withRoot(), `可以锁定知识根的构建${requestedLine !== undefined ? `（版本线 ${requestedLine}）` : ''}`, {
        warrant: NAME_RULE,
        provenance: 'projected',
        collected_at: at,
        coverage: { complete: true, examined: all.length, total: all.length, note: '名字或别名不分大小写逐字相等才算，不按部分文字或版本号猜' },
      });
      const searched = searchedSummary(ensuredVersion);
      const message = (searched
        ? `没有该版本的资料（手册、命令树）：产品线 ${pid} 里没有名字或别名是“${input.build}”的构建${searched}`
        : `产品线 ${pid} 里没有名字或别名是“${input.build}”的构建`) + readingNote(ensuredVersion);
      if (options.length === 0) {
        const empty = noBuildToList(product, all, requestedLine, ensuredVersion);
        throw unresolved('/build', message, options, empty.fix, { ...extra, missing: empty.missing }, readingAdminNote(ensuredVersion));
      }
      throw unresolved('/build', message, options, searched ? '这个版本没有资料（手册、命令树）；请检查 build 名称或改用下面列出的一个构建，若尚未发布官方手册也可指定研发 Spec 或 SVN 路径继续' : '把 build 改成下面列出的一个名字，照原样抄写', extra, readingAdminNote(ensuredVersion));
    }
    if (input.version !== undefined && found.line !== input.version) {
      const [options, extra] = withBuilds(await withRoot(), `版本线 ${input.version} 里可以锁定知识根的构建`, { warrant: NAME_RULE, provenance: 'projected', collected_at: at });
      const message = `构建“${input.build}”属于版本线 ${found.line}，不在版本线 ${input.version} 里`;
      if (options.length === 0) throw unresolved('/build', message, options, `去掉 version，按构建 ${input.build} 自己的版本线 ${found.line} 运行`, { ...extra, missing: noBuildToList(product, await allKnown(), input.version, ensuredVersion).missing });
      throw unresolved('/build', message, options, '去掉 version，或把 build 改成下面列出的一个名字', extra);
    }
    build = found;
    buildName = input.build;
    buildText = `运行者指定构建 ${input.build}${found.base !== input.build ? `（使用构建 ${found.base} 的知识树）` : ''}`;
    buildWarrant = human;
  } else {
    const candidates = await withRoot();
    const line = input.version !== undefined ? `版本线 ${input.version} ` : '';
    if (candidates.length === 0) {
      const known = await allKnown();
      const [all, extra] = withBuilds(known.filter(b => input.version === undefined || b.line === input.version), `${line}已知的构建（都还没有知识根）`, { provenance: 'projected', collected_at: at });
      const where = input.version !== undefined ? '/version' : '/build';
      const searched = searchedSummary(ensuredVersion);
      const message = (searched
        ? `没有该版本的资料（手册、命令树）：产品线 ${pid} ${line}下没有已产出知识根的构建${searched}`
        : `产品线 ${pid} ${line}下没有已产出知识根的构建`) + readingNote(ensuredVersion);
      if (all.length === 0) {
        const empty = noBuildToList(product, known, input.version, ensuredVersion);
        throw unresolved(where, message, all, readingRepair(product, input.version, ensuredVersion) ?? empty.fix, { ...extra, missing: empty.missing }, readingAdminNote(ensuredVersion));
      }
      throw unresolved(where, message, all, readingRepair(product, input.version, ensuredVersion) ?? (searched ? `没有该版本的资料（手册、命令树）；请换一个版本线，或等待官方手册发布后重试，也可指定研发 Spec 或 SVN 路径继续` : '换一个版本线；要这条版本线的知识，请管理员同步这条产品线（circle-hub knowledge sync）'), extra, readingAdminNote(ensuredVersion));
    }
    const select = product.product.select_build;
    if (select !== undefined) {
      const request = SelectBuildInput.safeParse({ line: input.version ?? null, candidates: candidates.map(selectCandidate), request: input.parameters ?? {} });
      let chosen: z.infer<typeof SelectBuildOutput> | null = null;
      try {
        if (!request.success) throw new TypeError(`the build candidates are not select-build-input@1: ${request.error.message.slice(0, 500)}`);
        const out = await callPackFunction({ packDir: product.directory, module: select.module, export: select.export }, request.data, ctx.deps.sandboxLimits, ctx.deps.sandbox);
        const parsed = SelectBuildOutput.safeParse(out.output);
        if (parsed.success) chosen = parsed.data;
        else ctx.log({ traceId, run: null, what: 'select_build', detail: `output is not select-build-output@1: ${parsed.error.message.slice(0, 500)}` });
      } catch (error) {
        ctx.log({ traceId, run: null, what: 'select_build', detail: describe(error) });
      }
      const picked = chosen === null ? undefined : candidates.find((c) => c.name === chosen.build);
      if (chosen === null || picked === undefined) {
        const [options, extra] = withBuilds(candidates, '可以锁定知识根的构建');
        throw unresolved('/build', '产品包的选构建规则没有给出可用的构建，请在 build 参数里写明构建', options, '把 build 写成下面列出的一个名字', extra);
      }
      build = picked;
      buildName = picked.name;
      // The rule's own basis, then the scope it chose from (A05 R[1]): how many builds could be locked and how many were released.
      buildText = `${chosen.basis}（规则从 ${candidates.length} 个可以锁定知识根的构建里选，其中已发布的 ${candidates.filter((b) => b.released_at !== null).length} 个）`;
      alternatives = (chosen.alternatives ?? []).filter((a) => a !== picked.name && candidates.some((c) => c.name === a));
      buildWarrant = { producer: 'function', id: `${product.id}@${product.version}/${select.module}#${select.export ?? 'default'}` };
    } else {
      const released = candidates.filter((b) => b.released_at !== null).sort((a, b) => (b.released_at as string).localeCompare(a.released_at as string));
      if (released.length === 0) {
        const [options, extra] = withBuilds(candidates, '可以锁定知识根的构建（都还没有发布）');
        throw unresolved('/build', `产品线 ${pid} ${line}下没有已发布、已产出知识根的构建，请在 build 参数里写明构建`, options, '把 build 写成下面列出的一个名字', extra);
      }
      build = released[0];
      buildName = build.name;
      alternatives = released.slice(1, 6).map((b) => b.name);
      const unreleased = candidates.length - released.length;
      buildText = `按默认规则选定${line ? `${line}中` : ''}最新的已发布构建 ${build.name}（发布于 ${build.released_at}）${alternatives.length > 0 ? `；可用 build 参数改选：${alternatives.join('、')}（列出 ${alternatives.length} 个，已发布的共 ${released.length - 1} 个）` : ''}${unreleased > 0 ? `；另有 ${unreleased} 个可以锁定知识根的未发布构建不参加默认选择，要用它们就在 build 里写名字` : ''}`;
      buildWarrant = { producer: 'function', id: DEFAULT_RULE };
    }
  }
  const read = knowledge.rootForRead ? await knowledge.rootForRead(pid, { build: buildName, line: build.line }) : null;
  const current = knowledge.rootForRead
    ? read?.info ?? null
    : await knowledge.seedlingRoot?.(pid, build.line) ?? await knowledge.rootOfBuild(pid, buildName);
  const currentUnversioned = await knowledge.unversionedRoot?.(pid) ?? null;
  // K01 R[6]: start_run locks the current roots by default. The results a run takes from earlier runs were verified on the tree those
  // runs locked, and a workflow that compared the two targets root for root could never be satisfied once the pointer had moved (on
  // 2026-12-15 a manual got a new revision while a compile of a day was under way: every run opened after it locked the new root and
  // refused the recompositions accepted on the old one). So a run bound to the results of earlier runs of the same product line, build
  // and product pack version locks the roots they all locked, the versioned one and the product-wide one together; an old root is
  // kept (K01 R[6]). A run among them of another build or product pack version, or runs that locked different roots, leave the default.
  // A run opened beside another (knowledge_of) reads the knowledge that run locked wherever that can be done: one piece of work reads one
  // tree, whatever revisions its version line gets meanwhile (2026-12-16: the batches of a compile that were opened after a manual got a
  // new revision locked another root than the plans they were to judge). The named run is counted with the runs this one is bound to.
  // Where they do not all agree, the run locks what it would lock without the parameter (the roots of the runs it is bound to, by the
  // rule above, else the current ones) and its basis says which fact stood in the way. It is not refused for that: the checks that had
  // stopped that compile no longer compare roots, and a quotation is read for its words wherever it stands (B03 R[10]), so a refusal
  // here would stop work for no error.
  const currentRoots = { root: current, unversionedRoot: currentUnversioned };
  let locked = await lockedBy(withNamed, buildName, currentRoots), notKept = '';
  if (beside !== undefined && !(locked.found && locked.rooted.some((run) => run.run === beside.run))) {
    const { rooted: counted, odd, theirs } = locked;
    const others = counted.filter((run) => run.run !== beside.run).map((run) => run.run);
    const whose = (run: RunRecord): string => (run.run === beside.run ? '它' : `本运行按运行号绑定的运行 ${run.run} `);
    const pairs = new Set(counted.map((run) => `${run.root} ${run.unversioned_root ?? ''}`));
    const fact = beside.product !== pid ? `它不是产品线 ${pid} 的运行`
      : beside.root === undefined ? '它没有锁定知识根'
      : odd?.of === 'product_pack' ? (odd.run.product_pack_digest === undefined ? `${whose(odd.run)}的运行记录没有写明产品包版本` : `${whose(odd.run)}是用产品包的另一个版本开的`)
      : odd?.of === 'build' ? `${whose(odd.run)}的构建是 ${odd.run.build ?? '（没有写明）'}，本运行的构建是 ${buildName}`
      : pairs.size > 1 ? `它与本运行按运行号绑定的运行（${others.join('、')}）锁定的不是同一对知识根`
      : theirs === null ? 'Hub 从这些运行的记录里读不出所锁知识根的组成'
      : 'Hub 里找不到它锁定的知识根';
    notKept = `；开运行时写明沿用运行 ${beside.run} 锁定的知识根，没有沿用：${fact}`;
    const seen = counted.map((run) => `${run.run} build=${run.build ?? '-'} product_pack=${(run.product_pack_digest ?? '-').slice(0, 12)} root=${(run.root ?? '-').slice(0, 12)} unversioned=${(run.unversioned_root ?? '-').slice(0, 12)}`).join('; ');
    ctx.log({ traceId, run: null, what: 'start_run', detail: `knowledge_of ${beside.run} is not followed (product ${beside.product ?? '-'}, this run ${pid} build=${buildName} product_pack=${product.digest.slice(0, 12)}): ${seen || 'no run of this product line with a root'}` });
    if (withNamed !== taken) locked = await lockedBy(taken, buildName, currentRoots);
  }
  const { rooted } = locked, root = locked.root, unversionedRoot = locked.unversionedRoot;
  /** The run named with knowledge_of, when its roots are the ones this run locks. */
  const followedBeside = beside !== undefined && notKept === '' ? beside : undefined;
  const bound = rooted.map((run) => run.run), others = bound.filter((run) => run !== followedBeside?.run);
  /** Why the run locks roots that are not the current ones: the runs whose results it takes, and the run it was opened beside. */
  const followedWhy = [others.length > 0 ? `本运行按运行号绑定了运行 ${others.join('、')} 的结果，这些运行锁定的是这个根` : '', followedBeside === undefined ? '' : `开运行时写明沿用运行 ${followedBeside.run} 锁定的根`].filter((part) => part !== '').join('；');
  /** The same runs, as the claim about the product-wide root names them. */
  const followedRuns = followedBeside === undefined ? '本运行按运行号绑定其结果的运行' : `本运行沿用其知识根的运行（${bound.join('、')}）`;
  const kept = root !== null && root.root !== current?.root, keptUnversioned = (unversionedRoot?.root ?? null) !== (currentUnversioned?.root ?? null);
  // Which tree the run reads (B01 qualifier): the line's seedling root or the build's own sync root, and the build it was produced from.
  if (root !== null && kept) {
    const now = current === null ? '' : `；${read?.source === 'seedling' ? `版本线 ${build.line} 现在的树苗根` : '这个构建现在的同步根'}是 ${current.root.slice(0, 12)}，没有锁定`;
    buildText += `；锁定的是知识根 ${root.root.slice(0, 12)}：${followedWhy}${now}`;
  } else if (root !== null && read !== null) {
    const from = root.build !== null && root.build.name !== buildName && root.build.name !== build.base ? `，这个根产自构建 ${root.build.name}` : '';
    buildText += read.source === 'seedling'
      ? `；锁定的是版本线 ${build.line} 的树苗根 ${root.root.slice(0, 12)}${from}${read.sync ? `；这个构建另有同步根 ${read.sync.root.slice(0, 12)}，没有锁定` : ''}`
      : `；锁定的是这个构建的同步根 ${root.root.slice(0, 12)}${from}`;
  }
  buildText += notKept;
  if (root === null) {
    const [options, extra] = withBuilds(await withRoot(), '可以锁定知识根的构建', { provenance: 'projected', collected_at: at });
    const searched = searchedSummary(ensuredVersion);
    const message = (searched
      ? `没有该版本的资料（手册、命令树）：构建 ${buildName} 还没有知识根${searched}`
      : `构建 ${buildName} 还没有知识根`) + readingNote(ensuredVersion);
    // The reading gave a reason: repairing it is the administrator's step, and the sync of the line is what makes the root.
    const repair = readingRepair(product, build.line, ensuredVersion);
    if (options.length === 0) {
      const empty = noBuildToList(product, await allKnown(), build.line, ensuredVersion);
      throw unresolved('/build', message, options, repair ?? empty.fix, { ...extra, missing: empty.missing }, readingAdminNote(ensuredVersion));
    }
    throw unresolved('/build', message, options, repair !== null ? `${repair}；也可改用下面列出的一个构建` : searched ? '没有该版本的资料（手册、命令树）；可改选下面列出的一个构建，或等待官方手册发布后重试，也可指定研发 Spec 或 SVN 路径继续' : '换下面列出的一个构建；要这个构建的知识，请管理员同步这条产品线（circle-hub knowledge sync）', extra, readingAdminNote(ensuredVersion));
  }
  // A retained root means the run can start. Only the administrator sees why the check was inconclusive.
  const causes = ensuredVersion?.root ? [
    ...(ensuredVersion.reason === undefined ? [] : [ensuredVersion.reason]),
    ...ensuredVersion.searched.filter(s => s.outcome === 'unavailable').map(s => `${s.location} ${s.detail ?? s.outcome}`),
  ] : [];
  if (causes.length) {
    ctx.log({ traceId, run: null, what: 'start_run', detail: `构建 ${buildName} 未能确认资料是否最新，${causes.join('，')}` });
  }
  const unconfirmed = causes.length > 0 && ensuredVersion?.updated !== true;
  if (unconfirmed) buildText += '，没能确认手册是否最新，本次使用 Hub 已有的资料';
  const ground = treeReference(root.root, '/');
  basis.push(
    basisClaim({
      field: 'version',
      text: `版本线 ${build.line}`,
      data: { value: build.line },
      provenance: input.version !== undefined ? 'declared' : 'projected',
      warrant: input.version !== undefined ? human : { producer: 'function', id: structuralLines.length?'hub.feeding.source_structure@1':LINE_RULE },
      grounds: [ground],
      bound: [root.root, root.composition],
      at,
    }),
    basisClaim({
      field: 'build',
      text: buildText,
      data: {
        value: buildName,
        base: build.base,
        family: build.family,
        line: build.line,
        root: root.root,
        composition: root.composition,
        ...(unconfirmed ? { refresh_confirmed: false } : {}),
        ...(kept ? { root_from_runs: bound } : {}),
        ...(beside !== undefined ? { knowledge_of: { run: beside.run, followed: followedBeside !== undefined } } : {}),
        ...(alternatives.length > 0 ? { alternatives } : {}),
      },
      provenance: input.build !== undefined ? 'declared' : 'projected',
      warrant: buildWarrant,
      grounds: [ground],
      bound: [root.root, root.composition, product.digest],
      at,
    }),
  );
  if (currentUnversioned !== null && (currentUnversioned.product !== pid || currentUnversioned.build !== null)) throw unresolved('/product', '不分版本的根与产品范围不符', [], '请管理员修复产品根指针后重开运行');
  const unversionedNow = currentUnversioned === null ? '' : `；现在的根是 ${currentUnversioned.root.slice(0, 12)}，没有锁定`;
  basis.push(basisClaim({
    field: 'unversioned_root',
    text: keptUnversioned
      ? unversionedRoot === null ? `没有锁定产品线不分版本的根：${followedRuns}没有锁定它${unversionedNow}` : `产品线不分版本的根 ${unversionedRoot.root.slice(0, 12)}：与${followedRuns}锁定的相同${unversionedNow}`
      : unversionedRoot === null ? '这条产品线还没有不分版本的根；下一步：管理员同步这条产品线（circle-hub knowledge sync）' : '产品线不分版本的当前根',
    data: { value: unversionedRoot?.root ?? null, root: unversionedRoot?.root ?? null, composition: unversionedRoot?.composition ?? null, ...(keptUnversioned ? { root_from_runs: bound } : {}) },
    provenance: 'projected', warrant: { producer: 'function', id: 'runs.unversioned_root@1' },
    grounds: unversionedRoot === null ? [] : [treeReference(unversionedRoot.root, '/')],
    bound: unversionedRoot === null ? [product.digest] : [product.digest, unversionedRoot.root, unversionedRoot.composition], at,
  }));
  return { product, build, buildName, line: build.line, root, unversionedRoot, basis, ...(knownBuilds?{knownBuilds:await knownBuilds}:{}) };
}
