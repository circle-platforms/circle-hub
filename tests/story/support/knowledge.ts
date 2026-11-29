// What the story tests of the knowledge steps share: step 08 (asking about a product and its versions, finding mind maps, who may
// see what a member asked and was told), step 09 (a version without a manual) and step 15 (a new version).
//
// Everything here calls the Hub through the doors a member's Circle and an administrator have: the MCP tools, the console pages
// and the commands of `circle-hub`. The ways to ask are written down once, in this file, and the tests only state the situation and
// what the answer must tell: when the doors change (a tool for finding mind maps, the Hub reading manuals straight from the
// connected platforms), only this file changes. The Hubs are the acceptance bed (the real packages on a temporary PostgreSQL with
// loopback stubs of the business systems, tests/acceptance/support/hub.ts) and the story hub (tests/story/support/story-hub.ts).
// Every name, address and text is invented; nothing outside the machine is reached.
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startBuildSiteStub, startWebDavStub, type StubServer } from '../../../hub/connectors/testing/api.ts';
import { DEFAULT_LIMITS, type DatabaseConfig } from '../../../hub/config/index.ts';
import { createContext, ensureDatabaseRunning, ensureLayout, layoutAt, newSettingsFile, postgresFor, writeSettingsFile, type Layout, type PlatformContext } from '../../../hub/platform/api.ts';
import { LIBPQ_MISSING, captureIo, exit as failedCommand, freePort, libpqAvailable, recordingRunner, socketPort } from '../../../hub/platform/test-support.ts';
import { FileKeyProvider, migrateRecords, openRecords, type RecordsKit } from '../../../hub/records/api.ts';
import { osIsolationAvailable } from '../../../hub/rules/api.ts';
import type { CliContext, ListenInfo, ServerDeps } from '../../../hub/server/api.ts';
import { createAssembly } from '../../../hub/server/assemble/hub.ts';
import { OPERATOR_TOKEN_VARIABLE, memoryOperatorTokens } from '../../../hub/server/assemble/operator-token.ts';
import { adminCommands } from '../../../hub/server/cli-admin.ts';
import type { CliOptions } from '../../../hub/server/cli.ts';
import { BUILTIN_COMMANDS } from '../../../hub/server/command-registry.ts';
import { UsageError } from '../../../hub/server/errors.ts';
import { loadServerConfig, serve } from '../../../hub/server/main.ts';
import { resetCommand } from '../../../hub/server/reset/cli.ts';
import type { TestMcpClient, ToolCallResult } from '../../../hub/server/testing.ts';
import { knowledgeSeed, parseKnowledgeSeedArgs } from '../../../hub/knowledge/api.ts';
import { removeTree } from '../../../hub/server/assemble/files.ts';
import { REPOSITORY_PACKS, type TestHub, type TestUser } from '../../../hub/server/testing-real.ts';
import type { TemporaryPostgres } from '../../../hub/testing/postgres.ts';
import { bedPacks, openBed, type Bed, type BedOptions } from '../../acceptance/support/hub.ts';
import { productSite } from '../../acceptance/support/env.ts';
import { connect, type Answer, type McpClient } from '../../acceptance/support/mcp.ts';
import type { ConsoleClient } from '../../acceptance/support/console.ts';
import { DOCUMENTS, ROOTS, agileOptions, type AgileTreeNode } from '../../fixtures/agile/index.ts';
import { fixtureText } from '../../fixtures/mindmaps/index.ts';
import type { Inventory } from './s05-14/beds.ts';
import { openStoryHub, pageText, type CommandRun, type StoryHub } from './story-hub.ts';

// ---------------------------------------------------------------- what a member's Circle is told

/** The structured answer of a tool, as far as these tests look into it. */
export type Structured = { [key: string]: any };

/** What one answer tells Circle. */
export interface Heard {
  isError: boolean;
  /** What Circle shows the member: the first block of the answer. */
  text: string;
  /** Everything the answer tells: the text and every string of the structured answer (messages, next steps, lists, notes). */
  said: string;
  /** The code of every error of the answer. */
  codes: string[];
  /** The structured answer, for what a member's Circle can also see (no run was started, no node came back). */
  out: Structured;
}

/** Identities and digests are not words: they never count as something the answer says. */
const IDENTITY = /^(?:[0-9a-f]{16,}|(?:run|rec|src|tree|usr)[_:][0-9a-z/@._-]+)$/;

/** Fields of a run that are not what the answer tells: the procedure of the workflow (it names every system and says what each is for), digests, locks. */
const NOT_SAID = new Set(['trace', 'instructions', 'instructions_digest', 'slots', 'skills', 'pack_digest', 'knowledge_spaces', 'locks']);

function stringsOf(value: unknown, into: string[] = []): string[] {
  if (typeof value === 'string') {
    if (!IDENTITY.test(value)) into.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) stringsOf(item, into);
  } else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) if (!NOT_SAID.has(key)) stringsOf(item, into);
  }
  return into;
}

export function heard(answer: Answer<any>): Heard {
  const out = answer.out as Structured;
  const errors = (out.errors ?? []) as Array<{ code: string }>;
  return { isError: answer.isError, text: answer.text, said: [answer.text, ...stringsOf(out)].join('\n'), codes: errors.map((error) => error.code), out };
}

/** How often a text says a phrase. */
export const countOf = (text: string, phrase: string): number => text.split(phrase).length - 1;

