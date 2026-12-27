// A job whose result changes a named document of the Hub (`result.document` of its executor). The target hands in the change alone, as
// a JSON Patch on the document that went out with the request, with the digest before and after it. The Hub applies the change to its
// own copy, and registers the document only when that digest comes out. The document and the change stay out of the journal, of the
// facts for members and of the errors: a document may hold what the Hub masks everywhere else.
import { canonicalBytes, isSha256, parseStrictJson, sha256Hex, type Principal, type RecordsKit } from '../records/api.ts';
import { docPointerName } from '../refs/api.ts';
import { at, type ExecutorDefinition } from './definition.ts';
import { programOf, sameAddress } from './environment-binding.ts';
import type { ExecutorRegistry } from './executors.ts';
import type { DispatchMissingFact } from './reasons.ts';

/** The part of the Hub's named documents that a job needs: a new revision, only where `expected` is still the current one. */
export interface NamedDocuments {
  put(by: Principal, name: string, bytes: Uint8Array, options: { expected: string; note: string; fileName: string; mediaType: string }): Promise<unknown>;
}

type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
const keysOf = (pointer: unknown): string[] | null => typeof pointer === 'string' && pointer.startsWith('/') ? pointer.slice(1).split('/').map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~')) : null;
/** A place in a list of so many entries, as a pointer writes it. */
const placeOf = (key: string, below: number): number | null => /^(?:0|[1-9]\d{0,8})$/.test(key) && Number(key) < below ? Number(key) : null;

/** The document after the change; null when an operation is not one of add, remove, replace and move within one list, or names no place of the document. The given document stays as it is. */
export function patched(document: unknown, change: unknown): unknown {
  if (!Array.isArray(change)) return null;
  const out: unknown = structuredClone(document);
  for (const step of change as unknown[]) {
    const keys = isRow(step) ? keysOf(step.path) : null;
    if (keys === null || !isRow(step)) return null;
    const last = keys.pop()!;
    let parent = out;
    for (const key of keys) {
      const place = Array.isArray(parent) ? placeOf(key, parent.length) : null;
      if (Array.isArray(parent) ? place === null : !isRow(parent) || !Object.hasOwn(parent, key)) return null;
      parent = Array.isArray(parent) ? parent[place!] : (parent as Row)[key];
    }
    const { op, value } = step;
    if ((op === 'add' || op === 'replace') && !Object.hasOwn(step, 'value')) return null;
    if (Array.isArray(parent)) {
      const end = op === 'add' ? parent.length : parent.length - 1;
      const place = last === '-' && (op === 'add' || op === 'move') ? end : placeOf(last, end + 1);
      if (place === null) return null;
      if (op === 'add') parent.splice(place, 0, structuredClone(value));
      else if (op === 'replace') parent[place] = structuredClone(value);
      else if (op === 'remove') parent.splice(place, 1);
      else if (op === 'move') {
        const source = keysOf(step.from), from = placeOf(source?.pop() ?? '', parent.length);
        if (source === null || from === null || source.length !== keys.length || source.some((key, i) => key !== keys[i])) return null;
        parent.splice(place, 0, ...parent.splice(from, 1));
      } else return null;
    } else if (isRow(parent)) {
      if (op === 'add' || (op === 'replace' && Object.hasOwn(parent, last))) parent[last] = structuredClone(value);
      else if (op === 'remove' && Object.hasOwn(parent, last)) delete parent[last];
      else return null;
    } else return null;
  }
  return out;
}

/** The digest a document carries of itself: of its canonical JSON without the member that holds it. */
export function ownDigest(document: Row, member: string): string {
  const { [member]: _own, ...rest } = document;
  return sha256Hex(canonicalBytes(rest));
}

/**
 * The documents that have to change together for one slot of an executor: those of the programs that it and the other executors of its
 * environment with the same document were made from, which each new registration of the environment copies again, then its own. An
 * administrator who registers the executor that installs need not name a program there. `shared` is one of them that somebody else
 * reads as well: another environment, itself or through its program, or a program at another address, which an environment may be
 * bound to later.
 */
export async function documentsOf(registry: Pick<ExecutorRegistry, 'bindings' | 'readSource'>, d: ExecutorDefinition, slot: string): Promise<{ names: string[]; shared: string | null }> {
  const rows = await registry.bindings(), own = d.input_documents?.[slot];
  const programs = new Set([programOf(d), ...rows.filter((row) => row.enabled && row.target === d.target && own !== undefined && row.documents.includes(own)).map((row) => row.program)]);
  const originals = await Promise.all([...programs].map(async (id) => (id === null ? undefined : (await registry.readSource(id))?.source.input_documents?.[slot])));
  const names = [...new Set([...originals.filter((name) => name !== own), own].filter((name) => name !== undefined))];
  const elsewhere = new Set(rows.filter((row) => row.enabled && row.resources.length > 0 && row.target !== d.target)
    .flatMap((row) => [...row.documents, ...(rows.find((one) => one.id === row.program)?.documents ?? [])]));
  for (const row of rows) {
    if (row.enabled || row.resources.length > 0 || programs.has(row.id) || !names.some((name) => row.documents.includes(name))) continue;
    const source = (await registry.readSource(row.id))?.source;
    if (source && !sameAddress(source.endpoint, d.endpoint)) for (const name of row.documents) elsewhere.add(name);
  }
  return { names, shared: names.find((name) => elsewhere.has(name)) ?? null };
}

