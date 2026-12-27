import { isAdmin } from '../records/api.ts';
// Named documents published by administrators (C4, docs/hub-r4-device-pack.md section 4). `circle-hub doc put` stores
// the file through the source-artifact pipeline (the credential scan as usual: a hit is held back until an admin
// accepts it) and moves a named pointer (hub/records/pointers.ts compare-and-set, `doc:<name>`) to its digest; a
// replacement keeps every older revision readable by digest. The external ids `doc:doc:<name>` (the current
// revision) and `doc:doc:<name>@<sha256>` (a pinned one) are answered by the Hub's own reader (never an external
// system): the revision is the content digest, so withRevision freezes `doc:doc:<name>@<sha256>` into the run at
// start (RunRecord.sources), and the provenance is `declared`. A read needs a run of a pack that declares the doc
// input type (`accepts: ["doc:doc"]` on an input slot) and answers only that run's user; everyone else, and every
import { labelOf } from '../../contracts/generated/vocabulary.ts';
import { docPointerName, documentRevisions, parseDocId } from '../refs/api.ts';
import { RunId } from '../../contracts/src/common.ts';
import type { RunRecord } from '../../contracts/src/run.ts';
import type { ExternalRead, ExternalReadContext, ExternalReaderPort, WorkflowStore } from '../ports.ts';
import { compareVersions, suggestNames } from '../runs/api.ts';
import {
  RECORD_SCHEMAS,
  sha256Hex,
  type ActionBody,
  type ArtifactOrigin,
  type IngestInput,
  type Principal,
  type RecordsKit,
  type SourceArtifact,
} from '../records/api.ts';
import { MAX_KIT_BYTES, isKitDocument, readKit } from './kits.ts';

/** Name of a named document (the CLI's `doc put <name>` and the last segment of its external id). */
export const DOC_NAME = /^[a-z][a-z0-9-]{0,63}$/;
/** The external object type a workflow's input slot declares to bind a named document (`accepts: ["doc:doc"]`). */
export const DOC_EXTERNAL_TYPE = 'doc:doc';
/** Largest file `doc put` stores; a kit (kits.ts) may have MAX_KIT_BYTES. */
export const MAX_DOC_BYTES = 2 * 1024 * 1024;
/** component@version of this module's pointer moves and read manifests. */
const COMPONENT = 'server.docs@1';
/** Retries of the pointer move when a concurrent put wins the compare-and-set in between. */
const MOVE_ATTEMPTS = 3;

const clipped = (text: string, max = 80): string => (text.length <= max ? text : `${text.slice(0, max)}…`);

/** The external id of a named document, pinned when a digest is given. */
export function docIdOf(name: string, sha256?: string): string {
  return `doc:doc:${name}${sha256 === undefined ? '' : `@${sha256}`}`;
}

/** A refusal of this module: in Chinese for the CLI, which maps it to a CliError, and in English for what a hosted component tells a model. */
export class DocsError extends Error {
  readonly hint: string | null;
  readonly english: { message: string };
  constructor(message: string, english: string, hint: string | null = null) {
    super(message);
    this.name = 'DocsError';
    this.hint = hint;
    this.english = { message: english };
  }
}

export interface DocInfo {
  name: string;
  sha256: string;
  size: number;
}

export interface DocPutResult extends DocInfo {
  /** Pointer version after the move (1 for the first revision). Unchanged when the bytes were already current, except for a kit. */
  version: number;
  /** False when the same bytes were already the current revision (no new revision, and no move; a kit is put in use anew). */
  created: boolean;
  /** Credential scan findings of the stored bytes: above 0 they are held back until an admin accepts them. */
  findings: number;
  previous?: string;
}

export interface DocPutOptions {
  fileName?: string;
  mediaType?: string;
  note?: string;
  /** Replaces this revision and no other: where the document has another one by now, nothing is stored. */
  expected?: string;
}

