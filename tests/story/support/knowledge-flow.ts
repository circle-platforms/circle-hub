// What the cases S08-7 (a mind map on his own computer, maybe in another format) and S08-12 (a knowledge base of his own, built
// with knowledge-flow) of step 08 share.
//
// S08-7 is on the member's side first: the mind map is a file in the project folder of his Circle, Circle reads it with the mind-map
// skill's local tool and only then talks to the Hub, so the tests run that tool in a scratch folder (the folder of his computer) and
// hand what it wrote to the Hub the way Circle does. S08-12 is on the Hub: the member builds a knowledge base with the knowledge-flow
// workflow (one run whose subject is the definition of the base) and reads what the Hub then holds for him through the standard MCP
// resources; another member and the administrator are connected beside him. The ways to do these are written down once, here.
//
// A commit that does not have a tool or a workflow does not break the loading of this file: the repository files are looked up when a
// scene is opened, and what is missing is named then, in the failure of the test that needed it. Every name, address and text is
// invented; nothing outside the machine is reached.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { crc32, deflateRawSync } from 'node:zlib';
import type { TestUser } from '../../../hub/server/testing-real.ts';
import type { TemporaryPostgres } from '../../../hub/testing/postgres.ts';
import type { Bed } from '../../acceptance/support/hub.ts';
import type { Answer, McpClient } from '../../acceptance/support/mcp.ts';
import type { Cleanup } from './knowledge.ts';
import { openStoryHub, type StoryHub } from './story-hub.ts';
import type { CommandRun } from './story-hub.ts';
import type { ConsoleReply } from '../../acceptance/support/console.ts';

/** A file of the repository, by its parts: the path is built at run time, so that a commit without the file still loads this one. */
const repositoryFile = (...parts: string[]): string => fileURLToPath(new URL(['..', '..', '..', ...parts].join('/'), import.meta.url));

// ================================================================ S08-7: the mind map is on his own computer

/** One node of a KityMinder mind map, the file the agile platform exports. */
export interface MinderNode {
  data: { id: string; text: string; priority?: number; resource?: string[]; note?: string; [key: string]: unknown };
  children?: MinderNode[];
}
export interface Minder {
  root: MinderNode;
  [key: string]: unknown;
}

/** The labels of a topic: the tags of the node, and its case number (and the mark that it is automated) written the way the skill's own tool reads them. */
const labelsOf = (data: MinderNode['data']): string[] => [
  ...(data.resource ?? []),
  ...(typeof data.autoid === 'string' || typeof data.autoid === 'number' ? ['autoid:' + data.autoid] : []),
  ...(typeof data.auto === 'string' ? ['auto:' + data.auto] : []),
];

const topicOf = (node: MinderNode): Record<string, unknown> => ({
  id: node.data.id,
  title: node.data.text,
  ...(node.data.priority === undefined ? {} : { markers: [{ markerId: 'priority-' + node.data.priority }] }),
  ...(labelsOf(node.data).length === 0 ? {} : { labels: labelsOf(node.data) }),
  ...(node.data.note === undefined ? {} : { notes: { plain: { content: node.data.note } } }),
  children: { attached: (node.children ?? []).map(topicOf) },
});

