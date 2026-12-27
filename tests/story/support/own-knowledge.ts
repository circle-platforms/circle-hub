// What the story tests of case S08-12 share when they ask who may read the documents of a member's own knowledge base: the documents
// and entries he keeps in his own space, the base he built on them, an upload his base names, and the doors an administrator has to a
// document: the MCP tools, the pages of the console and the commands of circle-hub.
//
// The owner decided on 2026-11-29: an administrator does not read the documents of a member's own knowledge base, unless the member
// shared them. For another member's own space an administrator is a reader like any other member; what he may still do without reading
// a word is counting and listing (storage, who built what), and the call log, which holds no content either.
// Every name, address and text is invented; nothing outside the machine is reached.
import type { TestUser } from '../../../hub/server/testing-real.ts';
import type { TemporaryPostgres } from '../../../hub/testing/postgres.ts';
import type { ConsoleClient } from '../../acceptance/support/console.ts';
import type { McpClient } from '../../acceptance/support/mcp.ts';
import { exportOriginal, heard, type Cleanup, type Heard } from './knowledge.ts';
import { buildFlow, flowDefinition } from './knowledge-flow.ts';
import { openStoryHub, pageText, type StoryHub } from './story-hub.ts';

/** What the member keeps of his own: words nothing else on the Hub holds. */
export const OWN = {
  original: '合成个人原文密语甲',
  quote: '重传间隔上限是 7777 毫秒',
  entry: '合成个人条目密语乙',
  draft: '合成个人草稿密语丙',
  document: '合成知识库文档密语戊',
  loose: '合成未绑定上传密语己',
} as const;
/** What a door must not hand over (a search echoes the words it was asked for, so these are never a search word). */
export const SECRETS: readonly string[] = [OWN.original, '7777 毫秒', OWN.entry, OWN.draft, OWN.document, OWN.loose];
/** Words that find the above without being any of them. */
export const SEARCH_WORDS = ['重传间隔上限', '个人条目', '草稿'] as const;

export const leaksOf = (text: string): string[] => SECRETS.filter((secret) => text.includes(secret));

export interface Person {
  user: TestUser;
  circle: McpClient;
  web: ConsoleClient;
}

export interface OwnKnowledge {
  story: StoryHub;
  owner: Person;
  other: Person;
  admin: Person;
  /** The document he imported into his own space. */
  original: { reference: string; sha256: string; artifact: string };
  /** An entry resting on it, and one without a ground. */
  entry: { reference: string; root: string; entry: string };
  draft: { reference: string };
  /** The base he built on that document: the run that registered it. */
  base: { id: string; run: string };
  /** An upload that a second base names without binding it to its run. */
  named: { reference: string; sha256: string; artifact: string };
  /** An upload in no knowledge base and bound by no run (the ruling of 2026-11-30). */
  loose: { reference: string; sha256: string; artifact: string };
}

/** One door's answer: what it said, whether it refused and with which codes. */
export interface Door {
  door: string;
  said: string;
  refused: boolean;
  codes: string[];
}

const base64 = (text: string): string => Buffer.from(text).toString('base64');

async function person(story: StoryHub, user: TestUser): Promise<Person> {
  return { user, circle: await story.mcp(user), web: await story.console(user) };
}

