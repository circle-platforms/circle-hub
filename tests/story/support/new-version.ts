// A new version that has no manual yet (step 15, S15-4): what the Hub tells a member who asks for such a version, the source of
// knowledge he sets up on knowledge-flow to go on without the manual, and who gets that source. And, at the end of the file, the scene of
// S15-3: two version lines, the old one seeded and holding the automation cases of the previous version, the new one with its command
// tree only, and the question which of those cases use a command that is gone or changed.
//
// This file is the one place that knows how these are reached:
//   - the version: a member's Circle asks the Hub for the manual and command tree of a version with the run that locks it (askVersion of
//     knowledge.ts, the way the other tests of the step ask);
//   - the source: the knowledge-flow workflow (packs/workflow/knowledge-flow) takes a knowledge-flow@1 definition as its subject, an
//     uploaded JSON file; the shape of the definition follows contracts/src/knowledge.ts (KnowledgeFlowDefinition) of the commit that
//     has knowledge-flow, and the member is its maintainer;
//   - the knowledge a member has: the standard MCP resources of the Hub (resources/list and resources/read, the `circle-flow://<id>`
//     resource of each knowledge flow a member may read), read with the official SDK client of the test Hub.
// The knowledge-flow pack does not exist on every commit: what needs it fails by itself, saying so, before a Hub is opened.
// Everything is synthetic: names, texts and addresses are invented; the document server is a loopback stand-in.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { TestUser } from '../../../hub/server/testing-real.ts';
import type { TemporaryPostgres } from '../../../hub/testing/postgres.ts';
import type { Bed } from '../../acceptance/support/hub.ts';
import type { McpClient } from '../../acceptance/support/mcp.ts';
import { productSite } from '../../acceptance/support/env.ts';
import { agileOptions, agileRoots, ROOTS, type AgileTreeNode } from '../../fixtures/agile/index.ts';
import {
  COMMAND_CHANGES,
  askVersion,
  buildSiteWithNewerTree,
  heard,
  lineManualFiles,
  makeVersionAnswerable,
  memberOf,
  openKnowledgeBed,
  readWholeVersion,
  type Cleanup,
  type Heard,
} from './knowledge.ts';

const repositoryFile = (...parts: string[]): URL => new URL(['..', '..', '..', ...parts].join('/'), import.meta.url);

/** The development's spec document of the new version, as the document server holds it: the path below its root and what it says. */
export const SPEC = {
  id: 'spec-of-the-new-version',
  title: '新版本的研发 spec 文档',
  file: 'spec/new-version-spec.md',
  text: '合成规格：健康检查的探测间隔上限改为 120 秒',
} as const;

/** A member as the scene connects him: the account and his Circle. */
export interface Person {
  user: TestUser;
  circle: McpClient;
}

export interface NoManualScene {
  bed: Bed;
  /** The earlier build, and the new one: both have a command tree on the build site and neither has a manual on the document server. */
  older: string;
  newer: string;
  /** The member who goes on without the manual, another member, and the administrator. */
  he: Person;
  other: Person;
  admin: Person;
}

const NO_KNOWLEDGE_FLOW = '这个提交上没有 knowledge-flow（packs/workflow/knowledge-flow），没有地方把 spec 文档设成知识库源';

/** Whether this commit has the knowledge-flow workflow. */
export const hasKnowledgeFlow = (): boolean => existsSync(fileURLToPath(repositoryFile('packs', 'workflow', 'knowledge-flow', 'pack.json')));

/**
 * A Hub with a new version that has a command tree and no manual, the development's spec document on the document server, and three
 * people connected the way Circle connects: the member with the knowledge-flow workflow, another member with it, and the administrator.
 */
export async function openNoManualScene(on: Pick<Cleanup, 'after'>, postgres: TemporaryPostgres): Promise<NoManualScene> {
  if (!hasKnowledgeFlow()) throw new Error(NO_KNOWLEDGE_FLOW);
  const site = await buildSiteWithNewerTree();
  const packs = ['case-location', 'knowledge-flow'];
  const bed = await openKnowledgeBed(on, {
    postgres,
    packs,
    buildSite: site.files,
    webdav: { ['/' + SPEC.file]: '# 新版本规格\n\n' + SPEC.text + '。\n' },
    syncTwoName: { includeUnreleased: true },
    syncOneName: false,
  });
  const connect = async (user: TestUser, session: string): Promise<Person> => ({ user, circle: await bed.connect(user, session) });
  const he = await memberOf(bed, 'synthetic-member-a', packs);
  const other = await memberOf(bed, 'synthetic-member-b', packs);
  return { bed, older: site.older, newer: site.newer, he, other, admin: await connect(bed.hub.admin, 'session-synthetic-admin') };
}