/** A ZIP file holding these files, each deflated: the container XMind keeps a mind map in. */
export function zipOf(entries: Record<string, Uint8Array>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, raw] of Object.entries(entries)) {
    const nameBytes = Buffer.from(name, 'utf8');
    const packed = deflateRawSync(raw);
    const checksum = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/**
 * The same mind map as an XMind file (the format of XMind 2020 and later: a content.json with one sheet): a topic for each node,
 * the priority as a priority marker, the tags (resource) and the case number as labels, the note as the topic's note.
 */
export function xmindOf(minder: Minder): Buffer {
  const sheets = [{ id: 'sheet-1', title: minder.root.data.text, rootTopic: topicOf(minder.root) }];
  return zipOf({ 'content.json': Buffer.from(JSON.stringify(sheets)), 'metadata.json': Buffer.from('{}') });
}

/** A small mind map whose first case's note names the defect and the requirement it belongs to, as a tester writes them. */
export const NOTED_MINDMAP: Minder = {
  root: {
    data: { id: 'root', text: '需求 31057 示例网关的健康检查' },
    children: [
      {
        data: { id: 'module', text: '配置', priority: 1 },
        children: [
          {
            data: { id: 'case-a', text: 'widget health interval pool1 5', priority: 2, resource: ['Configuration'], note: '关联缺陷 31057，需求 31057' },
            children: [{ data: { id: 'expected-a', text: 'show health 显示 pool1 的探测间隔为 5 秒' } }],
          },
          {
            data: { id: 'case-b', text: 'widget health retries pool1 3', priority: 2, resource: ['Configuration'] },
            children: [{ data: { id: 'expected-b', text: 'show health 显示 pool1 的重试次数为 3' } }],
          },
        ],
      },
    ],
  },
};

/** A folder of his own computer (the project folder of his Circle) with these files in it, by their paths below it. */
export interface LocalFolder {
  directory: string;
  close(): Promise<void>;
}

export async function localFolder(files: Record<string, Uint8Array | string>): Promise<LocalFolder> {
  const directory = await mkdtemp(join(tmpdir(), 'circle-hub-story-folder-'));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(directory, path)), { recursive: true });
    await writeFile(join(directory, path), content);
  }
  return { directory, close: () => rm(directory, { recursive: true, force: true }) };
}

/** What the mind-map skill's local tool says of one mind map: the cases it found and the platform clues it picked out. */
export interface MindmapReading {
  source_format?: string;
  cases: Array<{ id: string; autoid: string | null; title: string; steps: Array<{ text: string; expected: string[] }> }>;
  platform_enrichment?: { defects: string[]; stories: string[]; products?: string[]; commands?: string[] };
}

export interface LocalReading {
  code: number;
  /** What the tool printed. */
  said: string;
  reading: MindmapReading | null;
  /** The normalized copy it wrote for uploading (a KityMinder file), when it wrote one. */
  normalized: Buffer | null;
}

export interface WorkspaceScan {
  files: Array<{ relative_path: string; format: string; title?: string }>;
  clues?: { defects: string[]; stories: string[]; products?: string[]; commands?: string[] };
}

async function mindmapTool(folder: LocalFolder, argv: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const tool = repositoryFile('packs', 'skill', 'mindmap-format', 'tools', 'read-mindmap.ts');
  if (!existsSync(tool)) throw new Error('这个提交里没有读本地脑图的工具（packs/skill/mindmap-format/tools/read-mindmap.ts）');
  try {
    const done = await promisify(execFile)(process.execPath, [tool, ...argv], { encoding: 'utf8', cwd: folder.directory, maxBuffer: 64 * 1024 * 1024 });
    return { code: 0, stdout: done.stdout, stderr: done.stderr };
  } catch (error) {
    const failed = error as { code?: number; stdout?: string; stderr?: string };
    return { code: typeof failed.code === 'number' ? failed.code : 1, stdout: failed.stdout ?? '', stderr: failed.stderr ?? '' };
  }
}

let serial = 0;

/** Circle reads one mind map file of his folder (KityMinder, XMind or Markdown) and writes the copy it uploads. */
export async function readLocalMindmap(folder: LocalFolder, source: string): Promise<LocalReading> {
  const n = ++serial;
  const out = 'reading-' + n + '.json';
  const normalize = 'normalized-' + n + '.json';
  const ran = await mindmapTool(folder, ['file', '--source', source, '--normalize-out', normalize, '--out', out]);
  const reading = await readFile(join(folder.directory, out), 'utf8').then((text) => JSON.parse(text) as MindmapReading).catch(() => null);
  const normalized = await readFile(join(folder.directory, normalize)).catch(() => null);
  return { code: ran.code, said: ran.stdout + ran.stderr, reading, normalized };
}

