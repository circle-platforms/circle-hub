// The Hub's own documentation skill (the "hub doc skill" of the goal page) as the story tests of steps 06, 08 and 10 reach it.
//
// A member's Circle finds the skill with list_task_packs, loads its entry text and reads the reference documents the entry names
// with get_nodes (pack, file); nothing has to be assigned to the member first. These tests have no model, so what they can ask is
// what Circle is given: that it can find and read the skill, what the entry tells the model to do before it answers, and that the
// documents hold the facts a situation of the page needs. Where a document gives commands, the commands are taken out of the
// text as printed and run against a loopback Hub, because a command that does not run is no answer.
//
// This file is the one place that knows how the skill is found and read, how a command is taken out of a document, and how
// the automation platform (the generic MCP server that lists, matches and books test environments) is started and called as a
// member's Circle calls it. When one of those interfaces changes, change it here and leave the assertions alone.
// The platform's module is loaded when a test needs it, not when this file loads: a commit that does not have it (main) still loads
// and type-checks every test file, and only the tests that need the platform fail, each by itself, saying the component is missing.
// Every name, address and text is invented; nothing outside the machine is reached.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { json, notFound, startStub, type StubServer } from '../../../hub/connectors/testing/api.ts';
import type { TestUser } from '../../../hub/server/testing-real.ts';
import type { TemporaryPostgres } from '../../../hub/testing/postgres.ts';
import type { McpClient } from '../../acceptance/support/mcp.ts';
import { openStory, type CommandRun, type StoryHub } from './story-hub.ts';

// ---------------------------------------------------------------- finding and reading the skill

/** The pack id the Hub gives its own documentation skill. */
export const HUB_DOC = 'hub-doc';

export interface ListedSkill {
  id: string;
  kind: string;
  title: string;
  description: string;
}

/** How a member's Circle finds the skill: the list of the workflows and skills it may use. Null when the list does not show it. */
export async function findHubDoc(circle: McpClient): Promise<ListedSkill | null> {
  const listed = await circle.call('list_task_packs', { pack_id: HUB_DOC });
  const row = listed.out.packs.find((pack) => pack.id === HUB_DOC);
  return row === undefined ? null : { id: row.id, kind: row.kind, title: row.title, description: row.description };
}

/** One file of the skill as get_nodes gives it (the entry file, SKILL.md, when no name is given). */
export async function readDocFile(circle: McpClient, file?: string): Promise<{ ok: boolean; text: string }> {
  const answer = await circle.call('get_nodes', { pack: HUB_DOC, ...(file === undefined ? {} : { file }) });
  const text = answer.out.skill_file?.text;
  return answer.isError || typeof text !== 'string' ? { ok: false, text: answer.text } : { ok: true, text };
}

export interface HubDoc {
  listed: ListedSkill;
  /** SKILL.md: what Circle loads first. */
  entry: string;
  /** The reference documents the entry names, by path. */
  files: Record<string, string>;
  /** Paths the entry names that get_nodes could not read. */
  unreadable: string[];
  /** The entry and every reference document, as one text. */
  all: string;
}

/** What a Circle loads: the listing, the entry text, and every reference document the entry names (a path like references/x.md). */
export async function loadHubDoc(circle: McpClient): Promise<HubDoc> {
  const listed = await findHubDoc(circle);
  if (listed === null) throw new Error('成员的 list_task_packs 里没有 Hub 自带的文档技能（' + HUB_DOC + '）');
  const entry = await readDocFile(circle);
  if (!entry.ok) throw new Error('读不到文档技能的说明（SKILL.md）：' + entry.text);
  const files: Record<string, string> = {};
  const unreadable: string[] = [];
  for (const path of new Set(entry.text.match(/references\/[A-Za-z0-9._-]+\.md/g) ?? [])) {
    const read = await readDocFile(circle, path);
    if (read.ok) files[path] = read.text;
    else unreadable.push(path);
  }
  return { listed, entry: entry.text, files, unreadable, all: [entry.text, ...Object.values(files)].join('\n\n') };
}

// ---------------------------------------------------------------- reading a markdown text