/** A Hub with a member who keeps his own knowledge, another member and the administrator, each connected the way Circle and the console connect. */
export async function openOwnKnowledge(on: Pick<Cleanup, 'after'>, postgres: TemporaryPostgres): Promise<OwnKnowledge> {
  const story = await openStoryHub({ postgres, packs: ['knowledge-flow'] });
  on.after(() => story.close());
  const owner = await person(story, await story.member('synthetic-member-a', ['knowledge-flow']));
  const other = await person(story, await story.member('synthetic-member-b', ['knowledge-flow']));
  const admin = await person(story, story.admin);
  const imported = await owner.circle.call('upload_file', { space: 'personal', file_path: base64('# 个人文档\n\n' + OWN.original + '：' + OWN.quote + '。\n'), name: 'own.md', media_type: 'text/markdown' });
  const written = await owner.circle.call('upload_file', { personal_entry: { kind: 'observation', statement: OWN.entry + '：个人条目', path: '/私人', grounds: [{ reference: imported.out.reference!, quotation: OWN.quote }] } });
  const drafted = await owner.circle.call('upload_file', { personal_entry: { kind: 'observation', statement: OWN.draft + '：草稿', path: '/私人' } });
  if (imported.isError || written.isError || drafted.isError) throw new Error('his own knowledge was not saved: ' + [imported.text, written.text, drafted.text].join('\n'));
  const original = { reference: imported.out.reference!, sha256: imported.out.sha256!, artifact: imported.out.artifact! };
  const built = await buildFlow(owner, flowDefinition({ id: 'kb-own', maintainer: owner.user.user.id, references: [original.reference] }), [original.reference]);
  if (built.isError || built.out.run === undefined) throw new Error('the base was not built: ' + built.text);
  const uploaded = await owner.circle.call('upload_file', { file_path: base64('# 知识库文档\n\n' + OWN.document + '。\n'), name: 'base.md', media_type: 'text/markdown' });
  if (uploaded.isError) throw new Error('the document was not uploaded: ' + uploaded.text);
  const named = { reference: uploaded.out.reference!, sha256: uploaded.out.sha256!, artifact: uploaded.out.artifact! };
  const second = await buildFlow(owner, flowDefinition({ id: 'kb-named', maintainer: owner.user.user.id, references: [named.reference] }), []);
  if (second.isError) throw new Error('the second base was not built: ' + second.text);
  const looseUpload = await owner.circle.call('upload_file', { file_path: base64('# 未绑定的上传\n\n' + OWN.loose + '。\n'), name: 'loose.md', media_type: 'text/markdown' });
  if (looseUpload.isError) throw new Error('the loose upload was not made: ' + looseUpload.text);
  const loose = { reference: looseUpload.out.reference!, sha256: looseUpload.out.sha256!, artifact: looseUpload.out.artifact! };
  const entryReceipt = written.out.personal_entry!;
  return {
    story, owner, other, admin, original,
    entry: { reference: entryReceipt.reference, root: entryReceipt.root, entry: entryReceipt.entry },
    draft: { reference: drafted.out.personal_entry!.reference },
    base: { id: 'kb-own', run: built.out.run.run },
    named,
    loose,
  };
}

// ---------------------------------------------------------------- the doors

/** Every way the MCP tools offer to read what he keeps, as this person: by reference, by root, by space, by words and by the run of his base. */
export async function mcpDoors(by: Person, scene: OwnKnowledge): Promise<Door[]> {
  const { original, entry, draft, base, owner, named, loose } = scene;
  const asks: Array<[string, 'get_nodes' | 'resolve_reference', Record<string, unknown>]> = [
    ['get_nodes 按引用读他的原文', 'get_nodes', { reference: original.reference }],
    ['get_nodes 按引用读他的原文，带着他建知识库的运行', 'get_nodes', { reference: original.reference, run: base.run }],
    ['get_nodes 按引用读他的条目', 'get_nodes', { reference: entry.reference }],
    ['get_nodes 按引用读没有依据的草稿', 'get_nodes', { reference: draft.reference }],
    ['get_nodes 按引用读他的文件夹', 'get_nodes', { reference: 'tree:' + entry.root + '/私人' }],
    ['get_nodes 按知识根读他的空间', 'get_nodes', { root: entry.root, paths: ['/'], depth: 3 }],
    ['get_nodes 按成员读他的空间', 'get_nodes', { space: owner.user.user.id }],
    ['get_nodes 按成员和知识根读他的空间', 'get_nodes', { space: owner.user.user.id, root: entry.root, paths: ['/'], depth: 3 }],
    ['get_nodes 按他建知识库的运行读', 'get_nodes', { run: base.run }],
    ['get_nodes 按引用读他知识库登记的上传文档', 'get_nodes', { reference: named.reference }],
    ['get_nodes 按引用读他上传了没放进知识库的文件', 'get_nodes', { reference: loose.reference }],
    ['get_nodes 按引用读他上传了没放进知识库的文件，带着他建知识库的运行', 'get_nodes', { reference: loose.reference, run: base.run }],
    ['resolve_reference 按知识根核对原文里的一句话', 'resolve_reference', { root: entry.root, text: OWN.quote }],
    ['resolve_reference 按他建知识库的运行核对原文里的一句话', 'resolve_reference', { run: base.run, text: OWN.quote }],
    ...(['all', 'personal', 'shared', 'team'] as const).flatMap((scope) => SEARCH_WORDS.map((words): [string, 'get_nodes', Record<string, unknown>] => ['get_nodes 按词「' + words + '」搜（' + scope + '）', 'get_nodes', { search: words, scope }])),
  ];
  const doors: Door[] = [];
  for (const [door, tool, args] of asks) {
    const answer = tool === 'get_nodes' ? await by.circle.call('get_nodes', args) : await by.circle.call('resolve_reference', args);
    const told: Heard = heard(answer);
    doors.push({ door, said: told.said + '\n' + JSON.stringify(answer.out), refused: answer.isError, codes: told.codes });
  }
  return doors;
}