/** Why no job of this executor may change its document of a slot: it could not be registered, or `readers`, the executors of these devices that work by it, read another one. */
export async function documentRefusal(registry: Pick<ExecutorRegistry, 'bindings' | 'readSource'>, d: ExecutorDefinition, slot: string, readers: readonly ExecutorDefinition[]): Promise<DispatchMissingFact | undefined> {
  const { shared } = await documentsOf(registry, d, slot);
  if (shared !== null) return { fact: `命名文档 ${shared} 别的测试环境或验证程序也在用，这套环境不能自动更新执行器组件`, next_action: '请管理员给这套测试环境登记它自己的一份文档' };
  return readers.some((one) => one.input_documents?.[slot] !== d.input_documents![slot]) ? { fact: '安装组件的执行器和跑用例的执行器登记的规则文档不同，不能自动更新执行器组件', next_action: '请管理员把两个执行器登记成同一份规则文档' } : undefined;
}

export interface SettledDocument {
  /** The word of the target for how the job ended. */
  state: string;
  /** The documents that have a new revision now. */
  registered: string[];
  missing?: DispatchMissingFact;
}

/** Registers the document that a finished job changed. Null when its result changes none. The caller has shown that the answer is that of the job. */
export async function settleDocument(deps: { records: RecordsKit; registry: ExecutorRegistry; documents?: NamedDocuments; log: (detail: string) => void }, by: Principal, d: ExecutorDefinition, job: { job: string; run: string }, answer: unknown): Promise<SettledDocument | null> {
  const rule = d.result.document, state = rule && at(answer, rule.state);
  if (!rule || typeof state !== 'string') return null;
  const registered: string[] = [];
  if (!rule.states.includes(state)) return { state, registered };
  const kept = (fact: string, next_action: string): SettledDocument => ({ state, registered, missing: { fact, next_action } });
  const own = d.input_documents![rule.slot]!;
  let read: string | undefined;
  try {
    const { names, shared } = await documentsOf(deps.registry, d, rule.slot);
    if (shared !== null) return kept(`命名文档 ${shared} 没有登记新的一版：别的测试环境或验证程序也在用它`, '请管理员给这套测试环境登记它自己的一份文档，下次启动编译时会重做');
    const base = at(answer, rule.base), digest = at(answer, rule.digest);
    const rows = await Promise.all(names.map(async (name) => {
      const head = await deps.records.pointers.get(docPointerName(name)), bytes = head && await deps.records.objects.get(head.target);
      const document = bytes ? parseStrictJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) : null;
      return head && bytes && isRow(document) ? { name, revision: head.target, bytes, document, digest: ownDigest(document, rule.member) } : null;
    }));
    const current = rows.at(-1);
    read = current?.revision;
    if (!isSha256(digest)) return kept(`命名文档 ${own} 没有登记新的一版：执行器没有交回能用的改动`, '请管理员检查执行器和这次作业的结果');
    if (!current) throw new Error('unreadable document');
    if (current.digest !== base && current.digest !== digest) return kept(`命名文档 ${own} 没有登记新的一版：它已经不是这次作业所用的那一版`, '下次启动编译时会按现在的文档重做');
    let bytes = current.bytes;
    if (current.digest !== digest) {
      const next = patched(current.document, at(answer, rule.patch));
      if (!isRow(next) || ownDigest(next, rule.member) !== digest) return kept(`命名文档 ${own} 没有登记新的一版：执行器交回的改动和它报的摘要对不上`, '请管理员检查执行器和这次作业的结果');
      bytes = canonicalBytes({ ...next, [rule.member]: digest });
    }
    if (!deps.documents) throw new Error('no named documents');
    // A document of the program that is neither the base nor the new one was changed by an administrator: it is his, and stays.
    for (const row of rows) if (row && row.digest !== digest && row.digest === base) {
      await deps.documents.put(by, row.name, bytes, { expected: row.revision, note: `作业 ${job.job}（运行 ${job.run}）在 ${d.target} 上以 ${state} 结束，由 Hub 代为登记`, fileName: `${row.name}.json`, mediaType: 'application/json' });
      registered.push(row.name);
    }
    return { state, registered };
  } catch (error) {
    // Somebody put another revision there between the reading and the writing.
    const head = await deps.records.pointers.get(docPointerName(own)).catch(() => null);
    if (read !== undefined && head !== null && head.target !== read) return kept(`命名文档 ${own} 没有登记新的一版：它已经不是这次作业所用的那一版`, '下次启动编译时会按现在的文档重做');
    // The words of an error may quote the document.
    deps.log(error instanceof Error ? error.name : 'unknown');
    return kept(`命名文档 ${own} 没有登记新的一版：Hub 没能保存它`, '下次启动编译时会重做；仍然这样时请管理员检查 Hub 的存储');
  }
}