/** Circle looks for mind maps in a folder below his project folder (the workspace folder). */
export async function scanWorkspace(folder: LocalFolder, relative: string): Promise<{ code: number; said: string; scan: WorkspaceScan | null }> {
  const ran = await mindmapTool(folder, ['workspace', '--workspace-path', relative]);
  let scan: WorkspaceScan | null = null;
  try {
    scan = JSON.parse(ran.stdout.trim().split('\n').at(-1) ?? '') as WorkspaceScan;
  } catch {
    scan = null;
  }
  return { code: ran.code, said: ran.stdout + ran.stderr, scan };
}

/**
 * The review of a mind map as Circle starts it once it has read the file and decided which defects and requirements of the connected
 * platform belong to it: the file it uploaded is the subject, the numbers are the completion.
 */
export async function startReviewWith(circle: McpClient, bed: Bed, subject: string, completion: { stories: string[]; bugs: string[] }): Promise<Answer<any>> {
  return circle.call('start_run', {
    pack: 'case-review',
    product: bed.product.names[0],
    version: bed.site.LINE,
    parameters: { stories: completion.stories, bugs: completion.bugs },
    inputs: { subject: { reference: subject } },
  });
}

/** What a run bound next to its mind map: the sources it locked besides the subject, and the knowledge (manual and command tree) it locked. */
export function boundBesidesSubject(answer: Answer<any>): { sources: string[]; root: string | null } {
  const run = answer.out.run as { sources?: Array<{ slot?: string | null; external?: string | null; reference?: string }>; root?: string } | undefined;
  return {
    sources: (run?.sources ?? []).filter((source) => source.slot !== 'subject').map((source) => source.external ?? source.reference ?? '').sort(),
    root: run?.root ?? null,
  };
}

// ================================================================ S08-12: a knowledge base of his own, built with knowledge-flow

/** Three plain-text documents of his own, and a question only they answer. */
export const FLOW_DOCUMENTS = [
  { name: '代理限额.md', text: '# 代理限额\n\n合成代理的并发连接数上限是 4096。\n' },
  { name: '健康检查.md', text: '# 健康检查\n\n合成健康检查的探测间隔单位是秒，最短 2 秒。\n' },
  { name: '日志.md', text: '# 日志\n\n合成日志的级别可以设为 debug、info 或 warn。\n' },
] as const;
export const FLOW_QUESTION = { words: '并发连接数', sentence: '合成代理的并发连接数上限是 4096。' } as const;

export interface Person {
  user: TestUser;
  circle: McpClient;
}

export interface FlowScene {
  story: StoryHub;
  /** The member who builds the knowledge base, another member, and the administrator, each connected the way Circle connects. */
  maintainer: Person;
  other: Person;
  admin: Person;
  /** The three documents the maintainer uploaded, with the reference the Hub gave each. */
  documents: Array<{ name: string; text: string; reference: string }>;
}

/** A Hub that carries the knowledge-flow workflow, the member's three documents uploaded, another member and the administrator beside him. */
export async function openFlowScene(on: Pick<Cleanup, 'after'>, postgres: TemporaryPostgres): Promise<FlowScene> {
  if (!existsSync(repositoryFile('packs', 'workflow', 'knowledge-flow', 'pack.json'))) throw new Error('这个提交里没有 knowledge-flow 工作流（packs/workflow/knowledge-flow），成员没有办法搭自己的知识库');
  const story = await openStoryHub({ postgres, packs: ['knowledge-flow'] });
  on.after(() => story.close());
  const person = async (name: string, packs: string[]): Promise<Person> => {
    const user = await story.member(name, packs);
    return { user, circle: await story.mcp(user) };
  };
  const maintainer = await person('synthetic-member-a', ['knowledge-flow']);
  const other = await person('synthetic-member-b', ['knowledge-flow']);
  const admin: Person = { user: story.admin, circle: await story.mcp(story.admin) };
  const documents: FlowScene['documents'] = [];
  for (const one of FLOW_DOCUMENTS) documents.push({ ...one, reference: await maintainer.circle.upload(Buffer.from(one.text), one.name, 'text/markdown') });
  return { story, maintainer, other, admin, documents };
}