/** A copy of a document, or a file made of one, that is stored for the run that reads it. */
export interface HandOver {
  /** The external id without a revision, and the revision of the document that was read. */
  id: string;
  document: string;
  revision: string;
  artifact: SourceArtifact;
  inputs: string[];
  visibility: IngestInput['visibility'];
  run: string | null;
  startedAt: string;
  /** What a projection and a person read of it, and what the record of the read says beside the document and its revision. */
  meta: Record<string, unknown>;
  detail: Record<string, unknown>;
}

export interface Docs {
  put(admin: Principal, name: string, bytes: Uint8Array, options?: DocPutOptions): Promise<DocPutResult>;
  list(): Promise<DocInfo[]>;
  show(name: string): Promise<DocInfo | null>;
  reader: ExternalReaderPort;
  /** Ends a read of the Hub's own: stores the facts about the copy and the record of the read, and answers with both. */
  handOver(read: HandOver): Promise<ExternalRead>;
}

export interface DocsDeps {
  records: RecordsKit;
  workflows: WorkflowStore;
  /** The version of a pack that is in use, null when there is none: a kit is not put in use before what it needs is published. */
  publishedVersion: (pack: string) => Promise<string | null>;
  now?: () => Date;
  /**
   * Why this account may not read this named document though a run of his could: a document that belongs to somebody's environment is
   * read only by those who may use it (assemble/environment-documents.ts). Null when nothing restricts it; absent, nothing does.
   * Administrators are not asked.
   */
  restriction?: (name: string, reader: Principal) => Promise<string | null>;
}

const MEDIA_BY_SUFFIX: ReadonlyArray<[string, string]> = [
  ['.json', 'application/json'],
  ['.md', 'text/markdown'],
  ['.markdown', 'text/markdown'],
  ['.xml', 'application/xml'],
  ['.html', 'text/html'],
  ['.htm', 'text/html'],
  ['.txt', 'text/plain'],
];

export const DOC_MEDIA_TYPES: readonly string[] = [...new Set(MEDIA_BY_SUFFIX.map(([, type]) => type))];
export const DOC_SUFFIXES: readonly string[] = MEDIA_BY_SUFFIX.map(([suffix]) => suffix);
export function docSuffixOf(mediaType: string): string | null {
  return MEDIA_BY_SUFFIX.find(([, type]) => type === mediaType)?.[0] ?? null;
}

/** The media type a doc file is stored as, from its name (the core parser is looked up by it later). */
export function docMediaType(fileName: string | undefined): string {
  const lower = (fileName ?? '').toLowerCase();
  for (const [suffix, type] of MEDIA_BY_SUFFIX) if (lower.endsWith(suffix)) return type;
  return 'application/octet-stream';
}

/** The artifact this module ingested for one revision of one doc (its origin names the doc's pinned id). */
function docRecord(records: SourceArtifact[], name: string, sha256: string): SourceArtifact | undefined {
  return records.find((record) => {
    const origin = record.body.origin as ArtifactOrigin;
    return 'read' in origin && origin.read.object === docIdOf(name, sha256);
  });
}

