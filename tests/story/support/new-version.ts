// A new version that has no manual yet (step 15, S15-4): what the Hub tells a member who asks for such a version, the source of
// knowledge he sets up on knowledge-flow to go on without the manual, and who gets that source.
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
import { askVersion, buildSiteWithNewerTree, heard, memberOf, openKnowledgeBed, readWholeVersion, type Cleanup, type Heard } from './knowledge.ts';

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
