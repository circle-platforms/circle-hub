import { readFile } from 'node:fs/promises';
import { digestOf, recordDigest, sha256Hex, type RecordKind } from '../../../hub/records/api.ts';
import { openBundle } from './submissions-bundle.ts';

export type Document = Record<string, any>;
export type Entry = { seq: number; at: string; kind: string; digest: string; data: Document };

export function one<T>(values: T[], field: string): T {
  if (values.length !== 1) throw new Error(field + ' 缺失或重复');
  return values[0];
}

export function source(run: Document, slot: string): string {
  return one<Document>(run.sources.filter((s: Document) => s.slot === slot), slot).reference;
}

// The kinds of record a compile replay reads; typed from the registered kinds, so a retired one fails the type check.
const REPLAYED_KINDS: readonly RecordKind[] = ['run', 'submission', 'validation_result', 'action', 'effect', 'source_artifact'];

// Read the same immutable inputs as replay-submissions. Never execute a module or a command from a bundle.
export async function compileHistory(directory: string) {
  const bundle = await openBundle(directory);
  const entries: Entry[] = [];
  const digests = new Map<string, Entry>();
  const submissions = new Map<string, Entry>();
  const runs = new Map<string, Entry>();
  let position = 0, count = 0;
  for await (const row of bundle.rows('records')) {
    count++;
    const seq = Number(row.seq);
    if (!Number.isSafeInteger(seq) || seq <= position || seq > bundle.manifest.cutoff_seq) throw new Error('记录位置不符');
    position = seq;
    const kind = String(row.kind);
    if (!(REPLAYED_KINDS as readonly string[]).includes(kind)) continue;
    const data = JSON.parse(String(row.body));
    const at = new Date(String(row.created_at)).toISOString();
    const digest = recordDigest({ kind, schema: String(row.schema), provenance: String(row.provenance), created_at: at, body: data });
    if (digest !== row.digest || digests.has(digest)) throw new Error('记录摘要不符或重复');
    const entry = { seq, at, kind, digest, data };
    digests.set(digest, entry);
    entries.push(entry);
    if (kind === 'submission') submissions.set(digestOf(data), entry);
    if (kind === 'run') {
      if (runs.has(data.run)) throw new Error('运行号重复');
      runs.set(data.run, entry);
    }
  }
  if (!count || count !== bundle.manifest.tables.records?.rows) throw new Error('记录总数不符');
  const record = (ref: string, kind: string): Entry => {
    const row = digests.get(ref?.slice(4));
    if (!ref?.startsWith('rec:') || row?.kind !== kind) throw new Error('缺少绑定的 ' + kind);
    return row;
  };
  const submission = (validation: Entry) => {
    const row = submissions.get(validation.data.submission);
    if (!row || row.data.run !== validation.data.run || row.seq >= validation.seq) throw new Error('提交和核验记录不符');
    return row;
  };
  const bytes = async (ref: string) => {
    if (!/^src:[0-9a-f]{64}$/.test(ref)) throw new Error('原件引用不合法');
    const file = await bundle.objectFile(ref.slice(4));
    if (!file) throw new Error('缺少原件');
    const data = await readFile(file);
    if ('src:' + sha256Hex(data) !== ref) throw new Error('原件摘要不符');
    return data;
  };
  return { entries, runs, record, submission, bytes };
}
export type History = Awaited<ReturnType<typeof compileHistory>>;
