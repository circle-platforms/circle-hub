// Kits in use (component-kit@1): a program that runs on a test environment, or a set of Python packages for its test hosts, signed where it was
// made. The kit in use is the current revision of the named document kit-component-<family> or kit-libraries-<name> (docs.ts), so an
// administrator puts one in use, and takes it back, with `circle-hub doc put`, and it is in every backup. The Hub checks the shape, the sizes
// and the digests of a kit and not its signature: the keys that count lie on the jump host.
// A run that installs a kit binds kit:component:<family> or kit:libraries:<name>, without a revision. The Hub answers with the request file for
// the gateway, made of the kit in use, the rule registered for the environment and the number of the attempt. Nobody else has a hand in it, and
// its bytes are for functions and for dispatch only.
import { z } from 'zod';
import { PackId, PackVersion, RunId, Sha256 } from '../../contracts/src/common.ts';
import type { ProtocolCode } from '../../contracts/generated/protocol.ts';
import { documentRefusal, type ExecutorRegistry, type KitInUse } from '../dispatch/api.ts';
import type { LeaseService } from '../leases/api.ts';
import type { ExternalRead, ExternalReadContext, ExternalReaderPort } from '../ports.ts';
import { docPointerName, parseDocId } from '../refs/api.ts';
import { sha256Hex, type RecordsKit } from '../records/api.ts';
import { runById, successorsOf } from '../runs/api.ts';
import type { Docs } from './docs.ts';

/** Largest stored kit. A request file has at most 12,000,000 bytes, and what is left of them holds the largest rule (MAX_DOC_BYTES) and the attempt. */
export const MAX_KIT_BYTES = 9_900_000;

type KitFacts = Omit<KitInUse, 'document' | 'since'>;

const NAME = '[a-z0-9-]{1,40}';
const KIT_DOCUMENT = new RegExp(`^kit-(component|libraries)-(${NAME})$`);
const KIT_INPUT = new RegExp(`^kit:(component|libraries):(${NAME})$`);
export const isKitDocument = (name: string): boolean => KIT_DOCUMENT.test(name);
const documentOf = (kit: { kind: string; name: string }): string => `kit-${kit.kind}-${kit.name}`;

const Name = z.string().regex(new RegExp(`^${NAME}$`)), Plain = z.string().regex(/^[A-Za-z0-9_+-][A-Za-z0-9._+-]{0,199}$/);
const KitFile = z.strictObject({ schema: z.literal('component-kit-file@1'), kit_b64: z.string().min(1), sig_b64: z.string().min(1), files: z.record(z.string(), z.string()) });
type KitFile = z.infer<typeof KitFile>;
// Every member is one that the program on the jump host takes, and none is left out that it wants: it refuses a kit with another one each time that it is sent.
const common = { schema: z.literal('component-kit@1'), release: Plain }, file = { path: Plain, sha256: Sha256, size: z.number().int().nonnegative() };
const KitManifest = z.discriminatedUnion('kind', [
  z.strictObject({ ...common, kind: z.literal('component'), family: Name, needs: z.record(PackId, PackVersion).refine((needs) => Object.keys(needs).length === 1), cleanup: z.unknown().optional(), files: z.array(z.strictObject(file)).min(1) }),
  z.strictObject({ ...common, kind: z.literal('libraries'), name: Name, python: z.string().min(1), files: z.array(z.strictObject({ ...file, package: z.string().min(1), version: z.string().min(1) })).min(1) }),
]);

type KitReading = { ok: true; kit: KitFacts; file: KitFile } | { ok: false; reason: string; english: string };

/** The bytes of a base64 text, null when it is not written as base64 is: a lenient reader and a strict one would see two files. */
function decoded(text: string): Buffer | null {
  const bytes = Buffer.from(text, 'base64');
  return bytes.toString('base64') === text ? bytes : null;
}
const parsed = (bytes: Uint8Array): unknown => { try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { return undefined; } };

