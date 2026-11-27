// What the story tests of the knowledge steps share: step 08 (asking about a product and its versions, finding mind maps, who may
// see what a member asked and was told), step 09 (a version without a manual) and step 15 (a new version).
//
// Everything here calls the Hub through the doors a member's Circle and an administrator have: the MCP tools, the console pages
// and the commands of `circle-hub`. The ways to ask are written down once, in this file, and the tests only state the situation and
// what the answer must tell: when the doors change (a tool for finding mind maps, the Hub reading manuals straight from the
// connected platforms), only this file changes. The Hubs are the acceptance bed (the real packages on a temporary PostgreSQL with
// loopback stubs of the business systems, tests/acceptance/support/hub.ts) and the story hub (tests/story/support/story-hub.ts).
// Every name, address and text is invented; nothing outside the machine is reached.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startWebDavStub, type StubServer } from '../../../hub/connectors/testing/api.ts';
import type { TestUser } from '../../../hub/server/testing-real.ts';
import type { TemporaryPostgres } from '../../../hub/testing/postgres.ts';
import { bedPacks, openBed, type Bed, type BedOptions } from '../../acceptance/support/hub.ts';
import { productSite } from '../../acceptance/support/env.ts';
import type { Answer, McpClient } from '../../acceptance/support/mcp.ts';
import type { ConsoleClient } from '../../acceptance/support/console.ts';
import { DOCUMENTS, ROOTS, agileOptions, type AgileTreeNode } from '../../fixtures/agile/index.ts';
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
