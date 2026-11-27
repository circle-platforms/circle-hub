// Story step 01, case S01-3 on the Hub's side: the lowest Circle version that a workflow pack, or the Hub itself, asks for
// (the owner's page, one case per test; every test name starts with its case number).
//
// A workflow pack declares it in pack.json as engines: { "circle": "1.19.0" } (MAJOR.MINOR.PATCH, no range signs): publication
// takes it, and the pack's summary in list_task_packs says the same; a wrongly written declaration is refused and names
// engines.circle. The Hub asks for one itself through its configuration, and a client reads it in the discovery document at
// /.well-known/knowledge-sync before it connects. The Hub is the real one assembled in-process on a temporary PostgreSQL; packs are
// published and assigned with `circle-hub` commands and read through MCP, as Circle does. Synthetic names and packs only.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { brief } from './support/s02-04/browser.ts';
import { openStoryHub, type StoryHub } from './support/s02-04/hub.ts';
import { discoveryOf, openHubRequiringCircle, writeWorkflowPack } from './support/s02-04/version.ts';

/** A hang is caught by the test's own timeout: every test here opens a Hub. */
const SLOW = { timeout: 240_000 } as const;

/**
 * The item engines.circle, as the publication output writes it: dotted (engines.circle) or as the JSON Pointer the repository
 * writes nested fields with (/engines/circle). Either names the same item; the task is to name it, not to spell it one way.
 */
const NAMES_ENGINES_CIRCLE = /(?<![\w])\/?engines[./]circle(?![\w])/;

let shared: Promise<StoryHub> | undefined;
const story = (): Promise<StoryHub> => (shared ??= openStoryHub());
const directories: string[] = [];
const scratch = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'story-engines-'));
  directories.push(directory);
  return directory;
};
after(async () => {
  await (await shared?.catch(() => undefined))?.close();
  for (const directory of directories) await rm(directory, { recursive: true, force: true });
});

/** A member is assigned the workflow and reads list_task_packs: what it says of that pack, or undefined when it does not list it. */
async function summaryOf(hub: StoryHub, memberName: string, pack: string): Promise<Record<string, unknown> | undefined> {
  const member = await hub.createMember(memberName);
  const assigned = await hub.cli(['pack', 'assign', member.name, pack]);
  assert.equal(assigned.code, 0, brief(assigned.text));
  const client = await hub.mcp(await hub.tokenOf(member.name));
  try {
    const listed = await client.call('list_task_packs', {});
    assert.equal(listed.isError, false, JSON.stringify(listed.structuredContent).slice(0, 300));
    return (listed.structuredContent.packs as Record<string, unknown>[]).find((summary) => summary.id === pack);
  } finally {
    await client.close();
  }
}

test('S01-3 工作流包在 pack.json 里声明 engines.circle（最低 Circle 版本）：发布成功，list_task_packs 里这个包的摘要带出同样的 engines.circle', SLOW, async () => {
  const hub = await story();
  const pack = await writeWorkflowPack(await scratch(), 'synthetic-needs-circle', { circle: '1.19.0' });
  const published = await hub.cli(['pack', 'publish', pack]);
  assert.equal(published.code, 0, brief(published.text));
  const summary = await summaryOf(hub, 'synthetic-member-a', 'synthetic-needs-circle');
  assert.ok(summary !== undefined, '分配了这个工作流的成员，list_task_packs 里要有它');
  assert.deepEqual(summary.engines, { circle: '1.19.0' }, '摘要要带出同样的 engines.circle');
});

test('S01-3 没有声明最低 Circle 版本的工作流包：list_task_packs 里它的摘要没有 engines 这个字段', SLOW, async () => {
  const hub = await story();
  const pack = await writeWorkflowPack(await scratch(), 'synthetic-plain-flow');
  const published = await hub.cli(['pack', 'publish', pack]);
  assert.equal(published.code, 0, brief(published.text));
  const summary = await summaryOf(hub, 'synthetic-member-b', 'synthetic-plain-flow');
  assert.ok(summary !== undefined, '分配了这个工作流的成员，list_task_packs 里要有它');
  assert.ok(!('engines' in summary), '没有声明，摘要里就没有 engines：' + JSON.stringify(summary.engines));
});

test('S01-3 最低 Circle 版本写得不对（>=1.19.0、1.19、^1.19.0）：发布被拒绝，输出点名 engines.circle，这个包没有被发布', SLOW, async () => {
  const hub = await story();
  const directory = await scratch();
  const wrong = ['>=1.19.0', '1.19', '^1.19.0'];
  for (const [index, circle] of wrong.entries()) {
    const id = 'synthetic-engines-wrong-' + 'abc'[index];
    const pack = await writeWorkflowPack(directory, id, { circle });
    const refused = await hub.cli(['pack', 'publish', pack]);
    assert.notEqual(refused.code, 0, JSON.stringify(circle) + ' 的发布要被拒绝：' + brief(refused.text));
    assert.ok(NAMES_ENGINES_CIRCLE.test(refused.text), '输出里要点名 engines.circle 这一项（写的是 ' + JSON.stringify(circle) + '）：\n' + brief(refused.text));
    const listed = await hub.cli(['pack', 'list']);
    assert.ok(!listed.text.includes(id), JSON.stringify(circle) + '：这个包没有被发布');
  }
});

test('S01-3 Hub 配置了自己要求的最低 Circle 版本：发现文档（GET /.well-known/knowledge-sync）里有 min_circle_version', SLOW, async () => {
  const hub = await story();
  const requiring = await openHubRequiringCircle(hub, '1.19.0');
  try {
    const { status, document } = await discoveryOf(requiring.port);
    assert.equal(status, 200);
    assert.equal(document.min_circle_version, '1.19.0');
  } finally {
    await requiring.close();
  }
});

test('S01-3 Hub 没有配置最低 Circle 版本：发现文档里没有 min_circle_version', SLOW, async () => {
  const hub = await story();
  const { status, document } = await discoveryOf(hub.port);
  assert.equal(status, 200);
  assert.ok(!('min_circle_version' in document), '没有配置就没有这个字段：' + JSON.stringify(document.min_circle_version));
});
