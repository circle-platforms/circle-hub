import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { IntegrityError } from '../../records/api.ts';
import { startPostgres, type TemporaryPostgres } from '../../testing/postgres.ts';
import { editJson, workflowPack } from './testing/builder.ts';
import { openPackTestbed } from './testing/setup.ts';
import { createWorkflowStore } from './ports.ts';

// A pack version published before model 97 holds the retired words in its declarations, its samples and its tables, and its
// functions answer in them. Nothing of a pack is converted; a version that cannot be read is named, with what to do.

let postgres: TemporaryPostgres;
before(async () => { postgres = await startPostgres(); });
after(() => postgres?.stop());

test('a published version whose requirements still name the retired refutation is refused by name, with the next step, and the listing is not the one to fail', async t => {
  const bed = await openPackTestbed({ postgres });
  t.after(() => bed.close());
  const published = await bed.publish(bed.alice, workflowPack());
  const requirements = published.version.manifest.files.find(file => file.path === 'requirements.json')!;
  const original = new TextDecoder().decode((await bed.kit.objects.get(requirements.sha256))!);
  const older = editJson<any>({ ...workflowPack(), files: { 'requirements.json': original } }, 'requirements.json', file => {
    file.requirements[0].expected = { overrides: [{ when: { pointer: '/x', equals: 1 }, outcome: 'refute', codes: ['demo-review.x'] }] };
  }).files['requirements.json'];
  const bytes = new TextEncoder().encode(typeof older === 'string' ? older : JSON.stringify(older));
  const objects = new Proxy(bed.kit.objects, {
    get(target, property) {
      if (property === 'get') return async (sha256: string) => (sha256 === requirements.sha256 ? bytes : target.get(sha256));
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const logged: string[] = [];
  const second = bed.second({ records: { ...bed.kit, objects } as typeof bed.kit, extractDir: join(bed.root, 'extracted-older'), onError: (_error, context) => { logged.push(context); } });
  await assert.rejects(() => second.declarations(published.version.digest), (error: unknown) => {
    assert.ok(error instanceof IntegrityError);
    assert.equal(error.detail.pack_out_of_date, true);
    assert.match(error.message, /任务包 demo-review@1\.0\.0 是升级前发布的版本/);
    assert.match(error.message, /requirements\.json 的 \/requirements\/0\/expected\/overrides\/0\/outcome 写着 refute/);
    assert.match(error.fix ?? '', /管理员载入这个任务包的新版本/);
    return true;
  });
  assert.deepEqual(logged, ['packs.out_of_date'], 'the admin log is told');
  await bed.registry.assign(bed.admin, bed.bob.id, 'demo-review');
  assert.deepEqual(await createWorkflowStore(second).summaries(bed.bob), [], 'the listing goes on without the pack that no longer parses');
  assert.equal((await createWorkflowStore(bed.registry).summaries(bed.bob)).map(row => row.id).join(), 'demo-review', 'the version as it was published is listed');
  const untouched = await bed.registry.declarations(published.version.digest);
  assert.equal(untouched?.kind, 'workflow', 'the version as it was published still opens');
});