const HEADING = /^(#{1,6})\s/;

/** The parts of a text that sit under a heading matching the pattern: from the heading line to the next heading of the same or a higher level. */
export function sectionsUnder(markdown: string, heading: RegExp): string[] {
  const lines = markdown.split('\n');
  const levels: Array<number | null> = [];
  let fenced = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      levels.push(null);
    } else levels.push(fenced ? null : (HEADING.exec(line)?.[1].length ?? null));
  }
  const found: string[] = [];
  lines.forEach((line, at) => {
    const level = levels[at];
    if (level === null || !heading.test(line)) return;
    let end = at + 1;
    while (end < lines.length) {
      const next = levels[end];
      if (next !== null && next <= level) break;
      end += 1;
    }
    found.push(lines.slice(at, end).join('\n'));
  });
  return found;
}

/** The fenced code blocks of a text, with the language written after the opening fence. */
export function fencedBlocks(markdown: string): Array<{ lang: string; text: string }> {
  const fence = '```';
  const pattern = new RegExp('^[ \\t]*' + fence + '([\\w-]*)[ \\t]*\\n([\\s\\S]*?)\\n[ \\t]*' + fence + '[ \\t]*$', 'gm');
  return [...markdown.matchAll(pattern)].map((block) => ({ lang: block[1], text: block[2] }));
}

/** The words of one shell line: single and double quotes group, nothing is expanded. */
export function wordsOf(line: string): string[] {
  const out: string[] = [];
  let current = '';
  let quote: string | null = null;
  let started = false;
  for (const char of line) {
    if (quote !== null) {
      if (char === quote) quote = null;
      else current += char;
    } else if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started || current !== '') out.push(current);
      current = '';
      started = false;
    } else current += char;
  }
  if (started || current !== '') out.push(current);
  return out;
}

/** The commands of a block: continuation lines joined, comments and empty lines dropped. */
function shellLines(block: string): string[] {
  const out: string[] = [];
  let pending = '';
  for (const raw of block.split('\n')) {
    const line = raw.trim();
    if (pending === '' && (line === '' || line.startsWith('#'))) continue;
    if (line.endsWith('\\')) {
      pending += line.slice(0, -1).trim() + ' ';
      continue;
    }
    out.push((pending + line).trim());
    pending = '';
  }
  if (pending !== '') out.push(pending.trim());
  return out;
}

// ---------------------------------------------------------------- commands as a document prints them

/** One command taken out of a document. */
export interface Documented {
  /** The line as printed. */
  text: string;
  /** The words of the command itself: circle-hub or node first. */
  words: string[];
  /** What the line pipes in with printf (a secret value), or null. */
  stdin: string | null;
}

function documentedLine(line: string): Documented | null {
  const piped = /^printf\s+'%s\\n'\s+('[^']*'|"[^"]*")\s*\|\s*(.+)$/.exec(line);
  const command = piped === null ? line : piped[2];
  const words = wordsOf(command);
  if (words[0] !== 'circle-hub' && words[0] !== 'node') return null;
  return { text: line, words, stdin: piped === null ? null : piped[1].slice(1, -1) };
}

/** The circle-hub and node commands of one code block, in the order printed. */
export function commandsOfBlock(block: string): Documented[] {
  return shellLines(block).flatMap((line) => documentedLine(line) ?? []);
}

/** Every circle-hub and node command of the fenced code blocks of a text, in the order printed. */
export function documentedCommands(markdown: string): Documented[] {
  return fencedBlocks(markdown).flatMap((block) => commandsOfBlock(block.text));
}

