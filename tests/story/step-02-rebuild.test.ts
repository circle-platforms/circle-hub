// Story step 02, the case "新版本和旧数据不兼容，要重建数据库": the database is rebuilt and the knowledge is not synced again.
// Written from the owner's target page, not from the code, and only through the doors a deployment has: the service of
// circle-hub serve, the commands of circle-hub (apply, token, knowledge, secret, reset) and the MCP tools a member's Circle calls.
//
// The owner has decided what the knowledge base is: a cache, not the data. The originals (the manual, the command tree) belong
// to the document server and the build site; the Hub keeps the copies it read, addressed by the digest of their content, outside
// the database; which originals make up a version is written in a list; the knowledge tree and the indexes are computed from the
// copies and can be computed again at any time. So after the database is rebuilt nothing has to be synced: the new database comes
// up, the Hub computes the tree again, and the member asks as before. Today the rebuild clears the knowledge tree and the
// administrator has to sync and seed again, so the tests that ask for the version after the rebuild fail.
//
// The story is told once on a data root of its own (the cluster the platform manages, the vault key under keys/): a service is
// started the way serve starts it, an administrator applies the deployment definition, makes the version answerable (today:
// syncs and seeds) and a member asks; the service is stopped, "circle-hub reset --scope all" rebuilds the database; a new
// service comes up, the administrator is created again, the same definition is applied again (the three official steps of
// docs/reset.md) and nothing is synced; the build site and the document server now refuse every request and count it; the
// member asks the same version.
//
// These tests need the PostgreSQL 18 client tools the reset's backup runs (pg_dump, pg_restore): without them they are skipped,
// and a skip is not a pass.
// Like the other story files this one has to be listed in .github/checks/test-suites.ts (NOT_RUN) until its step is delivered; the
// integrator adds it there (the file is not touched here).
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-02-rebuild.test.ts
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { productSite } from '../acceptance/support/env.ts';
import {
  LINE_MANUALS,
  TREE_COMMAND,
  administration,
  askVersionWithOwnMap,
  cleanup,
  connectTo,
  deploymentOf,
  fileDigests,
  firstAdministrator,
  lacksText,
  makeVersionAnswerableOn,
  openDataRoot,
  readOriginal,
  readWholeVersion,
  rebuildDatabase,
  rebuildSkip,
  startOutsideSystems,
  startService,
  tokenWorks,
  type Heard,
  type VersionRead,
} from './support/knowledge.ts';

const skip = await rebuildSkip();
const cleanups = cleanup();
after(async () => {
  await cleanups.closeAll();
});

const SECRET = { name: 'STORY_REBUILD_SECRET', value: 'Synthetic-Rebuild-Secret-42' } as const;

interface Rebuilt {
  /** Before the rebuild: the member's question about the version and the whole knowledge it gave. */
  firstAsk: Heard;
  firstRead: VersionRead | null;
  /** The rebuild: how the command ended and what it printed. */
  rebuild: { code: number; text: string };
  /** Whether the service of the rebuilt database still takes the token the member had before. */
  oldTokenWorks: boolean;
  /** The files of keys/ and vault/ before and after the rebuild, by path with the digest of their bytes. */
  protectedBefore: Record<string, string>;
  protectedAfter: Record<string, string>;
  /** What `circle-hub secret list` printed on the Hub of the rebuilt database. */
  secretsListed: string[];
  /** After the rebuild, nothing synced, the outside systems refusing every request: the member's question about the same version. */
  afterAsk: Heard;
  afterRead: VersionRead | null;
  /** The requests the outside systems got while the member asked, and the one the test sent itself to show the count is alive. */
  askedWhileAsking: number;
  askedByProbe: number;
  /** What the member found when he looked up, after the rebuild, each reference the answers of before had cited. */
  oldReferences: Array<{ path: string; readable: boolean }>;
}