/** The manual and command tree of the new version, asked the way a member's Circle asks: the run that locks that version. */
export const askNewVersion = (who: Person, scene: Pick<NoManualScene, 'newer'>): Promise<Heard> => askVersion(who.circle, { build: scene.newer });

/** The whole knowledge of the new version as one member reads it: the text of every entry, page by page. */
export async function readNewVersion(who: Person, scene: Pick<NoManualScene, 'newer'>): Promise<{ asked: Heard; said: string }> {
  const asked = await askNewVersion(who, scene);
  const root = (asked.out.run as { root?: string } | undefined)?.root;
  if (asked.isError || root === undefined) return { asked, said: '' };
  return { asked, said: (await readWholeVersion(who.circle, root)).said };
}

/** The definition of a source of knowledge for the new version: the spec document of the document server, kept by the member. */
export function specDefinition(scene: NoManualScene, maintainer: TestUser): Record<string, unknown> {
  return {
    schema: 'knowledge-flow@1',
    id: SPEC.id,
    title: SPEC.title,
    maintainer: maintainer.user.id,
    visibility: 'personal',
    product_scope: scene.bed.product.line,
    version_line: scene.bed.site.LINE,
    provenance_grade: 'declared_supplement',
    source: { kind: 'mcp_platform', platform: 'manual-store', locators: ['manual:file:' + SPEC.file] },
    format: 'markdown',
    index_mode: 'direct_on_demand',
  };
}

/** He goes on without the manual: he sets the spec document up as a source of knowledge on knowledge-flow (the workflow, with the definition as its subject). */
export async function setUpSpecSource(scene: NoManualScene, who: Person): Promise<Heard> {
  if (!hasKnowledgeFlow()) throw new Error(NO_KNOWLEDGE_FLOW);
  const reference = await who.circle.upload(Buffer.from(JSON.stringify(specDefinition(scene, who.user))), SPEC.id + '.json');
  const started = await who.circle.call('start_run', { pack: 'knowledge-flow', inputs: { subject: { reference } } });
  const run = started.out.run;
  if (started.isError || run === undefined) return heard(started);
  // The workflow's second step: he hands the run in, as a run is closed. The definition has no requirement to check, so nothing is asked of him.
  const handed = await who.circle.call('submit_result', {
    run: run.run,
    model: 'synthetic-scripted-model',
    items: run.items.map((item) => ({ item: item.id, handling: 'handled', context: createHash('sha256').update(item.id).digest('hex'), slots: {} })),
  });
  return heard(handed);
}

/** One knowledge flow in the list of the resources a member may read. */
export interface ListedFlow {
  uri: string;
  name: string;
  title: string;
}

/** The knowledge flows a member may read: the resources of the Hub he is allowed to list that are knowledge flows. */
export async function flowsOf(scene: NoManualScene, who: Person): Promise<ListedFlow[]> {
  const open = await scene.bed.hub.client(who.user.token, {});
  try {
    const listed = await open.client.listResources();
    return listed.resources
      .filter((resource) => resource.uri.startsWith('circle-flow://'))
      .map((resource) => ({ uri: resource.uri, name: resource.name, title: resource.title ?? '' }));
  } catch (error) {
    const said = error instanceof Error ? error.message : String(error);
    if (/not support|method not found|-32601/i.test(said)) throw new Error('这个提交上的 Hub 没有标准的资源列表（resources/list），成员列不出自己的知识库：' + said);
    throw error;
  } finally {
    await open.close().catch(() => undefined);
  }
}

/** Whether a listed flow is the spec source. */
export const isSpecSource = (flow: ListedFlow): boolean => flow.uri.includes(SPEC.id) || flow.name === SPEC.id;

/** Reads the spec source as one member would: whether the Hub gave it, and what it says. */
export async function readSpecSource(scene: NoManualScene, who: Person): Promise<{ ok: boolean; text: string }> {
  const open = await scene.bed.hub.client(who.user.token, {});
  try {
    const read = await open.client.readResource({ uri: 'circle-flow://' + SPEC.id });
    return { ok: true, text: read.contents.map((part) => ('text' in part && typeof part.text === 'string' ? part.text : '')).join('\n') };
  } catch (error) {
    return { ok: false, text: error instanceof Error ? error.message : String(error) };
  } finally {
    await open.close().catch(() => undefined);
  }
}