// ---------------------------------------------------------------- cleaning up after a test file

export interface Cleanup {
  after(fn: () => Promise<void>): void;
  closeAll(): Promise<void>;
}

/** Closes what a test file opened, last opened first, whatever failed on the way. */
export function cleanup(): Cleanup {
  const closers: Array<() => Promise<void>> = [];
  return {
    after: (fn) => void closers.push(fn),
    async closeAll() {
      for (const close of closers.splice(0).reverse()) await close().catch(() => undefined);
    },
  };
}

// ---------------------------------------------------------------- the Hub with the product knowledge (acceptance bed)

/** The mind maps a member may confuse: one title, three places (the directory of the agile platform, tests/fixtures/agile). */
export const SAME_TITLE = '探活检查用例';
export const SIMILAR_MAPS = [
  { id: '900201', folders: ['062：10.6.1', '健康检查'] },
  { id: '900202', folders: ['062：10.6.1', '负载均衡'] },
  { id: '900203', folders: ['063：10.6.2', '健康检查'] },
] as const;

const folder = (label: string, id: string, children: AgileTreeNode[] = [], cases: string[] = []): AgileTreeNode => ({ label, id, cases, children });

/** The agile platform of the bed with three more mind maps of the same title in three folders below the second root. */
export function directoryWithSimilarMaps(): ReturnType<typeof agileOptions> {
  const base = agileOptions();
  const trees = structuredClone(base.trees);
  const project = trees[ROOTS.second]?.[0];
  if (project === undefined) throw new Error('the agile fixture has no project folder below the second root');
  project.children.push(
    folder('062：10.6.1', '8130', [
      folder('健康检查', '8131', [folder(SAME_TITLE, '900201')], ['900201']),
      folder('负载均衡', '8132', [folder(SAME_TITLE, '900202')], ['900202']),
    ]),
    folder('063：10.6.2', '8140', [folder('健康检查', '8141', [folder(SAME_TITLE, '900203')], ['900203'])]),
  );
  const documents = { ...base.documents };
  for (const map of SIMILAR_MAPS) documents[map.id] = base.documents[DOCUMENTS.tiny];
  return { ...base, trees, documents };
}

export interface KnowledgeBedOptions extends Partial<Omit<BedOptions, 'postgres' | 'repositoryPacks'>> {
  postgres: TemporaryPostgres;
  /** Repository packs beside the ones the bed itself uses, source-read and the workflows of the review. */
  packs?: string[];
}

/** The bed with the two products synced, closed with the test file. */
export async function openKnowledgeBed(on: Pick<Cleanup, 'after'>, options: KnowledgeBedOptions): Promise<Bed> {
  const { packs, ...rest } = options;
  const repositoryPacks = [...new Set([...(await bedPacks()), 'source-read', ...(packs ?? [])])];
  const bed = await openBed({ ...rest, repositoryPacks });
  on.after(() => bed.close());
  return bed;
}

/** A member with these workflows, connected the way Circle connects. */
export async function memberOf(bed: Bed, name: string, packs: string[]): Promise<{ user: TestUser; circle: McpClient }> {
  const user = await bed.user(name, packs);
  return { user, circle: await bed.connect(user, 'session-' + name) };
}