/** The five kinds of source a knowledge base can be built from, as the owner lists them. */
export const FLOW_KINDS = [
  { kind: 'mcp_platform', words: '直接用 MCP 系统里现有的内容和结构' },
  { kind: 'rag', words: '建 RAG 知识库' },
  { kind: 'plain_text', words: '是纯文本文档' },
  { kind: 'circle_memory', words: '拿 Circle 的记忆来建' },
  { kind: 'external_kb', words: '对接外部知识库' },
] as const;
export type FlowKind = (typeof FLOW_KINDS)[number]['kind'];

/** What he fixes when he builds a base: where its content comes from, in which format and in what form it is kept for asking. */
export function flowDefinition(kind: FlowKind, options: { id: string; maintainer: string; references: string[]; visibility?: 'personal' | 'public' }): Record<string, unknown> {
  const base = { schema: 'knowledge-flow@1', id: options.id, title: '合成知识库 ' + options.id, maintainer: options.maintainer, visibility: options.visibility ?? 'personal' };
  switch (kind) {
    case 'plain_text':
      return { ...base, source: { kind, source_refs: options.references }, format: 'plain_text', index_mode: 'full_text' };
    case 'rag':
      return { ...base, source: { kind, source_refs: options.references, splitter: { strategy: 'markdown_heading', chunk_size: 512, chunk_overlap: 64 }, embedding_model: 'synthetic-embedding-1', dimensions: 4 }, format: 'markdown', index_mode: 'vector_chunks' };
    case 'circle_memory':
      return { ...base, source: { kind, memory_scopes: ['project'], snapshot_ref: options.references[0] }, format: 'plain_text', index_mode: 'full_text' };
    case 'mcp_platform':
      return { ...base, source: { kind, platform: 'doc_server', locators: ['manual:file:spec/proxy-limits.md'] }, format: 'markdown', index_mode: 'direct_on_demand' };
    case 'external_kb':
      return { ...base, source: { kind, resource_id: 'synthetic-kb', collection: 'faq' }, format: 'json', index_mode: 'direct_on_demand' };
  }
}

/** He builds a knowledge base: the definition is uploaded and handed to the knowledge-flow workflow, with the documents it rests on bound beside it. */
export async function buildFlow(by: Person, definition: Record<string, unknown>, documents: readonly string[]): Promise<Answer<any>> {
  const subject = await by.circle.upload(Buffer.from(JSON.stringify(definition)), 'knowledge-flow.json');
  return by.circle.call('start_run', {
    pack: 'knowledge-flow',
    inputs: { subject: { reference: subject }, ...(documents.length === 0 ? {} : { originals: documents.map((reference) => ({ reference })) }) },
  });
}

const FLOW_URI = 'circle-flow://';

/** The knowledge bases the Hub lists for this person among its MCP resources (the ones of knowledge-flow, by id). */
export async function flowsOf(scene: FlowScene, person: Person): Promise<string[]> {
  const raw = await scene.story.hub.client(person.user.token);
  try {
    let listed: Awaited<ReturnType<typeof raw.client.listResources>>;
    try {
      listed = await raw.client.listResources();
    } catch (error) {
      throw new Error('这个提交的 MCP 服务没有资源列表（resources/list），成员看不到自己搭的知识库：' + (error instanceof Error ? error.message : String(error)));
    }
    return listed.resources.map((one) => one.uri).filter((uri) => uri.startsWith(FLOW_URI)).map((uri) => uri.slice(FLOW_URI.length)).sort();
  } finally {
    await raw.close();
  }
}