let story: Promise<Rebuilt> | null = null;
/** The whole story, told once; a test waits for it and reads its part. */
const rebuilt = (): Promise<Rebuilt> => (story ??= tellStory());

async function tellStory(): Promise<Rebuilt> {
  const site = await productSite();
  const root = await openDataRoot(cleanups);
  const systems = await startOutsideSystems(cleanups);
  const definition = await deploymentOf(systems, ['synthetic-member-a'], join(root.scratch, 'deployment.json'));
  const protectedFiles = async (): Promise<Record<string, string>> => ({ ...(await fileDigests(join(root.layout.root, 'keys'))), ...(await fileDigests(root.layout.vault)) });

  // The Hub before: an administrator, the deployment applied, the version made answerable (today by the sync and the seeding), a secret in the vault.
  let service = await startService(root, cleanups);
  let admin = await firstAdministrator(root, 'synthetic-admin');
  let administer = administration(root, service, admin);
  const applied = await administer(['apply', definition]);
  assert.equal(applied.code, 0, 'the deployment definition was not applied:\n' + applied.text.slice(0, 800));
  await makeVersionAnswerableOn(administer, site.RELEASED, site.LINE);
  const secret = await administer(['secret', 'set', '--name', SECRET.name, '--reason', '故事测试：重建以后它还要在'], { secrets: { [SECRET.name]: SECRET.value } });
  assert.equal(secret.code, 0, 'the secret was not set:\n' + secret.text);
  const oldToken = (await administer(['token', 'issue', 'synthetic-member-a', '--raw'])).stdout[0];
  const before = await connectTo(service, oldToken);
  const firstAsk = await askVersionWithOwnMap(before, site.RELEASED);
  const firstRoot = (firstAsk.out.run as { root?: string } | undefined)?.root;
  const firstRead = firstAsk.isError || firstRoot === undefined ? null : await readWholeVersion(before, firstRoot);
  await before.close();
  const protectedBefore = await protectedFiles();

  // The rebuild: the service stops, the database is rebuilt and the accounts and records are cleared.
  await service.stop();
  const rebuild = await rebuildDatabase(root);
  const protectedAfter = await protectedFiles();

  // The Hub after: a new service on the new database, the administrator again, the same definition applied again, nothing synced.
  service = await startService(root, cleanups);
  admin = await firstAdministrator(root, 'synthetic-admin');
  administer = administration(root, service, admin);
  const reapplied = await administer(['apply', definition]);
  assert.equal(reapplied.code, 0, 'the deployment definition was not applied again:\n' + reapplied.text.slice(0, 800));
  const newToken = (await administer(['token', 'issue', 'synthetic-member-a', '--raw'])).stdout[0];
  const oldTokenWorks = await tokenWorks(service, oldToken);
  const secretsListed = (await administer(['secret', 'list'])).stdout;
  const after_ = await connectTo(service, newToken);

  // The build site and the document server refuse every request from here on, and count it.
  systems.refuseEverything();
  systems.forget();
  const afterAsk = await askVersionWithOwnMap(after_, site.RELEASED);
  const afterRoot = (afterAsk.out.run as { root?: string } | undefined)?.root;
  const afterRead = afterAsk.isError || afterRoot === undefined ? null : await readWholeVersion(after_, afterRoot);
  const askedWhileAsking = systems.asked();
  await systems.probe();
  const askedByProbe = systems.asked() - askedWhileAsking;

  const oldReferences: Rebuilt['oldReferences'] = [];
  for (const entry of firstRead?.entries ?? []) {
    const back = await readOriginal(after_, entry.reference);
    oldReferences.push({ path: entry.path, readable: !back.isError && back.said.includes(entry.statement) });
  }
  await after_.close();
  return { firstAsk, firstRead, rebuild, oldTokenWorks, protectedBefore, protectedAfter, secretsListed, afterAsk, afterRead, askedWhileAsking, askedByProbe, oldReferences };
}