/** What a member's model reads of a workflow: its entry text (SKILL.md), through get_nodes. */
export async function readSkillText(circle: McpClient, pack: string): Promise<string> {
  const answer = await circle.call('get_nodes', { pack });
  const text = answer.out.content?.text ?? answer.out.skill_file?.text;
  if (answer.isError || typeof text !== 'string') throw new Error('读不到工作流 ' + pack + ' 的说明（SKILL.md）：' + answer.text);
  return text;
}

// ---------------------------------------------------------------- S15-3: the automation cases of the previous version

// The scene: a Hub that knows two version lines of the product. The old line (10.6.1) is seeded by the administrator, its case document is
// listed in the agile directory under the product's own root, and the member has used that document in a run that locked the old build, so
// that its cases are in the Hub (the layer beside the line's seedling, filled when a run reads a case document). The new line (10.6.2) has
// its command tree only: a build on the build site, no seedling, no case document, no manual. The command trees of the two builds differ in
// two commands: one is gone, the range of the other is another (COMMAND_CHANGES of support/knowledge.ts). The case document holds three
// cases: one uses the command that is gone, one the command whose definition changed, one a command that did not change.
//
// How each part is reached, all through what a member and the administrator have: the build site and the agile directory are the stubs
// of the acceptance bed (tests/acceptance/support/hub.ts), the seeding is the administrator's knowledge seed (makeVersionAnswerable), the
// member's run is start_run of case-location locked to the old build with the case document as its input (what a compile does with the
// mind map it reads), and the question is the maintenance sweep over the two builds, read the way the member's Circle reads it: the
// answer of start_run and, with get_nodes, the result it points at.

/** The new version line and its one build (a build with its own command tree, listed released on the build site). */
export const NEW_BUILD = 'Rel_FAMX_10_6_2_3';

/** The automation cases of the old line: the title, the automation number and the command the step runs of each. */
export const COMPILED = {
  document: '910001',
  removed: { title: '添加中继端点后可以看到', autoid: '7300000002', step: 'relay endpoint add 192.0.2.7 8080', command: COMMAND_CHANGES.removed },
  changed: { title: '探测间隔改成三十秒后生效', autoid: '7300000001', step: 'widget health interval pool1 30', command: COMMAND_CHANGES.changed },
  unchanged: { title: '查看池的健康状态', autoid: '7300000003', step: 'show health pool1', command: COMMAND_CHANGES.unchanged[0] },
} as const;

type KmNode = { data: Record<string, unknown>; children: KmNode[] };

/** A KityMinder mind map of the automation cases (the tagged nodes are the cases, each with one step and one expected result). */
function compiledCasesDocument(): unknown {
  const one = (key: string, kase: { title: string; autoid: string; step: string }): KmNode => ({
    data: { id: key, text: kase.title, priority: 2, resource: ['Function'], autoid: kase.autoid, auto: 'YES' },
    children: [{ data: { id: key + 's', text: kase.step }, children: [{ data: { id: key + 'e', text: '返回码为 0' }, children: [] }] }],
  });
  return {
    root: { data: { id: 'rootnode', text: '维护用例集' }, children: [{ data: { id: 'group', text: '探测与中继', priority: 1 }, children: [one('c1', COMPILED.changed), one('c2', COMPILED.removed), one('c3', COMPILED.unchanged)] }] },
    template: 'default',
    theme: 'fresh-blue',
    version: '1.4.43',
  };
}

/** The agile directory: the product's root holds the folders of the old line down to the case document; its other name has none. */
function directoryWithCompiledCases(line: string): ReturnType<typeof agileOptions> {
  const folder = (label: string, id: string, cases: string[], children: AgileTreeNode[]): AgileTreeNode => ({ label, id, cases, children });
  const document = COMPILED.document;
  const trees: Record<string, AgileTreeNode[]> = {
    [ROOTS.first]: [
      folder('FAMX', ROOTS.first, [document], [
        folder('030：FAMX/FAMY测试项目', '8100', [document], [
          folder('062：' + line, '8110', [document], [folder('004：' + line + '-R1-2026/5', '8111', [document], [folder('健康检查', '8112', [document], [folder('维护用例集', document, [], [])])])]),
        ]),
      ]),
    ],
    [ROOTS.second]: [folder('FAMY', ROOTS.second, [], [])],
  };
  const roots = agileRoots().map((root) => (root.id === ROOTS.first ? { id: root.id, label: 'FAMX' } : root.id === ROOTS.second ? { id: root.id, label: 'FAMY' } : root));
  return { ...agileOptions(), roots, trees, documents: { [document]: compiledCasesDocument() } };
}