/** The search index of the public space is built in the background; a search before it is built says so. Waits for it. */
export async function waitForSearchIndex(bed: Bed): Promise<void> {
  const spaces = bed.hub.hub.knowledge.spaces;
  if (spaces === undefined) throw new Error('this Hub has no knowledge spaces');
  const deadline = Date.now() + 120_000;
  for (;;) {
    const round = await spaces.indexRound();
    if (round.failed === 0 && round.refused === 0) return;
    if (Date.now() > deadline) throw new Error('the search index was not built: ' + JSON.stringify(round));
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/** The knowledge root a sync made for a build of the first product (two names) or of the second one. */
export function rootOfBuild(bed: Bed, which: 'two' | 'one', build: string): string {
  const row = bed.syncs[which]?.builds.find((candidate) => candidate.name === build && candidate.root !== null);
  if (row?.root == null) throw new Error('the sync made no knowledge root for ' + build);
  return row.root;
}

// ---------------------------------------------------------------- asking about a version of a product

/**
 * How a member's Circle asks the Hub for the manual and command tree of one version today: it starts a run that locks that
 * version (the build, or a whole version line). The Hub answers with the knowledge of the version or says why it has none.
 */
export async function askVersion(circle: McpClient, version: { build?: string; line?: string }): Promise<Heard> {
  return heard(
    await circle.call('start_run', {
      pack: 'case-location',
      product: 'FAMX',
      ...(version.build === undefined ? {} : { build: version.build }),
      ...(version.line === undefined ? {} : { version: version.line }),
      inputs: { documents: [{ external: 'agile:mindmap:' + DOCUMENTS.review }] },
    }),
  );
}

/** Reads nodes of one version's knowledge: the manual and command tree below a path. */
export async function readVersionNodes(circle: McpClient, root: string, path: string): Promise<Heard> {
  return heard(await circle.call('get_nodes', { root, paths: [path], depth: 1 }));
}

/** Asks whether a command is in the command tree of one version. */
export async function askCommand(circle: McpClient, root: string, command: string): Promise<Heard> {
  return heard(await circle.call('resolve_reference', { root, text: command, expect: 'command' }));
}

// ---------------------------------------------------------------- a skill of the Hub, a mind map of his own

/** How a member's Circle finds a skill the Hub carries and reads its description: the list of the workflows and skills, then the file. */
export async function readHubSkill(circle: McpClient, id: string): Promise<{ listed: Heard; kind: string | undefined; description: string }> {
  const listed = await circle.call('list_task_packs', { pack_id: id });
  const read = await circle.call('get_nodes', { pack: id });
  return { listed: heard(listed), kind: listed.out.packs.find((row) => row.id === id)?.kind, description: read.out.skill_file?.text ?? '' };
}

/** How a member's Circle starts the review of a mind map: the one on the agile platform (by its number) or the file it uploaded. */
export async function startReviewOf(circle: McpClient, bed: Bed, subject: { external: string } | { reference: string }): Promise<Answer<any>> {
  return circle.call('start_run', {
    pack: 'case-review',
    product: bed.product.names[0],
    version: bed.site.LINE,
    parameters: { stories: ['31057'], bugs: ['31057'] },
    inputs: { subject },
  });
}

// ---------------------------------------------------------------- finding by name

/** The search of the knowledge the Hub holds for the member: the public space, his own space and what is shared with him. */
export async function searchKnowledge(circle: McpClient, words: string, scope: 'all' | 'team' | 'personal' | 'shared' = 'all'): Promise<Heard> {
  return heard(await circle.call('get_nodes', { search: words, scope }));
}

/**
 * How a member's Circle asks for the mind maps of the agile platform by name today: it reads the directory of the platform
 * (title, folders, document number) with the words as the clue. The answer of the run and the directory it bound are one answer.
 */
export async function searchMindMaps(circle: McpClient, name: string): Promise<Heard> {
  const started = await circle.call('start_run', { pack: 'source-read', inputs: { mindmap: { external: 'agile:search:' + encodeURIComponent(name) } } });
  const first = heard(started);
  if (started.isError) return first;
  const parts = [first.said];
  for (const source of started.out.run?.sources ?? []) {
    const read = await circle.call('get_nodes', { reference: source.reference });
    parts.push(read.text, ...stringsOf(read.out.content?.structure ?? {}));
  }
  return { ...first, said: parts.join('\n') };
}

// ---------------------------------------------------------------- a new build of the product (step 15)

/** What the second build of the synthetic site differs in: one command gone, one changed, the rest as in the first. */
export const COMMAND_CHANGES = {
  removed: '/commands/relay/endpoint/add',
  changed: '/commands/widget/health/interval',
  unchanged: ['/commands/show/health', '/commands/widget/health/retries', '/commands/widget/health/probe'],
} as const;

/**
 * The files of the synthetic build site with a command tree for the newer build too: the relay menu (and its one command) is
 * gone and the range of the interval of the health check is another. The release page already lists that build.
 */
export async function buildSiteWithNewerTree(): Promise<{ files: ReturnType<Awaited<ReturnType<typeof productSite>>['site']>; older: string; newer: string }> {
  const site = await productSite();
  const files = site.site();
  const tree = site.tree();
  const newer = tree.replace(/<menu name="relay"[\s\S]*?<\/menu>\s*<\/menu>/, '').replace('[1 - 60]', '[1 - 120]');
  if (newer === tree) throw new Error('the command tree of the synthetic site was not changed');
  files[site.SITE_BASE + '/command_tree-' + site.UNRELEASED + '.xml'] = { body: new Uint8Array(Buffer.from(newer, 'latin1')), type: 'application/xml' };
  return { files, older: site.RELEASED, newer: site.UNRELEASED };
}

/**
 * How a member's Circle asks the Hub which commands changed from one build to the next: a run of the maintenance sweep (or the
 * regression scope) over the two builds, which compares their command trees and lists what is attached to the commands.
 */
export async function askCommandChanges(circle: McpClient, builds: { from: string; to: string }, pack: 'maintenance-sweep' | 'regression-scope' = 'maintenance-sweep'): Promise<Heard> {
  const fields = pack === 'maintenance-sweep' ? 'document,node,title' : 'document,node,title,priority,negative';
  const impact = 'knowledge:impact:famx:' + builds.from + '..' + builds.to + '?changed=definition&attached=case&attached_fields=' + fields + '&catalog=commands@1';
  const facets = 'knowledge:facets:famx:' + (pack === 'maintenance-sweep' ? builds.from : builds.to) + '?kind=case&by=commands';
  return heard(await circle.call('start_run', { pack, inputs: { impact: { external: impact }, facets: { external: facets } } }));
}

/**
 * How a member's Circle takes a test environment for a version: the booking run (the workflow that keeps the environments) with
 * the build the member wants in the need. The environment is his until a run releases it.
 */
export async function bookForVersion(circle: McpClient, inventory: Inventory, bed: string, build: string): Promise<Heard> {
  return heard(
    await circle.call('start_run', {
      pack: 'test-bed',
      inputs: { inventory: { external: 'doc:doc:' + inventory.document } },
      parameters: { action: 'acquire', bed, need: { devices: [{ type: 'client', count: 1 }], build } },
    }),
  );
}

// ---------------------------------------------------------------- the originals of a version and the copies the Hub keeps (step 08)

/**
 * The manuals of version line 10.6.1 on the synthetic document server: the command manual and the app manual. The command tree
 * of the version is on the synthetic build site (the fixture of tests/acceptance). Every sentence is invented.
 */
export const LINE_MANUALS = {
  cli: { path: '/cli/rel_famx_10_6_1/cli_cn/cli_cn.md', sentence: '设置探测间隔，单位为秒。' },
  app: { path: '/app/rel_famx_10_6_1/app_cn/app_cn.md', sentence: '合成界面手册：首页显示池的健康状态。' },
} as const;
/** The command manual after its page was edited: the sentence and the length (so the revision) are another. */
export const CLI_MANUAL_EDITED = '设置探测间隔，单位为秒，最短 2 秒。';

const cliManual = (sentence: string): string => '# CLI 10.6.1\n\n## widget health interval\n\n**widget health interval** *\\<pool\\>* *\\<seconds\\>*\n\n' + sentence + '\n';

/** The files of the document server for the manuals of the version line. */
export function lineManualFiles(): Record<string, string> {
  return {
    [LINE_MANUALS.cli.path]: cliManual(LINE_MANUALS.cli.sentence),
    [LINE_MANUALS.app.path]: '# APP 10.6.1\n\n## 首页\n\n' + LINE_MANUALS.app.sentence + '\n',
  };
}

/** A command only this version's command tree has, as its entry says it: a text the answer holds when it holds the tree. */
export const TREE_COMMAND = 'widget health probe <arg1:string 1..32> <arg2:{http|tcp}>';

/** The bed with the manuals on the document server and nothing synced: no knowledge root exists for any version. */
export async function openUnsyncedBed(on: Pick<Cleanup, 'after'>, postgres: TemporaryPostgres): Promise<Bed> {
  return openKnowledgeBed(on, { postgres, webdav: lineManualFiles(), syncTwoName: false, syncOneName: false });
}

/**
 * What it takes today to make the manual and command tree of a version answerable: an administrator syncs the product (the
 * builds and their command trees) and seeds the version line (the manuals and the command tree of one build). When the Hub
 * reads the originals itself, this is the one place that stops doing it.
 */
export async function makeVersionAnswerable(bed: Bed, build: string, line: string = bed.site.LINE): Promise<void> {
  const synced = await bed.hub.knowledgeSync('famx');
  if (synced.error !== null) throw new Error('the sync did not finish: ' + JSON.stringify(synced.error).slice(0, 500));
  const hub = bed.hub.hub;
  const arguments_ = parseKnowledgeSeedArgs(['--product', 'famx', '--line', line, '--build', build, '--basis', '合成：故事测试']);
  const seeded = await knowledgeSeed(hub.knowledge, hub.packs, bed.hub.admin.principal, arguments_, hub.resources);
  if (!seeded.ok) throw new Error('the version line was not seeded: ' + JSON.stringify(seeded).slice(0, 500));
}

/** One entry of a knowledge tree as an answer gives it: where it hangs, the reference that cites it and its text. */
export interface CitedEntry {
  path: string;
  reference: string;
  statement: string;
}

export interface VersionRead extends Heard {
  /** Every entry of the tree, for what the answer cites. */
  entries: CitedEntry[];
}

/** Reads the whole knowledge of one version: every node from the top, page by page. */
export async function readWholeVersion(circle: McpClient, root: string): Promise<VersionRead> {
  const entries: CitedEntry[] = [];
  const answers: Heard[] = [];
  let cursor: string | undefined;
  do {
    const answer = await circle.call('get_nodes', { root, paths: ['/'], depth: 6, ...(cursor === undefined ? {} : { cursor }) });
    answers.push(heard(answer));
    for (const node of answer.out.nodes ?? []) for (const entry of node.entries) entries.push({ path: node.path, reference: entry.reference, statement: entry.statement });
    cursor = answer.out.next ?? undefined;
  } while (cursor !== undefined);
  return { ...answers[0], said: answers.map((one) => one.said).join('\n'), entries };
}

/** The texts a text lacks, by the name of each (a failing test lists every missing text at once). */
export const lacksText = (said: string, texts: Record<string, string>): string[] => Object.entries(texts).filter(([, text]) => !said.includes(text)).map(([name]) => name);

const VALIDATORS = ['if-none-match', 'if-modified-since', 'if-match', 'if-unmodified-since', 'if-range', 'range'];

/**
 * How often a stub was asked for a document: every GET of the path, or with the option unconditional only those that ask for the whole
 * document without naming a revision to compare with (a conditional GET, a HEAD or a PROPFIND is a revision check, not a download).
 */
export function downloads(stub: StubServer, path: string, options: { unconditional?: boolean } = {}): number {
  return stub.requests.filter((request) => request.method === 'GET' && request.path === path && (options.unconditional !== true || !VALIDATORS.some((name) => name in request.headers))).length;
}

/** Where the three originals of the version are: the command tree on the build site, the two manuals on the document server. */
export async function originalsOf(bed: Bed): Promise<Array<{ name: string; stub: StubServer; path: string }>> {
  const site = await productSite();
  const stubs = bed.hub.stubs;
  if (stubs === null) throw new Error('the bed has no stubs');
  return [
    { name: '构建站上的命令树', stub: stubs.buildSite, path: site.SITE_BASE + '/command_tree-' + site.RELEASED + '.xml' },
    { name: '文档服务器上的命令手册', stub: stubs.webdav, path: LINE_MANUALS.cli.path },
    { name: '文档服务器上的应用手册', stub: stubs.webdav, path: LINE_MANUALS.app.path },
  ];
}

/** Edits the command manual on the document server: the sentence and the length change, nothing else does. */
export function editCommandManual(bed: Bed): void {
  bed.webdav[LINE_MANUALS.cli.path] = cliManual(CLI_MANUAL_EDITED);
}

/** Forgets what the build site and the document server were asked so far. */
export function forgetRequests(bed: Bed): void {
  bed.hub.stubs?.webdav.reset();
  bed.hub.stubs?.buildSite.reset();
}

// ---------------------------------------------------------------- who may see what a member asked and was told (step 08)

/** The document store holds one page; what is written in it is what the member asks for and what comes back. */
export const ANSWER_PAGE = { path: '/spec/proxy-limits.md', words: '代理的并发连接数上限是 4096', file: 'spec/proxy-limits.md' } as const;
/** The member's own words in a search: nothing else on the Hub holds them. */
export const QUESTION_WORDS = '合成保密提问短语甲乙丙';

export interface QuestionStory {
  story: StoryHub;
  /** The member who asks, another member, and the administrator, each connected the way Circle connects. */
  asker: { user: TestUser; circle: McpClient };
  other: { user: TestUser; circle: McpClient };
  admin: { user: TestUser; circle: McpClient };
  /** The run in which the asker read the page of the document store, and what it bound. */
  run: string;
  reference: string;
  sha256: string;
  /** The statement the asker kept in his own space, resting on that page. */
  saved: { reference: string; root: string; entry: string };
}

/**
 * One member reads a page of the document store through the workflow that reads originals and asks the Hub something in his
 * own words. Another member and the administrator are connected beside him. The page is stored by the Hub as an original that
 * only the reader (and, today, the administrators) may read.
 */
export async function openQuestionStory(on: Cleanup, postgres: TemporaryPostgres): Promise<QuestionStory> {
  const story = await openStoryHub({ postgres, packs: ['source-read', 'manual-store'] });
  on.after(() => story.close());
  const store: StubServer = await startWebDavStub({ [ANSWER_PAGE.path]: '# 合成限额\n\n' + ANSWER_PAGE.words + '。\n' });
  on.after(() => store.close());
  const added = await story.circleHub(['resource', 'add', 'manual-store', '--name', '合成文档库', '--environment', 'test', '--origin', 'manual-store=' + store.origin, '--allow-plaintext', 'manual-store', '--all']);
  if (added.code !== 0) throw new Error('the document store was not connected: ' + added.text);
  const connect = async (user: TestUser) => ({ user, circle: await story.mcp(user) });
  const asker = await connect(await story.member('synthetic-member-a', ['source-read']));
  const other = await connect(await story.member('synthetic-member-b', ['source-read']));
  const admin = await connect(story.admin);
  const started = await asker.circle.call('start_run', { pack: 'source-read', inputs: { manual_file: { external: 'manual:file:' + ANSWER_PAGE.file } } });
  const bound = started.out.run?.sources[0];
  if (started.isError || bound === undefined) throw new Error('the page was not read: ' + started.text);
  await asker.circle.call('get_nodes', { search: QUESTION_WORDS, scope: 'all' });
  const saved = await saveAnswer(asker.circle, bound.reference);
  return { story, asker, other, admin, run: started.out.run!.run, reference: bound.reference, sha256: bound.reference.replace(/^src:/, '').split('/')[0], saved };
}

/** Reads one original by its reference, as the connection's member would. */
export async function readOriginal(circle: McpClient, reference: string): Promise<Heard> {
  return heard(await circle.call('get_nodes', { reference }));
}

/**
 * What a person sees of a run in the console: the page of the task with every tab, the page of each source it links to, and the
 * page of the source by its digest (a person who knows the digest types it). A refused page is a page too.
 */
export async function consoleViewOfRun(web: ConsoleClient, run: string, sha256: string): Promise<{ status: number; text: string; pages: number }> {
  const task = await web.task(run);
  const links = [...new Set([...task.body.matchAll(/href="(\/console\/knowledge\/source\?[^"]+)"/g)].map((match) => match[1].replaceAll('&amp;', '&')))];
  links.push('/console/knowledge/source?sha256=' + sha256);
  const bodies = [task.body];
  for (const link of new Set(links)) bodies.push((await web.get(link)).body);
  return { status: task.status, text: bodies.map(pageText).join('\n'), pages: bodies.length };
}

/** The administrator exports an original into a scratch file with the command; the bytes it wrote, or null when it wrote none. */
export async function exportOriginal(story: StoryHub, sha256: string, options: { token?: string } = {}): Promise<{ command: CommandRun; bytes: string | null }> {
  const directory = await mkdtemp(join(tmpdir(), 'circle-hub-story-original-'));
  try {
    const target = join(directory, 'original.bin');
    const command = await story.circleHub(['original', 'export', sha256, '--out', target], options);
    const bytes = await readFile(target, 'utf8').catch(() => null);
    return { command, bytes };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** One line of the call log the administrator exports: who called what, when, and how it ended. */
export interface CallLine {
  at: string;
  user: string;
  tool: string;
  run: string | null;
  [key: string]: unknown;
}

export async function exportCallLog(story: StoryHub, options: { user?: string; tool?: string } = {}): Promise<{ command: CommandRun; lines: CallLine[] }> {
  const argv = ['logs', 'export', ...(options.user === undefined ? [] : ['--user', options.user]), ...(options.tool === undefined ? [] : ['--tool', options.tool])];
  const command = await story.circleHub(argv);
  return { command, lines: command.stdout.filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as CallLine) };
}

/** The member records a statement of his answer, with the words of the page it rests on, in his own space. */
export async function saveAnswer(circle: McpClient, reference: string): Promise<{ reference: string; root: string; entry: string }> {
  const saved = await circle.call('upload_file', {
    personal_entry: { kind: 'observation', statement: '合成问答结果：' + ANSWER_PAGE.words, path: '/问答', grounds: [{ reference, quotation: '并发连接数上限是 4096' }] },
  });
  const entry = saved.out.personal_entry;
  if (saved.isError || entry === undefined) throw new Error('the answer was not saved: ' + saved.text);
  return { reference: entry.reference, root: entry.root, entry: entry.entry };
}

/** The member confirms and submits that statement to the public space. */
export async function shareAnswer(circle: McpClient, saved: { root: string; entry: string }): Promise<Heard & { shared: string | null }> {
  const answer = await circle.call('upload_file', { share_entry: { root: saved.root, path: '/问答', entry: saved.entry } });
  return { ...heard(answer), shared: answer.out.share?.reference ?? null };
}

// ---------------------------------------------------------------- a Hub on a data root of its own, to be rebuilt (step 02)

/** Why the tests that rebuild a database are skipped here: the reset's backup runs the PostgreSQL 18 client tools. False when they are there. */
export async function rebuildSkip(): Promise<string | false> {
  return (await libpqAvailable()) === undefined ? LIBPQ_MISSING : false;
}

/** A data root as a deployment has one: the cluster the platform manages, the vault key under keys/, no service running yet. */
export interface DataRoot {
  layout: Layout;
  context: PlatformContext;
  /** The cluster owner's connection to the Hub's database. */
  database: DatabaseConfig;
  runtimeUser: string;
  keyFile: string;
  /** The CIRCLE_HUB_* variables the service and every command of this data root run with. */
  env: NodeJS.ProcessEnv;
  scratch: string;
}

export async function openDataRoot(on: Pick<Cleanup, 'after'>): Promise<DataRoot> {
  const libpq = await libpqAvailable();
  if (libpq === undefined) throw new Error(LIBPQ_MISSING);
  // Short: the socket path of the cluster stays under the 103 bytes a Unix socket takes.
  const scratch = await mkdtemp(join(tmpdir(), 'chs-'));
  const layout = layoutAt(join(scratch, 'data'));
  await ensureLayout(layout);
  const port = await freePort();
  const databasePort = socketPort();
  await writeSettingsFile(layout, newSettingsFile({ environment: 'test', port, database: { port: databasePort } }));
  // The service manager is never reached: launchctl answers "not loaded", so no service is running and none is started.
  const { runner } = recordingRunner((call) => (call.command.endsWith('launchctl') ? failedCommand(113, 'not loaded') : undefined));
  const context = createContext({ CIRCLE_HUB_DATA_DIR: layout.root }, { platform: 'darwin', home: scratch, launchAgentsDir: join(scratch, 'agents'), layout, runner, libpqBin: libpq });
  const postgres = postgresFor(context);
  on.after(async () => {
    await postgres.stop().catch(() => undefined);
    await removeTree(scratch).catch(() => undefined);
  });
  await postgres.initialise();
  await ensureDatabaseRunning(postgres, { create: true });
  const database: DatabaseConfig = { host: postgres.target.socketDir, port: databasePort, user: postgres.target.user, database: postgres.target.database };
  await migrateRecords({ database }, { runtimeRole: postgres.application.user });
  await mkdir(join(layout.root, 'keys'), { recursive: true, mode: 0o700 });
  const keyFile = join(layout.root, 'keys', 'story-vault.key');
  await new FileKeyProvider(keyFile).initKey();
  const env: NodeJS.ProcessEnv = {
    CIRCLE_HUB_DATA_DIR: layout.root,
    CIRCLE_HUB_LOG_DIR: layout.logs,
    CIRCLE_HUB_HOST: '127.0.0.1',
    CIRCLE_HUB_PORT: '0',
    CIRCLE_HUB_DATABASE_SOCKET_DIR: postgres.target.socketDir,
    CIRCLE_HUB_DATABASE_PORT: String(databasePort),
    CIRCLE_HUB_DATABASE_NAME: postgres.target.database,
    CIRCLE_HUB_DATABASE_USER: postgres.application.user,
  };
  return { layout, context, database, runtimeUser: postgres.application.user, keyFile, env, scratch };
}

/** The service of a data root, started by the entry point of circle-hub serve and stopped the way a stop request stops it. */
export interface Service {
  url: string;
  records: RecordsKit;
  deps: ServerDeps;
  /** What the service wrote to its log. */
  lines: string[];
  /** Stops it; the exit code of serve. */
  stop(): Promise<number>;
}

export async function startService(root: DataRoot, on?: Pick<Cleanup, 'after'>): Promise<Service> {
  const stop = Promise.withResolvers<void>();
  const listening = Promise.withResolvers<ListenInfo>();
  const lines: string[] = [];
  let captured: { records: RecordsKit; deps: ServerDeps } | undefined;
  const isolation = await osIsolationAvailable();
  const done = serve([], {
    io: { env: root.env, cwd: root.layout.root, stdout: (line) => void lines.push(line), stderr: (line) => void lines.push(line) },
    ensureDatabase: async () => undefined,
    keyProvider: () => new FileKeyProvider(root.keyFile),
    stopSignal: () => stop.promise,
    onListening: (info) => listening.resolve(info),
    assembly: async () => ({
      assemble: async (config, records) => {
        const deps = await createAssembly({ requireOsIsolation: isolation, checkSandbox: false, log: (line) => void lines.push(line), resourceCacheMs: 0 })(config, records);
        captured = { records, deps };
        return deps;
      },
    }),
  });
  const info = await Promise.race([
    listening.promise,
    done.then((code) => {
      throw new Error('serve ended before it listened (' + code + '): ' + lines.slice(-8).join(' | '));
    }),
  ]);
  if (captured === undefined) throw new Error('the service did not assemble');
  const service: Service = { url: info.url, records: captured.records, deps: captured.deps, lines, stop: () => { stop.resolve(); return done; } };
  on?.after(async () => void (await service.stop()));
  return service;
}

export interface Administrator {
  name: string;
  id: string;
  token: string;
}

/** The first administrator of an empty database, as `circle-hub init-admin` makes him: no service needs to run. */
export async function firstAdministrator(root: DataRoot, name: string): Promise<Administrator> {
  const kit = await openRecords(
    { dataDir: root.layout.root, logDir: root.layout.logs, database: { ...root.database, user: root.runtimeUser }, limits: { ...DEFAULT_LIMITS } },
    { keyProvider: new FileKeyProvider(root.keyFile), migrate: false },
  );
  try {
    const created = await kit.principals.bootstrapAdmin(name, { password: 'Synthetic#Rebuild42', mustChange: false });
    return { name, id: created.user.id, token: created.token.token };
  } finally {
    await kit.close();
  }
}

/** One command of `circle-hub` as the administrator runs it on the machine of the service (the handlers of the CLI, in this process). */
export type Administer = (argv: readonly string[], options?: { token?: string; secrets?: Record<string, string> }) => Promise<CommandRun>;

export function administration(root: DataRoot, service: Service, admin: Administrator): Administer {
  const config = loadServerConfig(root.env, { command: true });
  return async (argv, options = {}) => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const token = options.token ?? admin.token;
    const ctx: CliContext = {
      io: { stdout: (line) => void stdout.push(line), stderr: (line) => void stderr.push(line), env: { [OPERATOR_TOKEN_VARIABLE]: token }, cwd: root.scratch },
      config: () => config,
      records: async () => service.records,
      deps: async () => service.deps,
      actingAdmin: async () => ({ id: admin.id, name: admin.name, role: 'admin' }),
    };
    const cliOptions = { io: ctx.io, operatorTokens: () => memoryOperatorTokens(null, '故事测试的空令牌存储') } as CliOptions;
    const [name, ...rest] = argv;
    const builtIn = BUILTIN_COMMANDS.find((entry) => entry.name === name && entry.name !== 'serve' && entry.name !== 'reset');
    const administrative = adminCommands({
      readSecret: async (label) => {
        const secrets = options.secrets ?? {};
        if (!Object.hasOwn(secrets, label)) throw new Error('故事测试没有给 ' + label + ' 准备值');
        return secrets[label];
      },
      assembly: { requireOsIsolation: await osIsolationAvailable(), resourceCacheMs: 0 },
    }).find((entry) => entry.name === name);
    let code = 0;
    try {
      if (builtIn !== undefined) code = await builtIn.handler(rest, ctx, cliOptions);
      else if (administrative !== undefined) code = await administrative.run(rest, ctx);
      else throw new UsageError('未知命令：' + name);
    } catch (error) {
      stderr.push('错误：' + (error instanceof Error ? error.message : String(error)));
      const hint = (error as { hint?: unknown } | null)?.hint;
      if (typeof hint === 'string' && hint.length > 0) stderr.push('处理：' + hint);
      code = error instanceof UsageError ? 2 : 1;
    }
    return { code, stdout, stderr, text: [...stdout, ...stderr].join('\n') };
  };
}

/** Every file below a directory with the digest of its bytes, by its path below it (the keys and the vault are compared this way). */
export async function fileDigests(directory: string, below: string = directory, into: Record<string, string> = {}): Promise<Record<string, string>> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await fileDigests(path, below, into);
    else into[path.slice(below.length)] = createHash('sha256').update(await readFile(path)).digest('hex');
  }
  return into;
}

/** Whether a service takes this token as a member's (a connection with it is made and the tools are listed). */
export async function tokenWorks(service: Pick<Service, 'url'>, token: string): Promise<boolean> {
  try {
    const circle = await connectTo(service, token);
    await circle.close();
    return true;
  } catch {
    return false;
  }
}

/** A member's connection to a service, the way Circle makes it. */
export async function connectTo(service: Pick<Service, 'url'>, token: string): Promise<McpClient> {
  const hub = {
    async client(bearer: string): Promise<TestMcpClient> {
      const transport = new StreamableHTTPClientTransport(new URL(service.url + '/mcp'), { requestInit: { headers: { authorization: 'Bearer ' + bearer } } });
      const client = new Client({ name: 'story-rebuild', version: '0.0.0' });
      await client.connect(transport);
      await client.listTools();
      return {
        client,
        listTools: () => client.listTools(),
        call: async (name, args = {}) => (await client.callTool({ name, arguments: args })) as unknown as ToolCallResult,
        close: () => client.close(),
      };
    },
  };
  return connect(hub as unknown as TestHub, token);
}

/** The systems the version is read from, outside the Hub: the build site with the command tree and the document server with the manuals. */
export interface OutsideSystems {
  buildSite: StubServer;
  documentServer: StubServer;
  /** Every request they got together since the last time they were told to forget. */
  asked(): number;
  forget(): void;
  /** From now on they count every request and refuse it (nothing is found): the Hub cannot read from them any more. */
  refuseEverything(): void;
  /** One request of the test's own to the build site: shows that the count is live. */
  probe(): Promise<void>;
}

export async function startOutsideSystems(on: Pick<Cleanup, 'after'>): Promise<OutsideSystems> {
  const site = await productSite();
  const siteFiles = site.site();
  const manualFiles = lineManualFiles();
  const buildSite = await startBuildSiteStub(siteFiles);
  on.after(() => buildSite.close());
  const documentServer = await startWebDavStub(manualFiles);
  on.after(() => documentServer.close());
  return {
    buildSite,
    documentServer,
    asked: () => buildSite.requests.length + documentServer.requests.length,
    forget() {
      buildSite.reset();
      documentServer.reset();
    },
    refuseEverything() {
      for (const files of [siteFiles, manualFiles] as Array<Record<string, unknown>>) for (const path of Object.keys(files)) delete files[path];
    },
    async probe() {
      await fetch(buildSite.origin + site.SITE_BASE + '/index.html');
    },
  };
}

/** The deployment definition (deployment@2) of the Hub of this story: the packs, the two systems, the members and what they may use. */
export async function deploymentOf(systems: OutsideSystems, members: readonly string[], file: string): Promise<string> {
  const site = await productSite();
  const pack = async (kind: string, id: string, extra: Record<string, unknown> = {}) => {
    const directory = join(REPOSITORY_PACKS, kind, id);
    const manifest = JSON.parse(await readFile(join(directory, 'pack.json'), 'utf8')) as { version: string };
    return { ref: id + '@' + manifest.version, directory, ...extra };
  };
  const skills = await Promise.all(['mindmap-format', 'xml-format', 'html-format', 'workbook-format'].map((id) => pack('skill', id, { install: true })));
  const buildSitePack = await pack('system', 'build-site');
  const manualStorePack = await pack('system', 'manual-store');
  const famx = await pack('product', 'famx');
  const caseReview = await pack('workflow', 'case-review', { dependsOn: [skills[0].ref] });
  const product = JSON.parse(await readFile(join(REPOSITORY_PACKS, 'product', 'famx', 'product.json'), 'utf8')) as { variables?: Array<{ name: string; default?: unknown }> };
  const definition = {
    schema: 'deployment@2',
    accounts: members.map((name) => ({ name, role: 'user' })),
    packs: [...skills, buildSitePack, manualStorePack, famx, caseReview],
    knowledgeSources: ['famx'],
    variables: (product.variables ?? []).map((variable) => ({ schema: 'variable@1', name: variable.name, value: variable.default ?? null })),
    resources: [
      { definition: { system_pack: buildSitePack.ref, name: '合成构建站', environment: 'test', origins: { 'build-site': systems.buildSite.origin + site.SITE_BASE }, settings: { index_page: 'index.html' } }, enabled: true },
      { definition: { system_pack: manualStorePack.ref, name: '合成文档库', environment: 'test', origins: { 'manual-store': systems.documentServer.origin }, settings: { spec_folders: ['spec'] } }, enabled: true },
    ],
    resourceAssignments: [{ resource: '合成构建站', all: true }, { resource: '合成文档库', all: true }],
    workflowAssignments: members.map((user) => ({ pack: 'case-review', user })),
    knowledgeSync: [],
  };
  await writeFile(file, JSON.stringify(definition, null, 2));
  return file;
}

/**
 * What it takes today to make the manual and command tree of a version answerable on a Hub with a service: the administrator
 * runs the sync of the product and the seeding of the version line. When the Hub reads the originals itself, this stops.
 */
export async function makeVersionAnswerableOn(administer: Administer, build: string, line: string): Promise<void> {
  const synced = await administer(['knowledge', 'sync', '--product', 'famx']);
  if (synced.code !== 0) throw new Error('the sync did not finish: ' + synced.text.slice(0, 600));
  const seeded = await administer(['knowledge', 'seed', '--product', 'famx', '--line', line, '--build', build, '--basis', '合成：故事测试']);
  if (seeded.code !== 0) throw new Error('the version line was not seeded: ' + seeded.text.slice(0, 600));
}

/**
 * How a member's Circle asks for the knowledge of one version without any business system at hand: it starts the review of
 * a small mind map of its own (an uploaded file) bound to the build, and the run locks the knowledge of that build.
 */
export async function askVersionWithOwnMap(circle: McpClient, build: string): Promise<Heard> {
  const map = await circle.upload(Buffer.from(fixtureText('tiny.km.json')), 'tiny.km.json');
  return heard(await circle.call('start_run', { pack: 'case-review', product: 'FAMX', build, inputs: { subject: { reference: map } } }));
}

/** The administrator rebuilds the database and clears the accounts and records: `circle-hub reset --scope all`. */
export async function rebuildDatabase(root: DataRoot): Promise<{ code: number; text: string }> {
  const captured = captureIo(root.env, root.layout.root);
  const code = await resetCommand(['--scope', 'all'], root.context, captured.io);
  return { code, text: [...captured.out, ...captured.err].join('\n') };
}
