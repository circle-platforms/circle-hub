import { sha256Hex, type ActionBody, type Principal } from '../records/api.ts';
import { at, type ExecutorDefinition } from './definition.ts';
import { eventOf, type Event, type JobBinding } from './journal.ts';
import { RpcClient, ToolReplyError, object } from './transport.ts';
import { parseReply, captureText, type BedRead, type BedReport, type Canonical } from './bed-state.ts';
import type { DispatchService } from './service.ts';

interface BedContext extends Pick<DispatchService, 'options' | 'journal' | 'registry' | 'getBaseline' | 'now'> {
  latestExecutorHold(executor: string): Promise<{ job: string; bed: string; state: string } | null>;
  frozenValue(binding: JobBinding, d: ExecutorDefinition, pointer: string): Promise<unknown>;
  readBed(binding: JobBinding, d: ExecutorDefinition, client: RpcClient, context: Record<string, unknown>, when: 'pre' | 'post'): Promise<BedRead[]>;
  noteBed(binding: JobBinding, when: 'pre' | 'post', bed: string, reads: readonly BedRead[], differences: BedReport['differences']): Promise<Record<string, Canonical>>;
  openBedHold(bed: string): Promise<{ job: string; pre: Record<string, Canonical>; pre_reads?: BedRead[] } | null>;
  effectivelyComplete(job: string): Promise<boolean>;
  restoredReport(job: string): Promise<BedReport | null>;
}

export async function frozenValue(this: BedContext, binding: JobBinding, d: ExecutorDefinition, pointer: string): Promise<unknown> {
    if (!d.manifest_sha256) return undefined;
    const owner = await this.options.records.principals.get(binding.user);
    if (!owner || owner.disabled) return undefined;
    let source;
    try { source = await this.options.records.artifacts.source(owner, d.manifest_sha256, { consumer: 'function' }); } catch { return undefined; }
    if (!source?.bytes || sha256Hex(source.bytes) !== d.manifest_sha256) return undefined;
    try { return at(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(source.bytes)), pointer); } catch { return undefined; }
  }

export async function readBed(this: BedContext, binding: JobBinding, d: ExecutorDefinition, client: RpcClient, context: Record<string, unknown>, when: 'pre' | 'post'): Promise<BedRead[]> {
    const spec = d.bed_state;
    if (!spec) return [];
    const reads: BedRead[] = [];
    for (const item of spec.items) {
      try {
        const response = await client.declaredRead(item.call, context, `bed.${when}.${item.id}`);
        const raw = at(response.value, item.output ?? '/output') ?? at(response.value, '/output');
        const text = typeof raw === 'string' ? captureText(raw, item.lead, item.trail) : undefined;
        let sha256: string | undefined;
        let reference: string | undefined;
        if (text !== undefined) {
          const textBytes = new TextEncoder().encode(text);
          sha256 = sha256Hex(textBytes);
          const artifact = await this.options.records.artifacts.ingest({
            bytes: textBytes,
            mediaType: 'text/plain',
            origin: { upload: { session: `bed-${when}` } },
            author: { user: binding.user },
            provenanceType: 'observed',
            visibility: { readers: [binding.user], admins: true, packs: [], shareable: false },
          });
          reference = `art:${artifact.body.sha256}`;
        }
        const canonical = item.parser ? parseReply(item, response.value) : undefined;
        if (text !== undefined) {
          reads.push({
            id: item.id,
            ok: true,
            text,
            sha256,
            reference,
            canonical: canonical ?? { kind: 'address_table', addresses: [] },
            value: response.value,
            source: response.source,
          });
        } else if (canonical !== null && canonical !== undefined) {
          reads.push({
            id: item.id,
            ok: true,
            canonical,
            value: response.value,
            source: response.source,
          });
        } else {
          reads.push({ id: item.id, ok: false, value: response.value, source: response.source });
        }
      } catch (error) {
        reads.push({ id: item.id, ok: false, source: error instanceof ToolReplyError ? error.source : null });
      }
    }
    return reads;
  }

export async function noteBed(this: BedContext, binding: JobBinding, when: 'pre' | 'post', bed: string, reads: readonly BedRead[], differences: BedReport['differences']): Promise<Record<string, Canonical>> {
    const canonical = Object.fromEntries(reads.flatMap(read => read.ok ? [[read.id, read.canonical] as const] : []));
    const sources = reads.flatMap(read => read.source ? [read.source] : []);
    await this.journal.append(binding, 'bed_snapshot', 'read', 'completed', { when, bed, canonical, differences, sources, reads }, sources);
    return canonical;
  }