/** The kit in the bytes of a named document, or why they are none. */
export function readKit(document: string, bytes: Uint8Array): KitReading {
  const refused = (where: string): KitReading => ({ ok: false, reason: `安装包 ${document} 不合格式：${where}`, english: `The kit ${document} does not have the right form: ${where}` });
  const at = (part: string, error: z.ZodError): string => [...new Set(error.issues.map((issue) => `${part}/${issue.path.join('/')}`))].slice(0, 5).join(', ').slice(0, 500);
  const file = KitFile.safeParse(parsed(bytes));
  if (!file.success) return refused(at('', file.error));
  const manifestBytes = decoded(file.data.kit_b64);
  if (manifestBytes === null) return refused('/kit_b64');
  if (decoded(file.data.sig_b64) === null) return refused('/sig_b64');
  const read = KitManifest.safeParse(parsed(manifestBytes));
  if (!read.success) return refused(at('kit.json', read.error));
  const manifest = read.data, listed = new Set(manifest.files.map((one) => one.path));
  const wrong = [...Object.keys(file.data.files).filter((path) => !listed.has(path)), ...(listed.size === manifest.files.length ? [] : ['kit.json/files']), ...manifest.files.filter((one) => {
    const content = Object.hasOwn(file.data.files, one.path) ? decoded(file.data.files[one.path]!) : null;
    return content === null || content.byteLength !== one.size || sha256Hex(content) !== one.sha256;
  }).map((one) => one.path)];
  if (wrong.length > 0) {
    const names = wrong.slice(0, 5).join(', ').slice(0, 500);
    return { ok: false, reason: `安装包 ${document} 里的文件和 kit.json 列的不一致：${names}`, english: `Files of the kit ${document} are not those that its kit.json lists: ${names}` };
  }
  const kit: KitFacts = { kind: manifest.kind, name: manifest.kind === 'component' ? manifest.family : manifest.name, release: manifest.release, kit_sha256: sha256Hex(manifestBytes), needs: manifest.kind === 'component' ? manifest.needs : {} };
  if (documentOf(kit) !== document) return { ok: false, reason: `这个安装包的文档名应当是 ${documentOf(kit)}，不是 ${document}`, english: `The document of this kit has to be named ${documentOf(kit)}, not ${document}` };
  return { ok: true, kit, file: file.data };
}

export interface Kits {
  /** Every kit in use, by the name of its document. */
  kitsInUse(): Promise<KitInUse[]>;
  /** Answers kit:component and kit:libraries for a run that is being started. */
  reader: ExternalReaderPort;
}

export interface KitsDeps {
  records: RecordsKit;
  docs: Pick<Docs, 'handOver'>;
  executors: Pick<ExecutorRegistry, 'bookingExecutors' | 'bindings' | 'readSource'>;
  /** The leases are made after the readers; absent in an assembly without them. */
  leases: () => Pick<LeaseService, 'holderSnapshot'> | undefined;
  log: (line: string) => void;
  now?: () => Date;
}

const ASK_ADMINISTRATOR = '请管理员检查这套环境安装执行器的登记';

