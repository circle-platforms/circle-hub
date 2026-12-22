// Genuine, complete Hub envelopes only. Uploaded JSON is never an admission credential.
import { isRecord } from './text.ts';
import { canonicalJson } from './canonical-json.ts';
const RECOMPOSE_STAGE = 'recompose';
const RECOMPOSE_AUTHORITY = 'recompose-authority';
const RECOMPOSE_REVIEW = 'recompose-adjudication';
const RECOMPOSE_PRODUCT = 'recompose-product@1';
export const object = (value: any): boolean => isRecord(value);
// The records are of one format since 1.1.3, and a new format is a new major version. A list of versions stood here: it had every version there was,
// refused none that could not be read, and when a new one was left out of it all fifteen recompositions made with it were refused.
export function acceptsPack(reference: string, pack: string): boolean {
    const version = new RegExp('^' + pack + '@1\\.(\\d+)\\.(\\d+)$').exec(reference);
    return version !== null && (Number(version[1]) > 1 || (Number(version[1]) === 1 && Number(version[2]) >= 3));
}
export function envelope(bound: any, kind: string): any | null { return object(bound) && bound.external === null && bound.meta?.kind === kind && typeof bound.meta.record === 'string' && bound.meta.pointer === undefined && bound.model?.kind === kind && object(bound.model.body) ? { body: bound.model.body, reference: 'rec:' + bound.meta.record } : null; }
export function acceptedPair(runInput: any, resultInput: any, pack: string): {
    run: any;
    result: any;
    reference: string;
} | null { const r = envelope(runInput, 'run'), v = envelope(resultInput, 'validation_result'); if (!r || !v || !acceptsPack(r.body.pack, pack) || v.body.schema !== 'validation@1' || v.body.run !== r.body.run || v.body.acceptance !== 'accepted' || v.body.locks?.pack !== r.body.pack || v.body.locks?.pack_digest !== r.body.pack_digest)
    return null; return { run: r.body, result: v.body, reference: v.reference }; }
export function satisfied(result: any, key: string, item?: string) { const rows = item === undefined ? result.cross_item ?? [] : Object.values(result.partitions ?? {}).flatMap((v: any) => Array.isArray(v) ? v : []).find((v: any) => v.item === item)?.requirements?.find((r: any) => r.requirement === key)?.claims ?? []; if (item !== undefined) {
    const row = Object.values(result.partitions ?? {}).flatMap((v: any) => Array.isArray(v) ? v : []).find((v: any) => v.item === item)?.requirements?.find((r: any) => r.requirement === key);
    return row?.status === 'satisfied';
} return rows.some((c: any) => c.requirement === key && c.statement?.verdict === 'pass' && c.validity?.status === 'valid'); }
export function authorityOf(runInput: any, resultInput: any, context: any): any | null { const p = acceptedPair(runInput, resultInput, RECOMPOSE_AUTHORITY); if (!p || !satisfied(p.result, 'authority'))
    return null; const authority = p.run.groups?.find((g: any) => g.kind === RECOMPOSE_PRODUCT)?.authority; if (!authority || authority.scope.product !== context.product || authority.scope.product_pack_digest !== context.product_pack_digest || authority.scope.line !== context.line || authority.scope.root !== context.root)
    return null; return { ...authority, receipt: p.reference }; }
export function reviewSubject(record: any, atom: string) {
    const actions = Array.isArray(record.test_inputs?.actions) ? record.test_inputs.actions : [];
    const matching = actions.filter((a: any) => a.atom_id === atom);
    // Bind a review to the complete set of grouped claims. The later review
    // receipt cannot itself be a premise of the review.
    const details = Array.isArray(record.preconditions)
        ? record.preconditions.find((p: any) => p?.atom_id === atom)?.parts : undefined;
    return {
        test_case_identifier: record.test_case_identifier,
        atom: record.traceability?.source_atoms?.find((a: any) => a.id === atom) ?? null,
        test_objective: record.test_objective,
        expected_results: record.expected_results,
        governing_sources: record.traceability?.governing_sources,
        candidates: record.traceability?.candidates,
        ...(Array.isArray(details) ? { preconditions: details.map((row: any) => {
            if (!object(row)) return row;
            const { adjudicated_by, ...claim } = row;
            return claim;
        }) } : {}),
        adapted: matching.filter((a: any) => a.adaptation).map((a: any) => a.adaptation),
        parameter_bindings: matching.flatMap((a: any) => a.parameter_bindings ?? []),
    };
}
export function reviewedAtom(record: any, atom: string, runInput: any, resultInput: any, sourceRun: string | null, scope: any): any | null { const p = acceptedPair(runInput, resultInput, RECOMPOSE_REVIEW); if (!p)
    return null; const item = p.run.items?.find((i: any) => i.fields?.scope?.product === scope.product && i.fields?.scope?.root === scope.root && i.fields?.scope?.product_pack_digest === scope.product_pack_digest && i.fields?.atom === atom && canonicalJson(i.fields.subject) === canonicalJson(reviewSubject(record, atom))); if (!item || p.run.predecessor !== item.fields.author_run || sourceRun !== p.run.predecessor || !satisfied(p.result, 'decision', item.id))
    return null; const row = Object.values(p.result.partitions ?? {}).flatMap((v: any) => Array.isArray(v) ? v : []).find((i: any) => i.item === item.id); const claim = row?.requirements?.find((r: any) => r.requirement === 'decision')?.claims?.find((c: any) => c.statement?.code === 'accept' && c.warrant?.producer === 'model' && c.warrant?.independence === 'human_non_author' && c.validity?.status === 'valid'); return claim && object(claim.statement.data) ? { ...claim.statement.data, atom, reference: p.reference, reviewer: p.run.runner, model: claim.warrant.id } : null; }
