import { iso, type Row } from './db.ts';
import { sha256Hex } from './digest.ts';

const MAX_ENTRIES = 32_768, MAX_BYTES = 16 * 1024 * 1024, MAX_VALUE = 4096;

interface Entry {
  group: Map<string, Entry>;
  digest: string;
  fingerprint: string;
  value: string;
  bytes: number;
}

/** Include all inputs to verifiedRecord, including the exact UTF-8 text before parsing or conversion. */
export function fingerprint(row: Row, textHash: string): string {
  return sha256Hex(JSON.stringify([row.seq, row.id, row.digest, row.kind, row.schema, row.provenance, iso(row.created_at), textHash]));
}

/** Per store, bounded across projectors. Entries hold neither a closure nor a record body. */
export class ProjectedReads {
  readonly #groups = new WeakMap<object, Map<string, Entry>>();
  readonly #entries = new Set<Entry>();
  #bytes = 0;

  group(project: object): Map<string, Entry> {
    let group = this.#groups.get(project);
    if (!group) { group = new Map(); this.#groups.set(project, group); }
    return group;
  }

  remove(entry: Entry): void {
    entry.group.delete(entry.digest);
    this.#entries.delete(entry);
    this.#bytes -= entry.bytes;
  }

  remember(group: Map<string, Entry>, row: Row, value: string): void {
    if (typeof value !== 'string' || Buffer.byteLength(value) > MAX_VALUE) return;
    const digest = String(row.digest);
    const previous = group.get(digest);
    if (previous) this.remove(previous);
    const hash = fingerprint(row, sha256Hex(String(row.body)));
    // A short substring returned by a projector must not pin its (possibly very large) parent string.
    const copy = Buffer.from(value, 'utf16le').toString('utf16le');
    const bytes = 2 * (digest.length + hash.length + copy.length);
    const entry = { group, digest, fingerprint: hash, value: copy, bytes };
    group.set(digest, entry);
    this.#entries.add(entry);
    this.#bytes += bytes;
    while (this.#entries.size > MAX_ENTRIES || this.#bytes > MAX_BYTES) this.remove(this.#entries.values().next().value!);
  }
}