const FACTS = { '构建站上命令树里的命令': TREE_COMMAND, '命令手册里的话': LINE_MANUALS.cli.sentence, '应用手册里的话': LINE_MANUALS.app.sentence };

test('S02-6 重建数据库以前，成员问得到这个版本的命令树和手册（今天已有：今天要管理员先同步和育苗）', { skip, timeout: 300_000 }, async () => {
  const s = await rebuilt();
  assert.equal(s.firstAsk.isError, false, '重建以前就要问得到。成员看到的回答：\n' + s.firstAsk.said);
  assert.ok(s.firstRead, '问到了这个版本，要能读到它的内容');
  assert.deepEqual(lacksText(s.firstRead.said, FACTS), [], '回答里缺这个版本自己的内容');
});

test('S02-6 重建数据库（circle-hub reset --scope all，清空账号和记录）：重建完成，重建以前的令牌在新库上不再有效（今天已有）', { skip, timeout: 300_000 }, async () => {
  const s = await rebuilt();
  assert.equal(s.rebuild.code, 0, '重建没有完成：\n' + s.rebuild.text.slice(0, 1200));
  assert.match(s.rebuild.text, /重建已完成/);
  assert.equal(s.oldTokenWorks, false, '账号和记录清空了：重建以前签发的令牌不再有效');
});

test('S02-6 重建以后不执行同步：成员问同一个版本，照常得到它的命令树和手册', { skip, timeout: 300_000 }, async () => {
  const s = await rebuilt();
  assert.equal(s.afterAsk.isError, false, '重建以后没有人同步，成员问这个版本，要照常得到回答。成员看到的回答：\n' + s.afterAsk.said);
  assert.ok(s.afterRead, '问到了这个版本，要能读到它的内容：\n' + s.afterAsk.said);
  assert.deepEqual(lacksText(s.afterRead.said, FACTS), [], '回答里缺这个版本自己的内容：\n' + s.afterRead.said.slice(0, 1200));
});

// Today this passes only because the Hub reads nothing after a rebuild; it stays true when the Hub computes the tree again: it
// computes it from the copies it keeps, it does not read the originals again. The probe shows the count of requests is alive.
test('S02-6 重建以后成员问这个版本的整个过程中，文档服务器和构建站没有收到任何请求（不联网）', { skip, timeout: 300_000 }, async () => {
  const s = await rebuilt();
  assert.equal(s.askedByProbe, 1, '核对计数是活的：测试自己发的一个请求被数到了');
  assert.equal(s.askedWhileAsking, 0, '成员问这个版本的时候，文档服务器和构建站不该收到请求');
});

test('S02-6 重建以后，密钥库里的密钥还在：keys 和 vault 里的文件一个字节也没变，secret list 仍列出它（今天已有）', { skip, timeout: 300_000 }, async () => {
  const s = await rebuilt();
  const names = Object.keys(s.protectedBefore);
  assert.ok(names.some((path) => path.includes(SECRET.name.toLowerCase())), '设了密钥以后，它的封存文件在 vault 里：' + names.join('、'));
  assert.deepEqual(s.protectedAfter, s.protectedBefore, '重建以后 keys/ 和 vault/ 的文件要和以前一样');
  assert.ok(s.secretsListed.some((line) => line.startsWith(SECRET.name) && line.includes('已设置')), '重建以后 circle-hub secret list 还列出这条密钥：' + JSON.stringify(s.secretsListed));
});

test('S02-6 重建以后，重建以前的回答引用过的原文还读得回来', { skip, timeout: 300_000 }, async () => {
  const s = await rebuilt();
  assert.ok(s.firstRead && s.firstRead.entries.length > 0, '重建以前的回答里有引用过的条目');
  const lost = s.oldReferences.filter((reference) => !reference.readable).map((reference) => reference.path);
  assert.deepEqual(lost, [], '重建以后读不回这些原文（引用的是内容的摘要，同样的内容算出同样的引用）');
});