/** What the Hub gives this person when he reads one knowledge base: its definition, or the refusal. */
export async function readFlow(scene: FlowScene, person: Person, id: string): Promise<{ definition: Record<string, unknown> | null; refused: string | null }> {
  const raw = await scene.story.hub.client(person.user.token);
  try {
    const read = await raw.client.readResource({ uri: FLOW_URI + id });
    const first = read.contents[0] as { text?: unknown } | undefined;
    return { definition: JSON.parse(String(first?.text ?? 'null')) as Record<string, unknown> | null, refused: null };
  } catch (error) {
    return { definition: null, refused: error instanceof Error ? error.message : String(error) };
  } finally {
    await raw.close();
  }
}

// ================================================================ S08-12: the administrator decides who may use a base

// How an administrator reaches the bases the members built, and how he decides who may use one: the command `circle-hub knowledge flows`
// (the list) and `circle-hub knowledge flow-set <base> <personal|public>` (the decision), and the page of the console that runs the same
// command (the list, and a form for each base). The tests ask what a member who is not an administrator gets of the command and of the page.
// They say only what the page says: the administrator decides, a base is the maintainer's own until he does, and a general base is
// used by everyone.

/** The route of the console page that lists the bases members built; it is the administrator's, for a member it is not there. */
const FLOWS_PAGE = '/console/knowledge/flows';

/** The lines the list of the bases members built prints, as the holder of this token runs the command; with `naming` he also writes another account's name into the command. */
export async function listFlowsAs(scene: FlowScene, as: { token: string }, naming?: string): Promise<{ run: CommandRun; lines: string[] }> {
  const run = await scene.story.circleHub(['knowledge', 'flows', ...(naming === undefined ? [] : ['--as', naming])], { token: as.token });
  return { run, lines: [...run.stdout, ...run.stderr] };
}

/** The decision of who may use a base, as the holder of this token runs the command (the administrator when none is given). */
export function decideFlow(scene: FlowScene, id: string, visibility: 'personal' | 'public', as: { token: string } = scene.admin.user): Promise<CommandRun> {
  return scene.story.circleHub(['knowledge', 'flow-set', id, visibility], { token: as.token });
}

/** The page of the console that lists the bases members built, as this person opens it. */
export async function flowsPageAs(scene: FlowScene, as: TestUser): Promise<ConsoleReply> {
  return (await scene.story.console(as)).get(FLOWS_PAGE);
}

/** What a form of the page sends: where to, and the token of the session it carries. Null when the page has no form for this base. */
export function decisionFormOf(page: ConsoleReply, id: string): { action: string; csrf: string } | null {
  const form = [...page.body.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/g)].map((one) => one[0]).find((text) => text.includes('name="flow" value="' + id + '"'));
  const action = form === undefined ? undefined : /<form[^>]*\saction="([^"]+)"/.exec(form)?.[1];
  const csrf = form === undefined ? undefined : /name="csrf" value="([^"]+)"/.exec(form)?.[1];
  return action === undefined || csrf === undefined ? null : { action, csrf };
}

/**
 * The administrator decides on the console: he opens the page, finds the form of this base and sends it with the choice he wants.
 * `page` is the page he opened; `done` is the answer to the form, null when the page had no form for the base.
 */
export async function decideFlowOnConsole(scene: FlowScene, id: string, visibility: 'personal' | 'public', as: TestUser = scene.admin.user): Promise<{ page: ConsoleReply; done: ConsoleReply | null }> {
  const web = await scene.story.console(as);
  const page = await web.get(FLOWS_PAGE);
  const form = decisionFormOf(page, id);
  if (form === null) return { page, done: null };
  return { page, done: await web.post(form.action, { csrf: form.csrf, flow: id, visibility }) };
}

/**
 * A person who is not an administrator sends the form the administrator's page has (he knows where it goes) with the token of his own
 * session, which any page of his console carries. The answer to it.
 */
export async function pressDecisionAs(scene: FlowScene, as: TestUser, action: string, id: string, visibility: 'personal' | 'public'): Promise<ConsoleReply> {
  const web = await scene.story.console(as);
  const own = await web.get('/console/me');
  const csrf = /name="csrf" value="([^"]+)"/.exec(own.body)?.[1] ?? '';
  return web.post(action, { csrf, flow: id, visibility });
}