export function createKits(deps: KitsDeps): Kits {
  const { records } = deps, now = deps.now ?? (() => new Date());
  /** What was read of a stored file, by its digest. */
  const known = new Map<string, KitFacts>();

  async function kitsInUse(): Promise<KitInUse[]> {
    const out: KitInUse[] = [];
    for (const pointer of await records.pointers.list(docPointerName('kit-'))) {
      const document = pointer.name.slice(docPointerName('').length);
      if (!isKitDocument(document)) continue;
      let kit = known.get(pointer.target);
      if (kit === undefined) {
        const bytes = await records.artifacts.trustedBytes(pointer.target);
        const reading = bytes === null ? null : readKit(document, bytes);
        // Only a Hub from before the kits stores such a document unchecked.
        if (!reading?.ok) { deps.log(reading?.reason ?? `安装包 ${document} 的字节不在对象库里`); continue; }
        known.set(pointer.target, kit = reading.kit);
      }
      out.push({ document, ...kit, since: pointer.moved_at });
    }
    return out;
  }

  async function read(id: string, context: ExternalReadContext): Promise<ExternalRead> {
    const startedAt = now().toISOString(), reader = context.principal;
    const refused = (code: ProtocolCode, message: string, fix: string): ExternalRead => ({ ok: false, id, reason: message, inputError: { code, message, fix } });
    const asked = KIT_INPUT.exec(id);
    if (asked === null) return refused('SUBMISSION_SCHEMA_VIOLATION', `${id.slice(0, 80)} 不是安装包输入的写法`, '写 kit:component:<组件名> 或 kit:libraries:<库组名>，不写版本：装的是 Hub 上在用的那一份');
    const { run, workflow } = context;
    const booking = context.predecessor == null ? null : await runById(records.store, context.predecessor);
    const leases = deps.leases();
    if (booking === null || leases === undefined || workflow === undefined || !RunId.safeParse(run).success) return refused('SUBMISSION_SCHEMA_VIOLATION', '安装包只交给接在测试环境预订后面的安装运行', '在 predecessor 里写这次预订的运行号后重新开始');
    const covering = await deps.executors.bookingExecutors(reader, booking.body, workflow, leases, now(), context.adminNote ?? (() => {}));
    if (!Array.isArray(covering)) return refused(covering.code as ProtocolCode, covering.message, covering.fix ?? ASK_ADMINISTRATOR);
    if (covering.length !== 1 || covering[0]!.documents.manifest === null) return refused('SOURCE_ABSENT', `这次预订的测试环境要有恰好一份启用的安装执行器，登记的清单和预订用的相同；现在覆盖它的有 ${covering.length} 份`, ASK_ADMINISTRATOR);

    const document = documentOf({ kind: asked[1]!, name: asked[2]! });
    const pointer = await records.pointers.get(docPointerName(document));
    if (pointer === null) return refused('SOURCE_ABSENT', `Hub 上没有在用的安装包 ${document}`, '请管理员用 circle-hub doc put 放上这个安装包');
    const stored = await records.artifacts.trustedBytes(pointer.target);
    const reading = stored === null ? null : readKit(document, stored);
    if (!reading?.ok) return refused('SOURCE_INTEGRITY_UNPROVEN', reading?.reason ?? `安装包 ${document} 的字节不在对象库里`, '请管理员用 circle-hub doc put 重新放一次这个安装包');
    const { kit, file } = reading, inputs = [`src:${pointer.target}`];

    let rule: { name: string; sha256: string; bytes: Uint8Array } | null = null;
    if (kit.kind === 'component') {
      const { executor: { definition }, documents } = covering[0]!, declared = definition.precheck_context.component?.rule, found = declared === undefined ? null : parseDocId(documents.inputs[declared.slot] ?? '');
      if (declared === undefined || found === null) return refused('SOURCE_READ_FAILED', '安装执行器的登记没有写明哪一份文档是这套环境的执行器规则', ASK_ADMINISTRATOR);
      // The new rule goes where this one was read, and it has to be able to.
      const readers = await deps.executors.bookingExecutors(reader, booking.body, declared.workflow, leases, now(), context.adminNote ?? (() => {}));
      const refusal = await documentRefusal(deps.executors, definition, declared.slot, Array.isArray(readers) ? readers.map((one) => one.executor.definition) : []);
      if (refusal !== undefined) return refused('SOURCE_READ_FAILED', refusal.fact, refusal.next_action);
      const bytes = found.sha256 === null ? null : await records.artifacts.trustedBytes(found.sha256);
      if (bytes === null) return refused('SOURCE_INTEGRITY_UNPROVEN', `执行器规则 ${found.name} 的字节不在对象库里`, '请管理员从备份恢复这份命名文档后重读');
      rule = { name: found.name, sha256: found.sha256!, bytes };
      inputs.push(`src:${rule.sha256}`);
    }
    const attempt = 1 + (await successorsOf(records.store, booking.body.run)).filter((one) => one.body.pack.split('@')[0] === workflow).length;
    // The rule goes in as it is registered, byte for byte: its digest is worked out from its values, and a number written anew could be another one.
    const open = JSON.stringify({ schema: `${workflow}@1`, attempt, kit_b64: file.kit_b64, sig_b64: file.sig_b64, files: file.files });
    const bytes = rule === null ? Buffer.from(open) : Buffer.concat([Buffer.from(`${open.slice(0, -1)},"registered_rule":`), rule.bytes, Buffer.from('}')]);
    const visibility = { readers: [reader.id], admins: true, packs: [], shareable: false };
    const artifact = await records.artifacts.ingest({
      bytes, mediaType: 'application/json', name: `${document}-request.json`, run: run!, visibility, readTier: 'function_bytes_only',
      origin: { generated: { generator: 'server.docs@1', inputs } }, author: { user: null }, provenanceType: 'declared',
    });
    const facts = { kind: kit.kind, name: kit.name, release: kit.release, kit_sha256: kit.kit_sha256, attempt };
    return deps.docs.handOver({
      id, document, revision: pointer.target, artifact, inputs, visibility, run: run!, startedAt,
      meta: { title: `安装包 ${kit.name} ${kit.release}`, ...facts },
      detail: { size: bytes.byteLength, reader: reader.id, purpose: String(context.purpose ?? '').slice(0, 200), kit: facts, request: artifact.body.sha256, ...(rule === null ? {} : { rule: { name: rule.name, sha256: rule.sha256 } }) },
    });
  }

  return { kitsInUse, reader: { accepts: async (id: string) => id.startsWith('kit:'), read } };
}

/** The kits beside the other readers of the run engine, as routeDocs does it for the named documents. */
export function routeKits(kits: ExternalReaderPort, other: ExternalReaderPort): ExternalReaderPort {
  const of = (id: string): ExternalReaderPort => (typeof id === 'string' && id.startsWith('kit:') ? kits : other);
  return { accepts: (id, context) => of(id).accepts(id, context), read: (id, context) => of(id).read(id, context) };
}