const latin1 = (value: string): Uint8Array => new Uint8Array(Buffer.from(value, 'latin1'));

/** The synthetic build site with a second version line: its index links the listing page of 10.6.2, whose one build has the command tree of the new build. */
async function buildSiteWithTwoLines(): Promise<{ files: ReturnType<Awaited<ReturnType<typeof productSite>>['site']>; older: string; oldLine: string }> {
  const site = await productSite();
  const files = site.site();
  const html = 'text/html; charset=ISO-8859-1';
  const page = (title: string, body: string): string => '<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML//EN">\n<HTML><HEAD><TITLE>' + title + '</TITLE></HEAD>\n<BODY BGCOLOR="#ffffffff">\n' + body + '\n</BODY>\n</HTML>\n';
  const links = (build: string): string =>
    '<BLOCKQUOTE> <A href=' + site.SITE_BASE + '/DemoOS-' + build + '.demoimg>http://192.0.2.10' + site.SITE_BASE + '/DemoOS-' + build + '.demoimg ( 901M\t, SHA256: ' + '0f1e2d3c'.repeat(8) + '    )</A><BR>' +
    '<A href=' + site.SITE_BASE + '/command_tree-' + build + '.xml>http://192.0.2.10' + site.SITE_BASE + '/command_tree-' + build + '.xml</A><BR></BLOCKQUOTE>';
  const entry = (build: string, built: string, released: string): string => '<font color=red>' + build + ' (build on  ' + built + ' ): Released on ' + released + ' </font> </br> ' + links(build);
  const tree = site.tree();
  const newer = tree.replace(/<menu name="relay"[\s\S]*?<\/menu>\s*<\/menu>/, '').replace('[1 - 60]', '[1 - 120]');
  if (newer === tree) throw new Error('the command tree of the synthetic site was not changed');
  files[site.SITE_BASE + '/index.html'] = { body: latin1(page('Synthetic Build Machine', '<h1>Mainline</h1>\n<A HREF=rel_famx_10_6_1.html>rel_famx_10_6_1 builds</A><BR><BR>\n<A HREF=rel_famx_10_6_2.html>rel_famx_10_6_2 builds</A><BR><BR>\n')), type: html };
  files[site.SITE_BASE + '/rel_famx_10_6_1.html'] = { body: latin1(page('Synthetic FAMX listing', entry(site.RELEASED, '2026-05-12 10:20:30', '2026-05-14'))), type: html };
  files[site.SITE_BASE + '/rel_famx_10_6_2.html'] = { body: latin1(page('Synthetic FAMX listing', entry(NEW_BUILD, '2026-07-02 10:00:00', '2026-07-05'))), type: html };
  files[site.SITE_BASE + '/command_tree-' + NEW_BUILD + '.xml'] = { body: latin1(newer), type: 'application/xml' };
  delete files[site.SITE_BASE + '/rel_famy_10_6_1.html'];
  return { files, older: site.RELEASED, oldLine: site.LINE };
}

export interface TwoLineScene {
  bed: Bed;
  /** The old build (the line 10.6.1, seeded) and the new one (the line 10.6.2, its command tree only). */
  older: string;
  newer: string;
  he: Person;
}