export function createDocs(deps: DocsDeps): Docs {
  const { records } = deps;
  const now = deps.now ?? (() => new Date());

  /** A kit goes in use everywhere at once, so what is wrong with it is told to the administrator who puts it there and not to the next run. */
  async function checkKit(name: string, bytes: Uint8Array): Promise<void> {
    const reading = readKit(name, bytes);
    if (!reading.ok) throw new DocsError(reading.reason, reading.english);
    for (const [pack, needed] of Object.entries(reading.kit.needs)) {
      const published = await deps.publishedVersion(pack);
      if (published === null || compareVersions(published, needed) < 0) throw new DocsError(`安装包 ${name} 需要 ${pack} ${needed}，没有保存；Hub 上现在的版本：${published ?? '无'}`, `The kit ${name} needs ${pack} ${needed} and was not saved. The version on the Hub now: ${published ?? 'none'}`, `先发布 ${pack} ${needed}，再放这个安装包`);
    }
  }

  async function put(admin: Principal, name: string, bytes: Uint8Array, options: DocPutOptions = {}): Promise<DocPutResult> {
    if (!isAdmin(admin)) throw new DocsError(`没有叫 ${name.slice(0, 80)} 的命名文档`, `There is no named document ${name.slice(0, 80)}`);
    if (!DOC_NAME.test(name)) throw new DocsError(`命名文档的名字要写成小写字母开头的字母、数字或连字符，1 到 64 个字符：${name.slice(0, 80)}`, `The name of a document starts with a lower-case letter and has lower-case letters, digits and hyphens, 1 to 64 characters: ${name.slice(0, 80)}`);
    if (!(bytes instanceof Uint8Array)) throw new TypeError('bytes must be a Uint8Array');
    const kit = isKitDocument(name);
    if (kit && bytes.byteLength > MAX_KIT_BYTES) throw new DocsError(`文件有 ${bytes.byteLength} 字节，超过安装包的上限 ${MAX_KIT_BYTES} 字节，没有保存`, `The file has ${bytes.byteLength} bytes, more than the ${MAX_KIT_BYTES} bytes of a kit, and was not saved`);
    if (!kit && bytes.byteLength > MAX_DOC_BYTES) throw new DocsError(`文件有 ${bytes.byteLength} 字节，超过命名文档的上限 ${MAX_DOC_BYTES} 字节（2 MiB），没有保存`, `The file has ${bytes.byteLength} bytes, more than the ${MAX_DOC_BYTES} bytes (2 MiB) of a named document, and was not saved`);
    const sha256 = sha256Hex(bytes);
    const pointer = docPointerName(name);
    const current = await records.pointers.get(pointer);
    if (kit) await checkKit(name, bytes);
    else if (current !== null && current.target === sha256) {
      return { name, sha256, size: bytes.byteLength, version: current.version, created: false, findings: 0 };
    }
    const replaced = (): DocsError => new DocsError(`命名文档 ${name} 现在不是 ${options.expected!.slice(0, 12)} 这一版，这一份没有存上`, `The named document ${name} is not at the revision ${options.expected!.slice(0, 12)} now, and this one was not saved`);
    if (options.expected !== undefined && current?.target !== options.expected) throw replaced();
    const stored = await records.artifacts.ingest({
      bytes,
      mediaType: options.mediaType ?? docMediaType(options.fileName),
      // The Hub takes in the pinned revision of the doc, like a read of it: a scan hit is held back, never refused.
      origin: { read: { object: docIdOf(name, sha256) } },
      author: { user: null },
      provenanceType: 'declared',
      visibility: { readers: [], admins: true, packs: [], shareable: false },
      name: (options.fileName ?? `${name}.bin`).slice(0, 300),
    });
    for (let attempt = 0; ; attempt++) {
      const before = attempt === 0 ? current : await records.pointers.get(pointer);
      // The same kit again: the time of the pointer says that it is in use anew, also for an environment that had gone back to the one before.
      const again = before?.target === sha256;
      const moved = await records.pointers.move({ name: pointer, expected: before?.target ?? null, next: sha256, by: admin, component: COMPONENT, ...(again ? { refresh: true, expected_action: before.action } : {}), ...(options.note === undefined ? {} : { note: options.note.slice(0, 500) }) });
      if (moved.moved) {
        return { name, sha256, size: bytes.byteLength, version: moved.pointer.version, created: !again, findings: stored.body.scan.findings.length, ...(before && !again ? { previous: before.target } : {}) };
      }
      if (options.expected !== undefined) throw replaced();
      if (attempt + 1 >= MOVE_ATTEMPTS) throw new DocsError(`命名文档 ${name} 正在被另一个发布改动，这一份没有存上`, `Another publication is changing the named document ${name}, and this one was not saved`, '重新运行这条命令');
    }
  }

  async function show(name: string): Promise<DocInfo | null> {
    if (!DOC_NAME.test(name)) return null;
    const pointer = await records.pointers.get(docPointerName(name));
    if (pointer === null) return null;
    const record = docRecord(await records.artifacts.records(pointer.target), name, pointer.target);
    return { name, sha256: pointer.target, size: record?.body.size ?? 0 };
  }

  async function read(id: string, context: ExternalReadContext, includeOptions = true): Promise<ExternalRead> {
    const startedAt = now().toISOString();
    const bare = id.includes('@') ? id.slice(0, id.indexOf('@')) : id;
    const parsed = parseDocId(id);
    const principal = context.principal;
    let lookup: Promise<Pick<RunRecord, 'runner' | 'pack_digest' | 'pack_space'> | undefined> | undefined;
    const storedRun = (): Promise<Pick<RunRecord, 'runner' | 'pack_digest' | 'pack_space'> | undefined> => lookup ??= (
      context.run && RunId.safeParse(context.run).success
        ? records.store.find<Pick<RunRecord, 'runner' | 'pack_digest' | 'pack_space'>>({ key: 'runs.id', value: context.run, kind: 'run', limit: 1 }).then((found) => found.items[0]?.body)
        : Promise.resolve(undefined)
    );
    const denial = async (): Promise<string | null> => {
      if (isAdmin(principal)) return null;
      if (context.run === undefined || context.run === null || !RunId.safeParse(context.run).success) return '命名文档只经运行读取';
      const record = await storedRun();
      if (record === undefined) return null;
      if (record.runner !== principal.id) return `运行 ${context.run} 不是你的`;
      const workflow = typeof record.pack_digest === 'string' ? await deps.workflows.byDigest(record.pack_digest, record.pack_space) : null;
      const declares = workflow?.workflow.inputs.some((slot) => slot.accepts.includes(DOC_EXTERNAL_TYPE)) ?? false;
      return declares ? null : `运行 ${context.run} 的工作流没有声明命名文档输入`;
    };
    let optionsLookup: Promise<{ options: string[]; complete: boolean }> | undefined;
    const readableOptions = (): Promise<{ options: string[]; complete: boolean }> => optionsLookup ??= (async () => {
      const record = await storedRun();
      if (!includeOptions || record?.pack_space && record.pack_space !== 'team' || await denial() !== null) return { options: [], complete: true };
      const pointers = await records.pointers.list('doc:');
      const candidates = pointers.slice(0, 100);
      const options: string[] = [];
      for (const pointer of candidates) {
        const candidate = docIdOf(pointer.name.slice('doc:'.length));
        if ((await read(candidate, context, false)).ok) options.push(candidate);
      }
      return { options, complete: candidates.length === pointers.length };
    })();
    const readable = async (asked: string): Promise<string> => {
      const record = await storedRun();
      if (record?.pack_space && record.pack_space !== 'team') return '';
      if (await denial() !== null) return '';
      const { options, complete } = await readableOptions();
      const { nearest, listed, total } = suggestNames(asked, options.map(id => ({ shown: id.slice('doc:doc:'.length), key: id.slice('doc:doc:'.length) })));
      if (!complete) return listed.length ? `，本次核验可读的部分命名文档：${listed.join('、')}（该填的名字看这个工作流的输入说明，用 list_task_packs 带 pack_id 读）` : '';
      if (nearest !== null) return `，当前账户可读的命名文档里最接近的是 ${nearest.shown}`;
      if (listed.length === 0) return '';
      return total > listed.length ? `，当前账户可读的命名文档共 ${total} 个，最接近的是：${listed.join('、')}（该填的名字看这个工作流的输入说明，用 list_task_packs 带 pack_id 读）` : `，当前账户可读的命名文档：${listed.join('、')}`;
    };
    if (parsed === null) {
      const written = /^doc:doc:([^@]*)(?:@([\s\S]*))?$/.exec(id);
      const name = written?.[1], revision = written?.[2];
      const message = written === null ? `${clipped(id)} 不是命名文档的标识`
        : !DOC_NAME.test(name!) ? `命名文档的名字“${clipped(name!)}”不合法：要写成小写字母开头的字母、数字或连字符，1 到 64 个字符${name === '' ? '' : await readable(name!.toLowerCase())}`
          : `“@${clipped(revision!)}”不是命名文档的摘要：@ 后面要写 64 位十六进制摘要，只读当前版本就不写 @ 和后面的部分${await records.pointers.get(docPointerName(name!)) === null ? await readable(name!) : ''}`;
      return { ok: false, id: bare, reason: message, inputError: { code: 'SUBMISSION_SCHEMA_VIOLATION', message, fix: '照 doc:doc:<名字> 或 doc:doc:<名字>@<64 位摘要> 写' } };
    }
    // Not found or no permission (D05 R[3], decision 112): whether the document exists is checked first; the reason is
    // also kept for the admin note.
    const neutral = `账号 ${context.principal.id} 读命名文档 ${parsed.name}`;
    const record = await storedRun();
    if (record?.pack_space && record.pack_space !== 'team') return { ok: false, id: bare, reason: `个人工作流不能读取命名文档；${neutral}` };
    const absent = async (message: string, fix = '检查文档名；该填的名字写在这个工作流的输入说明里（list_task_packs 带 pack_id 读）；命名文档由管理员发布（circle-hub doc put）'): Promise<ExternalRead> => {
      const { options, complete } = await readableOptions();
      const total = options.length;
      return { ok: false, id: bare, reason: `${message}；${neutral}`, inputError: {
        code: 'SOURCE_ABSENT', message,
        fix,
        ...(includeOptions ? { options: options.slice(0, 20), options_coverage: { examined: Math.min(total, 20), ...(complete ? { total } : {}), complete: complete && total <= 20, ...(!complete || total > 20 ? { note: '仅列出本次已经核验可读的部分名称' } : {}) } } : {}),
      } };
    };
    const forbidden = (why: string, fix = '经你自己的、工作流声明了命名文档输入的运行读取它；没有这样的工作流时请管理员分配'): ExternalRead => ({ ok: false, id: bare, reason: `${why}；${neutral}`, inputError: { code: 'SOURCE_NOT_PERMITTED', message: `命名文档 ${parsed.name} 存在，你没有读取权限：${why}`, fix } });
    const lost = (message: string): ExternalRead => ({ ok: false, id: bare, reason: message, inputError: { code: 'SOURCE_INTEGRITY_UNPROVEN', message, fix: '请管理员从备份恢复这份命名文档后重读' } });
    const pointer = await records.pointers.get(docPointerName(parsed.name));
    if (pointer === null) return absent(`Hub 里没有命名文档 ${parsed.name}${await readable(parsed.name)}`);
    const why = await denial();
    if (why !== null) return forbidden(why);
    if (isKitDocument(parsed.name)) return forbidden('这是安装包，只由 Hub 自己读', '安装运行的输入写 kit:component:<组件名> 或 kit:libraries:<库组名>');
    const restricted = isAdmin(principal) || deps.restriction === undefined ? null : await deps.restriction(parsed.name, principal);
    if (restricted !== null) return forbidden(restricted, '请这套环境的主人把环境分享给你，或请管理员把它分配给你');
    const target = parsed.sha256 ?? pointer.target;
    if (parsed.sha256 !== null && target !== pointer.target && !(await documentRevisions(records.pointers, parsed.name)).has(target)) {
      return absent(`命名文档 ${parsed.name} 没有过这份摘要的内容`, '要读当前版本就不写 @ 和后面的部分；要读某一版，@ 后面写这份命名文档做过的那一版的 64 位摘要');
    }
    const bytes = await records.artifacts.trustedBytes(target);
    if (bytes === null) return lost(`命名文档 ${parsed.name} 的字节（${target.slice(0, 12)}）不在对象库里`);
    const storedRecord = docRecord(await records.artifacts.records(target), parsed.name, target);
    if (storedRecord === undefined) return lost(`命名文档 ${parsed.name} 的源文件记录（${target.slice(0, 12)}）找不到`);
    const visibility = { readers: [principal.id], admins: true, packs: [], shareable: false };
    const run = context.run !== undefined && context.run !== null && RunId.safeParse(context.run).success ? context.run : null;
    const inputs = [`src:${target}`];
    const artifact = await records.artifacts.ingest({
      bytes,
      mediaType: storedRecord.body.media_type,
      origin: { generated: { generator: COMPONENT, inputs } },
      author: { user: null },
      provenanceType: 'declared',
      visibility,
      name: storedRecord.body.name,
      ...(run === null ? {} : { run }),
    });
    if (artifact.body.read_tier !== 'model_readable') {
      return { ok: false, id: bare, reason: `命名文档 ${parsed.name} 的读取档位是“${labelOf('read_tier', artifact.body.read_tier)}”，不交给工作流` };
    }
    return handOver({
      id: bare, document: parsed.name, revision: target, artifact, inputs, visibility, run, startedAt,
      meta: { title: `命名文档 ${parsed.name}`, name: parsed.name, revision: target, size: bytes.byteLength },
      detail: { size: bytes.byteLength, pinned: parsed.sha256 !== null, reader: principal.id, purpose: String(context.purpose ?? '').slice(0, 200) },
    });
  }

  async function handOver({ id, document, revision, artifact, inputs, visibility, run, startedAt, meta: facts, detail }: HandOver): Promise<ExternalRead> {
    const meta = await records.artifacts.ingest({
      bytes: new TextEncoder().encode(JSON.stringify(facts)),
      mediaType: 'application/json',
      origin: { generated: { generator: COMPONENT, inputs } },
      author: { user: null },
      provenanceType: 'declared',
      visibility,
      name: 'doc-meta.json',
      ...(run === null ? {} : { run }),
    });
    const body: ActionBody = {
      action: 'read',
      run,
      item: null,
      inputs,
      component: COMPONENT,
      lease: null,
      started_at: startedAt,
      ended_at: now().toISOString(),
      result: 'completed',
      error_code: null,
      acceptance: null,
      codes: [],
      detail: { ...detail, external: docIdOf(document), name: document, sha256: revision },
    };
    const manifest = await records.store.put<ActionBody>(
      { kind: 'action', schema: RECORD_SCHEMAS.action, provenance: 'observed', body, created_at: body.ended_at, index: [{ key: 'action.kind', value: 'read' }, ...(run === null ? [] : [{ key: 'action.run', value: run }])] },
    );
    return {
      ok: true,
      id,
      revision,
      artifacts: [
        { name: 'original', artifact },
        { name: 'meta', artifact: meta },
      ],
      manifest: manifest.digest,
    };
  }

  return {
    put,
    list: async (): Promise<DocInfo[]> => {
      const pointers = await records.pointers.list('doc:');
      const out: DocInfo[] = [];
      for (const pointer of pointers) {
        const name = pointer.name.slice('doc:'.length);
        const record = docRecord(await records.artifacts.records(pointer.target), name, pointer.target);
        out.push({ name, sha256: pointer.target, size: record?.body.size ?? 0 });
      }
      return out;
    },
    show,
    handOver,
    reader: {
      accepts: async (id: string) => typeof id === 'string' && id.startsWith('doc:doc:'),
      read,
    },
  };
}

/**
 * One ExternalReaderPort over two: ids of the system `doc` go to the named-documents reader, every other id to `other`.
 * For the run engine, beside the knowledge views.
 */
export function routeDocs(docs: ExternalReaderPort, other: ExternalReaderPort): ExternalReaderPort {
  const ours = (id: string): boolean => typeof id === 'string' && id.startsWith('doc:');
  return {
    accepts: (id, context) => (ours(id) ? docs.accepts(id, context) : other.accepts(id, context)),
    read: (id, context) => (ours(id) ? docs.read(id, context) : other.read(id, context)),
  };
}
