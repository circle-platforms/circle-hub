// Synthetic publication retry: one pack is refused until a later pack in the same list is published, and another pack
// stays refused for its own reason. The refusal map must keep only the pack that is still refused.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import type { AssembledHub } from '../../../hub/server/assemble/hub.ts';
import { writePack, type PackDescription } from '../../../hub/runs/api.ts';
import { openPackTestbed, type PackTestbed } from '../../../hub/runs/packs/testing/setup.ts';
import { startPostgres, type TemporaryPostgres } from '../../../hub/testing/postgres.ts';
import { publishMissing } from './submissions-run.ts';
import { stagePack, type PackDirectory } from './submissions-packs.ts';

let postgres: TemporaryPostgres;
let bed: PackTestbed;
let repo: string;

const skill = (id: string, text: string, modules?: Array<{ id: string; title: string; family: string }>): PackDescription => ({
  id,
  version: '1.0.0',
  kind: 'skill',
  title: '合成技能',
  description: '回放发布重试用的合成技能',
  files: {
    'SKILL.md': text,
    'skill.json': { schema: 'skill@1', parsers: [], ...(modules === undefined ? {} : { modules }) },
  },
});

before(async () => {
  postgres = await startPostgres();
  bed = await openPackTestbed({ postgres });
  repo = await mkdtemp(join(tmpdir(), 'circle-hub-replay-publish-'));
});

after(async () => {
  await bed?.close();
  await postgres?.stop();
  if (repo !== undefined) await rm(repo, { recursive: true, force: true });
});

test('a later successful publish drops that pack refusal and keeps an unrelated one', { timeout: 120_000 }, async () => {
  const baseDir = 'packs/skill/mmm-base';
  const needDir = 'packs/skill/aaa-need';
  const stuckDir = 'packs/skill/zzz-stuck';
  await writePack(join(repo, baseDir), skill('synthetic-replay-base', '# 合成基础\n\n供后发布的技能内嵌。\n', [{ id: 'demo', title: '合成模块', family: '合成' }]));
  const needed = await writePack(join(repo, needDir), skill('synthetic-replay-need', '# 合成依赖\n\n要等基础技能发布后才能发布。\n'));
  const manifest = JSON.parse(await readFile(join(needed.dir, 'pack.json'), 'utf8')) as { embeds?: unknown };
  manifest.embeds = [{ pack: 'synthetic-replay-base', version: '1.0.0', module: 'demo' }];
  await writeFile(join(needed.dir, 'pack.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  await writePack(join(repo, stuckDir), skill('synthetic-replay-stuck', ' \n'));
  await bed.kit.authorizations.grantPublishRight(bed.admin, bed.admin.id, '合成发布权');
  const stagedNeed = await stagePack(join(repo, needDir));
  try {
    const early = await bed.registry.publish(bed.admin, stagedNeed);
    assert.equal(early.ok, false);
    if (early.ok) return;
    assert.match(early.problems.map((problem) => problem.message).join('；'), /声明内嵌的通用技能 synthetic-replay-base@1\.0\.0 没有发布/);
  } finally {
    await rm(dirname(stagedNeed), { recursive: true, force: true });
  }
  assert.equal(await bed.registry.getVersion('synthetic-replay-need', '1.0.0'), null);

  const directories: PackDirectory[] = [
    { dir: needDir, id: 'synthetic-replay-need', version: '1.0.0', kind: 'skill' },
    { dir: baseDir, id: 'synthetic-replay-base', version: '1.0.0', kind: 'skill' },
    { dir: stuckDir, id: 'synthetic-replay-stuck', version: '1.0.0', kind: 'skill' },
  ];
  const hub = { records: bed.kit, registry: bed.registry } as AssembledHub;
  const lines: string[] = [];
  const refused = await publishMissing(hub, bed.admin, repo, directories, (line) => lines.push(line));

  assert.deepEqual([...refused.keys()], ['synthetic-replay-stuck@1.0.0']);
  assert.match(refused.get('synthetic-replay-stuck@1.0.0') ?? '', /技能包规程必须是非空/);
  assert.equal([...refused.values()].some((message) => message.includes('没有发布')), false);
  const baseAt = lines.findIndex((line) => line.includes('synthetic-replay-base@1.0.0') && line.includes('已发布'));
  const needAt = lines.findIndex((line) => line.includes('synthetic-replay-need@1.0.0') && line.includes('已发布'));
  assert.ok(baseAt >= 0 && needAt > baseAt, lines.join('\n'));
  assert.equal(lines.some((line) => line.includes('synthetic-replay-stuck@1.0.0')), false);
  assert.notEqual(await bed.registry.getVersion('synthetic-replay-need', '1.0.0'), null);
  assert.notEqual(await bed.registry.getVersion('synthetic-replay-base', '1.0.0'), null);
  assert.equal(await bed.registry.getVersion('synthetic-replay-stuck', '1.0.0'), null);

  const again = await publishMissing(hub, bed.admin, repo, directories, () => {});
  assert.deepEqual([...again.keys()], ['synthetic-replay-stuck@1.0.0']);
  assert.match(again.get('synthetic-replay-stuck@1.0.0') ?? '', /技能包规程必须是非空/);
  assert.equal(await bed.registry.getVersion('synthetic-replay-stuck', '1.0.0'), null);
});