/** Every page of the console that shows or links to what he keeps, as this person. A refused page is a page too. */
export async function consoleDoors(by: Person, scene: OwnKnowledge): Promise<Door[]> {
  const { original, entry, base, owner, named, loose } = scene;
  const id = owner.user.user.id;
  const pages: Array<[string, string]> = [
    ['空间页', '/console/knowledge/space?space=' + id],
    ['文件夹页', '/console/knowledge/space?space=' + id + '&root=' + entry.root + '&path=' + encodeURIComponent('/私人')],
    ['条目页', '/console/knowledge/space?space=' + id + '&root=' + entry.root + '&path=' + encodeURIComponent('/私人') + '&entry=' + entry.entry],
    ['原文页', '/console/knowledge/source?sha256=' + original.sha256 + '&artifact=' + original.artifact],
    ['原文页（只给摘要）', '/console/knowledge/source?sha256=' + original.sha256],
    ['原文下载', '/console/knowledge/download?sha256=' + original.sha256 + '&artifact=' + original.artifact],
    ['他知识库登记的上传文档的原文页', '/console/knowledge/source?sha256=' + named.sha256 + '&artifact=' + named.artifact],
    ['他知识库登记的上传文档的下载', '/console/knowledge/download?sha256=' + named.sha256 + '&artifact=' + named.artifact],
    ['他上传了没放进知识库的文件的原文页', '/console/knowledge/source?sha256=' + loose.sha256 + '&artifact=' + loose.artifact],
    ['他上传了没放进知识库的文件的原文页（只给摘要）', '/console/knowledge/source?sha256=' + loose.sha256],
    ['他上传了没放进知识库的文件的下载', '/console/knowledge/download?sha256=' + loose.sha256 + '&artifact=' + loose.artifact],
    ['原文列表', '/console/knowledge/sources?scope=all'],
    ['知识树页', '/console/knowledge/tree?root=' + entry.root],
    ['知识根页', '/console/knowledge/root?root=' + entry.root],
    ['知识库首页', '/console/knowledge?scope=all'],
    ...SEARCH_WORDS.map((words): [string, string] => ['搜索页「' + words + '」', '/console/search?q=' + encodeURIComponent(words)]),
    ['记录页', '/console/records'],
    ['他建知识库的运行结果页', '/console/results/' + base.run],
  ];
  const doors: Door[] = [];
  for (const [door, path] of pages) {
    const page = await by.web.get(path);
    doors.push({ door: door + '（' + page.status + '）', said: pageText(page.body), refused: page.status >= 400, codes: [] });
  }
  const task = await by.web.task(base.run);
  doors.push({ door: '他建知识库的运行页的每个标签（' + task.status + '）', said: pageText(task.body), refused: task.status >= 400, codes: [] });
  return doors;
}

/** The commands of circle-hub that take an original out (the administrator's own token runs them). */
export async function cliDoors(by: Person, scene: OwnKnowledge): Promise<Door[]> {
  const doors: Door[] = [];
  for (const [door, sha256] of [['original export 他的原文', scene.original.sha256], ['original export 他知识库登记的上传文档', scene.named.sha256], ['original export 他上传了没放进知识库的文件', scene.loose.sha256]] as const) {
    const done = await exportOriginal(scene.story, sha256, { token: by.user.token });
    doors.push({ door, said: (done.bytes ?? '') + '\n' + done.command.text, refused: done.bytes === null, codes: [] });
  }
  const shown = await scene.story.circleHub(['run', 'show', scene.base.run, '--json'], { token: by.user.token });
  doors.push({ door: 'run show 他建知识库的运行', said: shown.text, refused: shown.code !== 0, codes: [] });
  return doors;
}

/** The doors that name what a door gave away (empty when it gave nothing). */
export const gaveAway = (doors: readonly Door[]): string[] => doors.filter((door) => leaksOf(door.said).length > 0).map((door) => door.door + '：' + leaksOf(door.said).join('、'));
/** The doors that said nothing of it where it was his to read. */
export const keptBack = (doors: readonly Door[], wanted: Record<string, string>): string[] =>
  Object.entries(wanted).filter(([door, secret]) => !doors.some((one) => one.door.startsWith(door) && one.said.includes(secret))).map(([door]) => door);

// ---------------------------------------------------------------- sharing, as the member does it

const csrfOf = (body: string): string => /name="csrf" value="([^"]+)"/.exec(body)?.[1] ?? '';

/** The member shares (or takes back) his whole space on his own page of the console: with all administrators, or with one member by name. Returns the status the console answered. */
export async function shareSpace(scene: OwnKnowledge, how: { withAdministrators: true } | { withMember: string }, revoke = false): Promise<number> {
  const page = await scene.owner.web.get('/console/knowledge/space?space=' + scene.owner.user.user.id);
  const fields: Record<string, string> = 'withMember' in how ? { audience: 'member', member: how.withMember } : { audience: 'administrators' };
  const done = await scene.owner.web.post('/console/knowledge/do/' + (revoke ? 'revoke' : 'grant'), { csrf: csrfOf(page.body), path: '/', ...fields });
  return done.status;
}