/** Every command written in backticks inside the running text (a table cell, a list item). */
export function inlineCommands(markdown: string): Documented[] {
  return [...markdown.matchAll(/`(circle-hub [^`]+)`/g)].flatMap((found) => documentedLine(found[1].trim()) ?? []);
}

/** The words before the first optional part written in square brackets: the part of a documented command that is not optional. */
export function requiredWords(words: readonly string[]): string[] {
  const optional = words.findIndex((word) => word.startsWith('['));
  return optional < 0 ? [...words] : words.slice(0, optional);
}

/** The words with a flag's value replaced (the flag is kept where the document has it). */
export function withOption(words: readonly string[], flag: string, value: string): string[] {
  const at = words.indexOf(flag);
  if (at < 0 || at + 1 >= words.length) return [...words];
  return [...words.slice(0, at + 1), value, ...words.slice(at + 2)];
}

/** The words with the address of every --origin <role>=<address> replaced by the address the reader's own system has. */
export function withAddress(words: readonly string[], addresses: string | Record<string, string>): string[] {
  const out = [...words];
  words.forEach((word, at) => {
    const role = at > 0 && words[at - 1] === '--origin' ? word.slice(0, word.indexOf('=')) : null;
    if (role !== null) out[at] = role + '=' + (typeof addresses === 'string' ? addresses : (addresses[role] ?? word.slice(word.indexOf('=') + 1)));
  });
  return out;
}

/** The words with every relative pack path (packs/...) made absolute below the folder the developer works in. */
export function below(root: string, words: readonly string[]): string[] {
  return words.map((word) => (word.startsWith('packs/') ? join(root, word) : word));
}

function runNode(args: readonly string[], cwd: string | undefined): Promise<CommandRun> {
  return new Promise((resolve) => {
    execFile(process.execPath, [...args], { cwd, timeout: 60_000 }, (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : 1;
      const lines = (text: string): string[] => text.split('\n').filter((line) => line !== '');
      resolve({ code, stdout: lines(stdout), stderr: lines(stderr), text: [stdout, stderr].join('\n').trim() });
    });
  });
}

/** Runs one documented command as the document prints it (or with the words a test changed): circle-hub as the administrator, node in a folder. */
export async function runDocumented(story: StoryHub, command: Documented, options: { words?: readonly string[]; stdin?: string; cwd?: string } = {}): Promise<CommandRun> {
  const words = options.words ?? command.words;
  const stdin = options.stdin ?? command.stdin;
  if (words[0] === 'node') return runNode(words.slice(1), options.cwd);
  if (words[0] !== 'circle-hub') throw new Error('故事测试不会执行 ' + words[0]);
  const named = words[words.indexOf('--name') + 1];
  const secrets = stdin !== null && words.includes('--name') && named !== undefined ? { [named]: stdin } : {};
  return story.circleHub(words.slice(1), { secrets });
}

// ---------------------------------------------------------------- the system adapter of the reference

/** The example adapter a reference document prints: its pack.json and its system.json. */
export interface AdapterExample {
  /** The reference document that holds the example. */
  file: string;
  id: string;
  kind: string;
  manifest: Record<string, unknown>;
  manifestText: string;
  system: { roles: Array<{ name: string }>; routes: Array<{ path: string; method: string }>; reads: Array<{ name: string; external: string }> };
  systemText: string;
}

/** Takes the example out of the reference text as printed: the one document with a pack.json (kind system) and a system.json block. */
export function adapterExample(doc: HubDoc): AdapterExample {
  for (const [file, text] of Object.entries(doc.files)) {
    const blocks = fencedBlocks(text)
      .filter((block) => block.lang === 'json')
      .flatMap((block) => {
        try {
          return [{ text: block.text, value: JSON.parse(block.text) as Record<string, unknown> }];
        } catch {
          return [];
        }
      });
    const manifest = blocks.find((block) => block.value.schema === 'pack@1' && block.value.kind === 'system');
    const system = blocks.find((block) => block.value.schema === 'system@1');
    if (manifest === undefined || system === undefined) continue;
    return {
      file,
      id: String(manifest.value.id),
      kind: String(manifest.value.kind),
      manifest: manifest.value,
      manifestText: manifest.text,
      system: system.value as AdapterExample['system'],
      systemText: system.text,
    };
  }
  throw new Error('文档技能的参考文档里没有系统接入的例子（要有 pack.json 和 system.json 两段）');
}

/** The folder a developer works in: the example written where the reference puts it (packs/<kind>/<id>), nothing else in it. */
export interface Development {
  root: string;
  dir: string;
  remove(): Promise<void>;
}

export async function writeDevelopment(example: AdapterExample): Promise<Development> {
  const root = await mkdtemp(join(tmpdir(), 'circle-hub-story-dev-'));
  const dir = join(root, 'packs', example.kind, example.id);
  await mkdir(dir, { recursive: true });
  const text = (value: string): string => (value.endsWith('\n') ? value : value + '\n');
  await writeFile(join(dir, 'pack.json'), text(example.manifestText));
  await writeFile(join(dir, 'system.json'), text(example.systemText));
  return { root, dir, remove: () => rm(root, { recursive: true, force: true }) };
}

/**
 * What the reference says the signing step writes into pack.json: the path, SHA-256 and size of every pack file. The step itself
 * is a command of the reference and has its own test; the tests that go on after it use this, so that one missing tool does not hide
 * what comes next.
 */
export async function signFiles(dir: string): Promise<void> {
  const manifest = JSON.parse(await readFile(join(dir, 'pack.json'), 'utf8')) as Record<string, unknown>;
  const names = (await readdir(dir)).filter((name) => name !== 'pack.json' && name !== 'README.md' && name !== 'api.ts' && !name.endsWith('.test.ts')).sort();
  const files = await Promise.all(
    names.map(async (path) => {
      const bytes = await readFile(join(dir, path));
      return { path, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.byteLength };
    }),
  );
  await writeFile(join(dir, 'pack.json'), JSON.stringify({ ...manifest, files }, null, 2) + '\n');
}

/**
 * The company's own data system of the example: a loopback system that answers the one read the example's route declares
 * (its method and path, with the entry number put in), and nothing else. Content invented.
 */
export async function startCompanySystem(example: AdapterExample, key: string, content: Record<string, unknown>): Promise<StubServer> {
  const route = example.system.routes[0];
  const path = route.path.replace(/\{[^}]+\}/, key);
  return startStub((request) => (request.method === route.method && request.path === path ? json(content) : notFound()));
}

/** The paths pack.json lists. */
export async function manifestPaths(dir: string): Promise<string[]> {
  const manifest = JSON.parse(await readFile(join(dir, 'pack.json'), 'utf8')) as { files?: Array<{ path: string }> };
  return (manifest.files ?? []).map((file) => file.path);
}

/** What the example's one read gives back: the text of an entry of the company's own data system. */
export const ENTRY_TEXT = '合成正文：代理的并发连接数上限是 4096';

/**
 * What the person who develops the adapter has in front of him: a Hub, a member who loads the skill, the example taken out of the
 * reference, the folder he works in, and the company's own data system the adapter is for (a loopback system).
 */
export interface Adapter {
  story: StoryHub;
  member: TestUser;
  doc: HubDoc;
  example: AdapterExample;
  /** The commands of the reference document the example is in. */
  commands: Documented[];
  dev: Development;
  /** The entry number the reference reads with its resource read command. */
  key: string;
  company: StubServer;
}

export async function openAdapter(t: { after(fn: () => Promise<void>): void }, postgres: TemporaryPostgres): Promise<Adapter> {
  const { story } = await openStory(t, { postgres });
  const member = await story.member('synthetic-member-a', ['source-read']);
  const doc = await loadHubDoc(await story.mcp(member));
  const example = adapterExample(doc);
  const commands = documentedCommands(doc.files[example.file]);
  const read = commands.find((command) => /^circle-hub resource read\b/.test(command.text));
  if (read === undefined || read.words[4] === undefined) throw new Error('文档里没有 resource read 的命令，不知道读哪一条');
  const key = read.words[4];
  const dev = await writeDevelopment(example);
  t.after(() => dev.remove());
  const company = await startCompanySystem(example, key, { id: key, title: '合成知识条目', body: ENTRY_TEXT });
  t.after(() => company.close());
  return { story, member, doc, example, commands, dev, key, company };
}

/** The command of the reference that matches; a reference without it fails the test that asks. */
export function documented(adapter: Pick<Adapter, 'commands'>, pattern: RegExp): Documented {
  const found = adapter.commands.find((command) => pattern.test(command.text));
  if (found === undefined) throw new Error('文档里没有这条命令：' + String(pattern));
  return found;
}

/** Signs the example (what the reference says its tool writes) and publishes it with the reference's own pack publish command. */
export async function installAdapter(adapter: Adapter): Promise<void> {
  await signFiles(adapter.dev.dir);
  const publish = documented(adapter, /^circle-hub pack publish\b(?!.*--dry-run)/);
  const done = await runDocumented(adapter.story, publish, { words: below(adapter.dev.root, publish.words) });
  if (done.code !== 0) throw new Error('装不上例子：' + done.text);
}

/**
 * The reference's resource add command with the address of the company's own system put in (or another address), and, when asked,
 * another environment. Without options it is the command exactly as the reference prints it, but for the address.
 */
export async function connectAdapter(adapter: Adapter, options: { origin?: string; environment?: string } = {}): Promise<{ add: Documented; words: string[]; run: CommandRun; name: string }> {
  const add = documented(adapter, /^circle-hub resource add\b/);
  let words = withAddress(add.words, options.origin ?? adapter.company.origin);
  if (options.environment !== undefined) words = withOption(words, '--environment', options.environment);
  const run = await runDocumented(adapter.story, add, { words });
  return { add, words, run, name: words[words.indexOf('--name') + 1] ?? '' };
}

// ---------------------------------------------------------------- a member reads an item of a connected system

export interface ReadThrough {
  /** The workflow input that accepts this kind of item, as list_task_packs shows it; null when none does. */
  slot: { pack: string; slot: string } | null;
  isError: boolean;
  /** What Circle is told: the answer's text and the message and next step of every error. */
  said: string;
  /** The text of the originals the run bound. */
  content: string;
}

/**
 * How a member's Circle reads one item of an external system by its identity: it finds, in list_task_packs, the workflow whose
 * input accepts that kind of item, starts it with the identity, and reads the originals the run bound with get_nodes.
 */
export async function readThroughCircle(story: StoryHub, user: Pick<TestUser, 'token'>, external: string): Promise<ReadThrough> {
  const circle = await story.mcp(user);
  const first = external.indexOf(':');
  const type = external.slice(0, external.indexOf(':', first + 1));
  const listed = await circle.call('list_task_packs', {});
  const found = listed.out.packs.flatMap((pack) => pack.inputs.filter((input) => input.accepts.includes(type)).map((input) => ({ pack: pack.id, slot: input.slot })));
  if (found.length === 0) {
    return { slot: null, isError: true, said: 'list_task_packs 里没有任何工作流的输入接受 ' + type + ' 这类外部对象', content: '' };
  }
  const slot = found[0];
  const answer = await circle.call('start_run', { pack: slot.pack, inputs: { [slot.slot]: { external } } });
  const said = [answer.text, ...answer.out.errors.flatMap((error) => [error.message, error.fix ?? ''])].join('\n');
  const parts: string[] = [];
  for (const source of answer.out.run?.sources ?? []) {
    const read = await circle.call('get_nodes', { reference: source.reference });
    parts.push(read.text);
  }
  return { slot, isError: answer.isError, said, content: parts.join('\n') };
}

// ---------------------------------------------------------------- the automation platform

/** Who a call of a member's Circle says it is from: the platform's tools take this as an argument (caller). */
export interface PlatformIdentity {
  user_id: string;
  display_name: string;
  teams: string[];
  is_admin: boolean;
}

export const memberIdentity = (name: string): PlatformIdentity => ({ user_id: 'usr_story_' + name, display_name: name, teams: [], is_admin: false });

export interface PlatformAnswer {
  isError: boolean;
  /** The text and every string of the structured answer: what a model reads. */
  said: string;
  data: Record<string, unknown>;
}

export interface Platform {
  /**
   * One call of a member's Circle to the platform, which it knows as an ordinary MCP server entry. `via` is whose Circle sends the call
   * (as itself by default): the call goes out with the credential of `via`, and that credential is what tells the platform who calls.
   * When `as` is somebody else, his identity is also written into the tool's caller argument: a member naming another one.
   */
  call(as: PlatformIdentity, tool: string, args?: Record<string, unknown>, via?: PlatformIdentity): Promise<PlatformAnswer>;
  close(): Promise<void>;
}

function stringsIn(value: unknown, into: string[] = []): string[] {
  if (typeof value === 'string') into.push(value);
  else if (Array.isArray(value)) for (const item of value) stringsIn(item, into);
  else if (value !== null && typeof value === 'object') for (const item of Object.values(value)) stringsIn(item, into);
  return into;
}

/**
 * What the tests use of the platform's module (packs/system/automation-platform/api.ts), written out here as plain types. The module is
 * loaded when a test needs it and not before: the commit these tests are written on (main) does not have it, and the other tests of a file
 * must load and run there as before; the tests that need it fail by themselves, with a message that says the component is missing.
 */
interface PlatformModule {
  AutomationPlatformStore: new () => unknown;
  startAutomationPlatformHttp(options: { store: unknown; resolveCaller?: (token: string) => PlatformIdentity | null }): Promise<{ mcpUrl: string; close(): Promise<void> }>;
  connectAutomationPlatformMcpClient(options: { mcpUrl: string; token?: string }): Promise<{
    listTools(): Promise<{ tools: Array<{ name: string }> }>;
    call(name: string, args?: Record<string, unknown>): Promise<unknown>;
    close(): Promise<void>;
  }>;
}

const PLATFORM_PATH = ['..', '..', '..', 'packs', 'system', 'automation-platform', 'api.ts'].join('/');

async function platformModule(): Promise<PlatformModule> {
  const url = new URL(PLATFORM_PATH, import.meta.url);
  const present = await stat(url).then((info) => info.isFile(), () => false);
  if (!present) throw new Error('这个提交上没有自动化环境管理组件（packs/system/automation-platform）');
  return (await import(url.href)) as PlatformModule;
}

/** The raw result of one tool call of the platform, as the MCP client gives it. */
interface RawResult {
  isError?: boolean;
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
}

/** The member whose Circle only looks at what the platform lists. */
const LOOKING: PlatformIdentity = { user_id: 'usr_story_looking', display_name: 'looking', teams: [], is_admin: false };

async function openPlatform(): Promise<{
  call(via: PlatformIdentity, tool: string, args: Record<string, unknown>): Promise<RawResult>;
  tools(): Promise<string[]>;
  close(): Promise<void>;
}> {
  const platform = await platformModule();
  // The scene's directory of members: the credential of each and who it stands for. The platform asks it on every request.
  const directory = new Map<string, PlatformIdentity>();
  const credentialOf = (who: PlatformIdentity): string => 'synthetic-member-token-' + who.user_id;
  const server = await platform.startAutomationPlatformHttp({ store: new platform.AutomationPlatformStore(), resolveCaller: (token) => directory.get(token) ?? null });
  type Connected = Awaited<ReturnType<PlatformModule['connectAutomationPlatformMcpClient']>>;
  const clients = new Map<string, Promise<Connected>>();
  const clientOf = (who: PlatformIdentity): Promise<Connected> => {
    const token = credentialOf(who);
    directory.set(token, who);
    let found = clients.get(token);
    if (found === undefined) clients.set(token, (found = platform.connectAutomationPlatformMcpClient({ mcpUrl: server.mcpUrl, token })));
    return found;
  };
  return {
    call: async (via, tool, args) => (await (await clientOf(via)).call(tool, args)) as RawResult,
    tools: async () => (await (await clientOf(LOOKING)).listTools()).tools.map((tool) => tool.name),
    close: async () => {
      for (const client of clients.values()) await client.then((open) => open.close()).catch(() => undefined);
      await server.close();
    },
  };
}

/** The generic automation platform on a loopback port, with an empty store: its own exported start function. */
export async function startPlatform(): Promise<Platform> {
  const open = await openPlatform();
  return {
    async call(as, tool, args = {}, via = as) {
      const result = await open.call(via, tool, { ...(as === via ? {} : { caller: as }), ...args });
      const data = result.structuredContent ?? {};
      const text = (result.content ?? []).map((block) => block.text ?? '').join('\n');
      return { isError: result.isError === true, said: [text, ...stringsIn(data)].join('\n'), data };
    },
    close: open.close,
  };
}

/** The tools the platform lists, as an MCP client sees them. */
export async function platformTools(): Promise<string[]> {
  const open = await openPlatform();
  try {
    return await open.tools();
  } finally {
    await open.close();
  }
}

/** An environment the way the platform takes it: one device for every unit asked for, with invented addresses of the documentation range. */
export function environmentOf(bedId: string, devices: ReadonlyArray<{ role: string; count: number }>) {
  let last = 20;
  return {
    schema: 'automation-bed-inventory@1',
    bed_id: bedId,
    jump_host: '192.0.2.10',
    gateway_endpoint: 'http://192.0.2.10:8080',
    devices: devices.flatMap(({ role, count }) =>
      Array.from({ length: count }, (_, index) => {
        last += 1;
        return { name: role + '-' + (index + 1), role, model: 'synthetic-model', management_ip: '192.0.2.' + last, interfaces: ['192.0.2.' + last + '/26'], installed_build: 'synthetic-build-1', dispatch_target: role === 'load-balancer', health: 'healthy' };
      }),
    ),
    capabilities: { labels: {}, licenses: [] },
    reserved_ips: [],
  };
}

/** Which of the cases an answer calls compilable and which not: the ids found under the keys that say so. */
export function verdictOf(data: unknown, ids: readonly string[]): { can: string[]; cannot: string[] } {
  const can = new Set<string>();
  const cannot = new Set<string>();
  const walk = (value: unknown, key: string): void => {
    if (typeof value === 'string') {
      if (!ids.includes(value)) return;
      if (/block|cannot|unable|uncompil|无法|不能|编不了/i.test(key)) cannot.add(value);
      else if (/compil|可编|能编/i.test(key)) can.add(value);
    } else if (Array.isArray(value)) for (const item of value) walk(item, key);
    else if (value !== null && typeof value === 'object') for (const [name, item] of Object.entries(value)) walk(item, name);
  };
  walk(data, '');
  return { can: [...can].sort(), cannot: [...cannot].sort() };
}

// ---------------------------------------------------------------- environments and original cases that name a device model

/**
 * An environment the way the platform takes it, where every kind of device has the model its devices show: one device for every unit
 * asked for, with invented addresses of the documentation range. Like environmentOf, but the model is given for each kind.
 */
export function environmentWithModels(bedId: string, devices: ReadonlyArray<{ role: string; count: number; model: string }>) {
  const base = environmentOf(
    bedId,
    devices.map(({ role, count }) => ({ role, count })),
  );
  const models = devices.flatMap(({ role, count, model }) => Array.from({ length: count }, () => ({ role, model })));
  return { ...base, devices: base.devices.map((device, at) => ({ ...device, model: models[at]!.model })) };
}

/** One original case and what it needs of an environment: how many devices of each kind and, where the case names one, the model of a kind. */
export interface ModelCase {
  autoid: string;
  devices?: Record<string, number>;
  models?: Record<string, string>;
}

/**
 * The need of one original case as the platform takes it (bed/match, case_requirements). The platform reads a model written in two ways:
 * as a model for a kind of device that is also counted in devices ('per-kind'), or as a list of kind, model and count ('list').
 */
export function caseNeeding(one: ModelCase, form: 'per-kind' | 'list' = 'per-kind'): Record<string, unknown> {
  if (form === 'per-kind') return { autoid: one.autoid, devices: one.devices ?? {}, ...(one.models === undefined ? {} : { models: one.models }) };
  const plain = Object.fromEntries(Object.entries(one.devices ?? {}).filter(([role]) => one.models?.[role] === undefined));
  const named = Object.entries(one.models ?? {}).map(([role, model]) => ({ role, model, count: one.devices?.[role] ?? 1 }));
  return { autoid: one.autoid, devices: plain, ...(named.length === 0 ? {} : { device_models: named }) };
}