export async function openBedHold(this: BedContext, bed: string): Promise<{ job: string; pre: Record<string, Canonical>; pre_reads?: BedRead[] } | null> {
    const rows = await this.options.records.store.findMany<ActionBody>({ kind: 'action', key: 'dispatch.phase', values: ['bed_hold'] });
    const mine = rows.filter(row => row.body.detail.bed === bed).sort((left, right) => left.created_at < right.created_at ? -1 : left.created_at > right.created_at ? 1 : 0);
    const last = mine.at(-1);
    const pre = last?.body.detail.pre;
    if (!last || last.body.detail.state !== 'open' || !pre || typeof pre !== 'object' || Array.isArray(pre) || typeof last.body.detail.job !== 'string') return null;
    return { job: last.body.detail.job, pre: pre as Record<string, Canonical>, pre_reads: last.body.detail.pre_reads as BedRead[] | undefined };
  }

export async function latestExecutorHold(this: BedContext, executor: string): Promise<{ job: string; bed: string; state: string } | null> {
    const isHold = (row: Event) => row.body.detail.phase === 'bed_hold' && typeof row.body.detail.bed === 'string' && typeof row.body.detail.job === 'string' && typeof row.body.detail.state === 'string';
    let last = await this.journal.newest('bed_hold', [{ key: 'dispatch.executor', value: executor }]);
    if (last === undefined || last && !isHold(last)) {
      const rows = await this.options.records.store.findMany<ActionBody>({ kind: 'action', key: 'dispatch.executor', values: [executor] });
      last = rows.filter(isHold).sort((left, right) => left.created_at < right.created_at ? -1 : left.created_at > right.created_at ? 1 : 0).at(-1) ?? null;
    }
    if (!last) return null;
    return { job: String(last.body.detail.job), bed: String(last.body.detail.bed), state: String(last.body.detail.state) };
  }

export async function clearBedHold(this: BedContext, by: Principal, executor: string, reason: string): Promise<{ cleared: false } | { cleared: true; job: string; bed: string }> {
    await this.registry.admin(by);
    if (!reason.trim() || reason.includes('\n') || reason.includes('\r')) throw new Error('结清理由必须是一行非空说明');
    const text = reason.trim();
    const open = await this.latestExecutorHold(executor);
    if (!open || open.state !== 'open') return { cleared: false };
    const binding = await this.journal.binding(open.job);
    await this.journal.append(binding, 'bed_hold', 'validate', 'completed', { bed: open.bed, state: 'clear', method: 'admin', reason: text, cleared_by: by.id, held_job: open.job });
    return { cleared: true, job: open.job, bed: open.bed };
  }

export async function gateBed(this: BedContext, _binding: JobBinding, _d: ExecutorDefinition, _client: RpcClient, _context: Record<string, unknown>): Promise<void> {
    // Owner decision: verbatim bed baseline snapshot comparison and bed_hold lockout are removed;
    // device cleanliness and configuration reset are handled by jump-host init.conf, per-case clear.py,
    // plan cleanup steps, and empty-config upgrades.
    return;
  }

export async function effectivelyComplete(this: BedContext, job: string): Promise<boolean> {
    const end = eventOf(await this.journal.events(job), 'complete');
    return end?.body.detail.done === true && end.body.detail.outcome === 'effective';
  }

export async function restoredReport(this: BedContext, job: string): Promise<BedReport | null> {
    if (!await this.effectivelyComplete(job)) return null;
    const snap = [...await this.journal.events(job)].reverse().find(event => event.body.detail.phase === 'bed_snapshot' && event.body.detail.when === 'post' && Array.isArray(event.body.detail.differences) && event.body.detail.differences.length === 0 && Array.isArray(event.body.detail.reads) && event.body.detail.reads.length > 0 && event.body.detail.reads.every(read => object(read) && read.ok === true));
    if (!snap) return null;
    return { bed: typeof snap.body.detail.bed === 'string' ? snap.body.detail.bed : '', pre: 'passed', recovery: 'restored', differences: [], originals: { pre: [], post: [] }, limits: [], next_action: null };
  }

export async function finishBed(this: BedContext, _binding: JobBinding, _d: ExecutorDefinition, _client: RpcClient, _context: Record<string, unknown>): Promise<BedReport | null> {
    // Owner decision: post-dispatch verbatim bed_state diffing and bed_hold lockout are removed.
    return null;
  }
