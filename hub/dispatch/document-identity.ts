import { isSha256, parseStrictJson, sha256Hex, type RecordsKit, type Principal } from '../records/api.ts';
import { docPointerName, parseDocId } from '../refs/api.ts';
import { at, type ExecutorDefinition } from './definition.ts';
import type { JobBinding, Journal } from './journal.ts';
import type { Exchange } from './transport.ts';

/** The two pointers belong to different originals: a named document and the executor's own precheck answer. */
export type DocumentIdentity = NonNullable<ExecutorDefinition['precheck_context']['document_identity']>;

export interface DocumentIdentityReading {
  slot: string;
  document: string | null;
  matched: boolean | null;
  reference?: string;
}

export interface IdentityDocument {
  document: string;
  bytes: Uint8Array | null;
}

/** A dispatch uses the revision the verified run sealed. An administrator's standalone precheck has no such run. */
export async function identityDocument(records: RecordsKit, binding: JobBinding, name: string): Promise<IdentityDocument | null> {
  const reader = await records.principals.get(binding.input?.user ?? binding.initiated_by);
  if (!reader || reader.disabled) return null;
  const owner: Principal = { id: reader.id, name: reader.name, role: reader.role };
  if (binding.input) {
    const source = binding.input.identity_document;
    if (!source?.external) return null;
    const doc = parseDocId(source.external);
    if (!doc?.sha256 || doc.name !== name || source.reference !== 'src:' + doc.sha256) return null;
    const original = await records.artifacts.sourceForRun(owner, doc.sha256, binding.input.run, { consumer: 'function', record: source.artifact });
    return { document: source.external, bytes: original?.bytes ?? null };
  }
  const head = await records.pointers.get(docPointerName(name));
  if (!head) return null;
  const original = await records.artifacts.source(owner, head.target, { consumer: 'function' });
  return { document: 'doc:doc:' + name + '@' + head.target, bytes: original?.bytes ?? null };
}

/** The document revision identifies the bytes. The value inside those bytes identifies the interface. */
export function compareDocumentIdentity(rule: DocumentIdentity, document: string, bytes: Uint8Array | null, response: unknown): boolean | null {
  if (!bytes || parseDocId(document)?.sha256 !== sha256Hex(bytes)) return null;
  const observed = at(response, rule.observed);
  if (!isSha256(observed)) return null;
  try {
    const expected = at(parseStrictJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), rule.expected);
    return isSha256(expected) ? observed === expected : null;
  } catch {
    return null;
  }
}

/** Keep both source references, never the gateway's raw answer in the member response. */
export async function recordIdentity(journal: Journal, binding: JobBinding, rule: DocumentIdentity, original: IdentityDocument | null, reply: Exchange): Promise<DocumentIdentityReading> {
  const matched = original === null ? null : compareDocumentIdentity(rule, original.document, original.bytes, reply.value);
  const reading = { slot: rule.slot, document: original?.document ?? null, matched, reference: reply.source };
  const sha = original ? parseDocId(original.document)?.sha256 : null;
  const fact = matched === false ? '执行器报告的规则身份与绑定文档不一致' : '未取得可核对的执行器规则身份';
  const next_action = '请管理员核对执行器的规则身份和绑定文档';
  await journal.append(binding, rule.read_index ? `precheck.${rule.read_index}` : 'precheck.evaluated', 'validate', 'completed', {
    document_identity: reading, matched, executor_digest: binding.executor_digest,
    ...(matched === true ? {} : { missing_fact: fact, next_action, member_missing_facts: [{ fact, next_action }] }),
  }, [reply.source, ...(sha ? ['src:' + sha] : [])]);
  return reading;
}
