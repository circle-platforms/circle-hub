import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dueHour, findActiveCompile } from './active-compiles.ts';

const NOW = new Date('2026-12-22T12:00:00.000Z');
const run = (id: string, started: string, extra: Record<string, unknown> = {}) => ({ body: { run: id, pack: 'flow-pack@1.0.0', started_at: `2026-12-22T0${started}:00:00.000Z`, submission_due: '2026-12-23T00:00:00.000Z', runner: 'usr_a', ...extra } });
type Row = ReturnType<typeof run>;

/** The records a check reads, with their index: the runs by the hour of their deadline, by pack, by predecessor and by themselves, and the runs whose results were accepted. `read` is every run whose body was handed out. */
function records(runs: Row[], accepted: string[] = [], indexed = true) {
  const page = (items: unknown[]) => ({ items, next: null }), read: string[] = [];
  const rows = runs.map((row) => ({ ...row, digest: row.body.run })), due = new Map(indexed ? rows.map((row) => [row.digest, dueHour(row.body)]) : []);
  const handOut = (found: typeof rows) => { read.push(...found.map((row) => row.body.run)); return found; };
  const packOf = (row: Row) => row.body.pack.slice(0, row.body.pack.lastIndexOf('@'));
  const store = {
    find: async (query: { kind: string; key: string; value: string }) => {
      if (query.key === 'runs.predecessor') return page(handOut(rows.filter((row) => (row.body as { predecessor?: string }).predecessor === query.value)));
      if (query.key === 'runs.result.run') return page(accepted.includes(query.value) ? [{ body: { acceptance: 'accepted' } }] : []);
      return page([]);
    },
    findMany: async (query: { key: string; values: string[] }) => (query.key === 'runs.due' ? handOut(rows.filter((row) => query.values.includes(due.get(row.digest)!))) : []),
    findFirstMany: async (query: { values: string[] }) => new Map(handOut(rows.filter((row) => query.values.includes(row.body.run))).map((row) => [row.body.run, row])),
    findLacking: async (query: { values: string[]; limit: number }) => handOut(rows.filter((row) => !due.has(row.digest) && query.values.includes(packOf(row))).slice(0, query.limit)),
    indexValues: async (query: { key: string }) => [...new Set(query.key === 'runs.due' ? due.values() : rows.map(packOf))],
    addIndex: async (digest: string, entries: Array<{ key: string; value: string }>) => { due.set(digest, entries[0]!.value); return entries.length; },
    list: async () => { throw new Error('a check does not read every run'); },
  };
  const active = async (pack = 'flow-pack', kind: 'workflow' | 'skill' | 'product' | 'system' = 'workflow') =>
    (await findActiveCompile({ store, principals: { get: async () => null } } as unknown as Parameters<typeof findActiveCompile>[0], pack, kind, null, NOW, {} as never))?.run ?? null;
  return { active, read };
}
const active = (runs: Row[], accepted: string[] = []) => records(runs, accepted).active();

test('a run that was never handed in stops counting as a compile when a later one was opened behind the same run', async () => {
  const root = run('root', '1'), batch2 = run('batch-2', '2', { predecessor: 'root' }), batch3 = run('batch-3', '3', { predecessor: 'root' }), next = run('next', '4', { predecessor: 'root' });
  assert.equal(await active([root]), 'root');
  assert.equal(await active([root, batch2, batch3]), 'batch-3', 'the last one opened is the one the compile goes on with');
  assert.equal(await active([root, batch2, batch3, next]), 'next');
  assert.equal(await active([root, batch2, batch3, next], ['next']), null, 'the batches of the plan run before do not hold the publication back');
  const other = run('other', '5', { predecessor: 'root', pack: 'other-pack@1.0.0' });
  assert.equal(await active([root, batch2, other]), 'batch-2', 'a later run of another pack says nothing of it');
});

test('finishing a later batch does not retire another batch still being written', async () => {
  const batch = (id: string, at: string, number?: number) => run(id, at, { predecessor: 'root', parameters: number === undefined ? {} : { batch: number } });
  const rows = [run('root', '1'), batch('earlier', '2', 2), batch('later', '3', 3)];
  assert.equal(await active(rows, ['later']), 'earlier');
  for (const replacement of [batch('again', '4', 2), batch('again', '4')]) {
    assert.equal(await active([...rows, replacement], ['later', 'again']), null);
  }
});

test('a check reads the runs that can still be handed in, and none of those whose deadline has passed', async () => {
  const old = Array.from({ length: 450 }, (_, at) => run(`old-${at}`, '1', { submission_due: '2026-12-20T00:00:00.000Z', skills: [{ pack: 'read-skill' }] }));
  const over = run('just-over', '2', { submission_due: '2026-12-22T12:00:00.000Z', skills: [{ pack: 'read-skill' }] }), going = run('going', '3', { skills: [{ pack: 'read-skill' }] }), legacy = run('legacy', '1', { submission_due: undefined });
  const kept = records([...old, legacy, over, going]);
  assert.equal(await kept.active('read-skill', 'skill'), 'going');
  assert.deepEqual(kept.read.sort(), ['going', 'just-over'], 'one is still open and one was due in this very hour; no older one is read');
  assert.equal(await kept.active('other-skill', 'skill'), null);
  assert.equal(await kept.active('flow-pack', 'system'), null, 'no run names a system pack');
});

test('runs stored without the hour of their deadline get it at the first check, and the next check does not read them again', async () => {
  const old = Array.from({ length: 450 }, (_, at) => run(`old-${at}`, '1', { submission_due: '2026-12-20T00:00:00.000Z' })), going = run('going', '3');
  const kept = records([...old, going], [], false);
  assert.equal(await kept.active(), 'going');
  assert.equal(new Set(kept.read).size, 451, 'each is read once for it');
  kept.read.length = 0;
  assert.equal(await kept.active(), 'going');
  assert.deepEqual(kept.read, ['going']);
});