/** A member's run that locks the old build and reads the case document: the cases of the document go into the Hub. It is asked again while the Hub says it is still taking them in. */
async function useCaseDocument(circle: McpClient, build: string): Promise<Heard> {
  let last: Heard | null = null;
  for (let attempt = 0; attempt < 15; attempt++) {
    last = heard(await circle.call('start_run', { pack: 'case-location', product: 'FAMX', build, inputs: { documents: [{ external: 'agile:mindmap:' + COMPILED.document }] } }));
    const pending = Array.isArray(last.out.feeding_pending) ? (last.out.feeding_pending as unknown[]) : [];
    if (!last.isError && pending.length === 0) return last;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return last!;
}

/** The Hub of the scene, with the cases of the old line in it. Fails by itself, saying what this commit lacks, when a step of the scene cannot be done. */
export async function openTwoLineScene(on: Pick<Cleanup, 'after'>, postgres: TemporaryPostgres): Promise<TwoLineScene> {
  const site = await buildSiteWithTwoLines();
  const packs = ['case-location', 'maintenance-sweep', 'regression-scope', 'source-read'];
  const bed = await openKnowledgeBed(on, { postgres, packs, buildSite: site.files, agile: directoryWithCompiledCases(site.oldLine), webdav: lineManualFiles(), syncOneName: false });
  try {
    await makeVersionAnswerable(bed, site.older, site.oldLine);
  } catch (error) {
    throw new Error('这个提交上，管理员给旧版本线 ' + site.oldLine + ' 育苗没有成功：' + (error instanceof Error ? error.message : String(error)));
  }
  const he = await memberOf(bed, 'synthetic-member-a', packs);
  const used = await useCaseDocument(he.circle, site.older);
  if (used.isError) throw new Error('他的运行读不了旧版本线的用例文档：' + used.said.slice(0, 600));
  return { bed, older: site.older, newer: NEW_BUILD, he };
}

/** One item of the answer of the maintenance sweep: a case that needs maintenance, as the answer names it. */
export interface SweepItem {
  id: string;
  /** Everything the item tells: its label, its summary and every field. */
  text: string;
}

export interface Swept {
  asked: Heard;
  /** What the member's Circle reads: the answer and the result it points at. */
  said: string;
  items: SweepItem[];
  /** How many cases the Hub holds of the old build under each command (the case view of the old build by command), and what is wrong with the scene if it is not as built. */
  casesUnder: Record<string, number>;
  sceneLacks: string[];
  /** How many cases the version difference itself (the impact view of the two builds) attaches to the old build's commands. */
  attachedByTheDifference: number | null;
}

/** The text of a source a run bound, by its slot: what get_nodes gives for the reference the run lists. */
async function sourceOf(circle: McpClient, run: { sources?: Array<{ slot?: string; reference: string }> } | undefined, slot: string): Promise<Record<string, any> | null> {
  const source = run?.sources?.find((candidate) => candidate.slot === slot);
  if (source === undefined) return null;
  const read = await circle.call('get_nodes', { reference: source.reference });
  try {
    return JSON.parse(read.out.content?.text ?? '') as Record<string, any>;
  } catch {
    return null;
  }
}

/**
 * How a member's Circle asks the Hub which automation cases of the old build use the commands that changed up to the new build: the run of
 * the maintenance sweep over the two builds (the view asks for the title and the automation number of each case), and the result it points
 * at, read with get_nodes. Beside it, what is wrong with the scene itself: the case view of the old build, which the same run binds, has to
 * show the three cases under their commands.
 */
export async function askWhichCasesChange(scene: Pick<TwoLineScene, 'older' | 'newer' | 'he'>): Promise<Swept> {
  const impact = 'knowledge:impact:famx:' + scene.older + '..' + scene.newer + '?changed=definition&attached=case&attached_fields=autoid,document,node,title&catalog=commands@1';
  const facets = 'knowledge:facets:famx:' + scene.older + '?kind=case&by=commands';
  const asked = heard(await scene.he.circle.call('start_run', { pack: 'maintenance-sweep', inputs: { impact: { external: impact }, facets: { external: facets } } }));
  const run = asked.out.run as { items?: Array<{ id: string; label?: string; summary?: string; fields?: unknown }>; sources?: Array<{ slot?: string; reference: string }> } | undefined;
  const result = typeof asked.out.result?.reference === 'string' ? await scene.he.circle.call('get_nodes', { reference: asked.out.result.reference }) : null;
  const items = (run?.items ?? []).map((item): SweepItem => ({ id: item.id, text: [item.id, item.label ?? '', item.summary ?? '', JSON.stringify(item.fields ?? {})].join('\n') }));
  const view = await sourceOf(scene.he.circle, run, 'facets');
  const difference = await sourceOf(scene.he.circle, run, 'impact');
  const casesUnder: Record<string, number> = {};
  for (const row of Array.isArray(view?.rows) ? (view.rows as Array<{ count?: number; values?: { commands?: unknown } }>) : []) {
    if (typeof row.values?.commands === 'string') casesUnder[row.values.commands] = (casesUnder[row.values.commands] ?? 0) + (row.count ?? 0);
  }
  const sceneLacks = [COMPILED.removed, COMPILED.changed, COMPILED.unchanged]
    .filter((kase) => casesUnder[kase.command] !== 1)
    .map((kase) => '旧版本 ' + scene.older + ' 的用例视图里，命令 ' + kase.command + ' 下应当挂着 1 个用例（' + kase.title + '），实际 ' + (casesUnder[kase.command] ?? 0) + ' 个');
  const attached = difference?.totals?.attached_from;
  return { asked, said: [asked.said, result?.out.content?.text ?? ''].join('\n'), items, casesUnder, sceneLacks, attachedByTheDifference: typeof attached === 'number' ? attached : null };
}
