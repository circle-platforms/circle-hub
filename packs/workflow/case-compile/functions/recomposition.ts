import type { RequirementStatus, Verdict } from '../../../../contracts/generated/vocabulary.ts';
import { createHash } from 'node:crypto';
import { canonicalJson } from './canonical-json.ts';
// Consume an admitted case artifact, not a review receipt or a self-described upload.
import { acceptedPair, acceptsPack, envelope, object } from './recompose-evidence.ts';
import { listedEnglish, refusalEnglish, shownEnglish, PLAN_DATA, listed, refusalText, shownValue, type RefusalForm } from './refusal-form.ts';
import T from '../tables/recompose-format.json' with { type: 'json' };
import type { PlanSlots } from './slots.ts';
export function admittedRecomposition(runInput: any, resultInput: any, context: any, source: string, node: string) {
    const pair = acceptedPair(runInput, resultInput, T.packs.stage);
    if (!pair || pair.run.product !== context.product || pair.run.product_pack_digest !== context.product_pack_digest)
        return null;
    const target = pair.run.items?.find((i: any) => i.fields?.source_ref === source && i.fields?.node === node);
    if (!target)
        return null;
    const row = Object.values(pair.result.partitions ?? {}).flatMap((v: any) => Array.isArray(v) ? v : []).find((i: any) => i.item === target.id), requirement = row?.requirements?.find((r: any) => r.requirement === 'record');
    if (requirement?.status !== 'satisfied')
        return null;
    const claim = requirement.claims?.find((c: any) => c.warrant?.producer === 'model' && c.validity?.status === 'valid' && c.statement?.data?.schema === T.record && c.statement.data.test_case_identifier?.source_ref === source && c.statement.data.test_case_identifier?.node === node);
    const record = claim?.statement.data;
    if (!record || record.status !== 'pass' || (record.predecessor ?? null) !== (pair.run.predecessor ?? null))
        return null;
    return { record, receipt: pair.reference, run: pair.run.run, source, conditional_on_judgment: true, record_sha256: recordSha256(record) };
}
export function recordSha256(record: unknown): string {
    return createHash('sha256').update(canonicalJson(record), 'utf8').digest('hex');
}
export interface LateMarker { slot: string; run: string; source: string; node: string }
export type WaitingState = 'no_result' | 'uncovered' | Extract<RequirementStatus, 'unsatisfied' | 'pending'> | 'inconc';
export interface RecompositionWaiting { run: string; result: string | null; state: WaitingState; item: string | null; autoid?: string; missing?: string }
export interface LateResult { run: string; input: unknown; missing?: string }

export function lateRecomposition(runInput: any, late: LateResult, context: any, source: string, node: string, autoid?: string): Record<string, unknown> {
    const proof = admittedRecomposition(runInput, late.input, context, source, node);
    if (proof)
        return { recomposition: { ...proof, late: true } };
    const found = diagnose(runInput, late.input, context, source, node, late);
    return {
        recomposition_problem: found.text,
        ...(found.waiting ? { recomposition_waiting: { run: late.run, result: object(late.input) && typeof (late.input as any).meta?.record === 'string' ? 'rec:' + (late.input as any).meta.record : null, state: found.waiting, item: found.item, ...(autoid !== undefined ? { autoid } : {}), ...(late.missing !== undefined ? { missing: late.missing } : {}) } satisfies RecompositionWaiting } : {}),
    };
}
export function recompositionProblem(runInput: any, resultInput: any, context: any, source: string, node: string, late?: { run: string; missing?: string }): string {
    return diagnose(runInput, resultInput, context, source, node, late).text;
}
function diagnose(runInput: any, resultInput: any, context: any, source: string, node: string, late?: { run: string; missing?: string }): { text: string; waiting: WaitingState | null; item: string | null } {
    const problem = (text: string) => ({ text, waiting: null, item: null });
    const run = envelope(runInput, 'run'), result = envelope(resultInput, 'validation_result');
    const kindOf = (bound: any) => object(bound) ? (bound.meta?.kind ?? bound.model?.kind ?? '原件') : '未绑定';
    const named = (bound: any) => object(bound) && typeof bound.meta?.record === 'string' ? `rec:${bound.meta.record.slice(0, 12)}…` : '';
    const same = object(runInput) && object(resultInput) && typeof runInput.meta?.record === 'string' && runInput.meta?.record === resultInput.meta?.record;
    const how = 'recomposition_run 绑重组运行的运行记录（rec:），recomposition_result 绑重组运行号（run_…，Hub 换成该运行已受理的结果）';
    if (!run) return problem(`recomposition_run 绑的是 ${kindOf(runInput)} 记录 ${named(runInput)}，不是重组运行的运行记录${same ? '：两个槽写成了同一个引用' : ''}；${how}`);
    const targetOf = () => run.body.items?.find((i: any) => i.fields?.source_ref === source && i.fields?.node === node);
    if (late) {
        if (run.body.run !== late.run) return problem(`recomposition_run 是重组运行 ${run.body.run} 的运行记录，recomposition_result 绑的却是重组运行 ${late.run}；两个槽写同一个重组运行，用 open-compile 重开脚本编写运行`);
        if (!acceptsPack(run.body.pack, T.packs.stage)) return problem('这份重组后的用例使用的 skill 版本不受支持；请使用当前 skill 重新做用例重组');
        if (run.body.product !== context.product || run.body.product_pack_digest !== context.product_pack_digest) return problem(`重组运行 ${run.body.run} 的产品或产品包与本运行不同；按本运行的产品和构建重新重组`);
        if (!targetOf()) return problem(`重组运行 ${run.body.run} 里没有这条用例（脑图节点 ${node}）；用同一份脑图原件重组`);
    }
    const target = targetOf();
    if (!result) {
        if (late && resultInput == null) return { text: `重组运行 ${late.run} 还没有已受理提交${late.missing ? `（Hub 的答复：${late.missing}）` : ''}；等这一条在重组运行 ${late.run} 单条提交并被受理`, waiting: 'no_result', item: target?.id ?? null };
        return problem(`recomposition_result 绑的是 ${kindOf(resultInput)} ${named(resultInput)}，不是重组运行已受理的结果；${how}`);
    }
    if (!acceptsPack(run.body.pack, T.packs.stage)) return problem('这份重组后的用例使用的 skill 版本不受支持；请使用当前 skill 重新做用例重组');
    if (result.body.schema !== 'validation@1' || result.body.run !== run.body.run) return problem(`recomposition_result 不是重组运行 ${run.body.run} 的结果（它属于 ${result.body.run}）`);
    if (result.body.acceptance !== 'accepted') return problem(`重组运行 ${run.body.run} 的这份结果没有被受理；按它的回执改正重新提交，受理后再绑定`);
    if (result.body.locks?.pack !== run.body.pack || result.body.locks?.pack_digest !== run.body.pack_digest) return problem(`重组结果锁定的包和重组运行 ${run.body.run} 的包不一致`);
    if (run.body.product !== context.product || run.body.product_pack_digest !== context.product_pack_digest) return problem(`重组运行 ${run.body.run} 的产品或产品包与本运行不同；按本运行的产品和构建重新重组`);
    if (!target) return problem(`重组运行 ${run.body.run} 里没有这条用例（脑图节点 ${node}）；用同一份脑图原件重组`);
    const row = Object.values(result.body.partitions ?? {}).flatMap((v: any) => Array.isArray(v) ? v : []).find((i: any) => i.item === target.id);
    const status = row?.requirements?.find((r: any) => r.requirement === 'record')?.status;
    if (status !== 'satisfied') {
        if (!late) return problem(`重组运行 ${run.body.run} 里这条用例的 record 要求没有满足；按重组回执补齐后重新提交`);
        const state = status === 'unsatisfied' ? 'unsatisfied' : status === 'pending' ? 'pending' : 'uncovered';
        return { text: `重组运行 ${run.body.run} 最近受理的结果 ${result.reference.slice(0, 16)}… 里${state === 'uncovered' ? `没有这一条（条目 ${target.id}）的 record 要求` : `这一条（条目 ${target.id}）的 record 要求 status 为 ${state}`}；等这一条在重组运行 ${run.body.run} 单条提交并被受理`, waiting: state, item: target.id };
    }
    const claim = row.requirements.find((r: any) => r.requirement === 'record').claims?.find((c: any) => c.warrant?.producer === 'model' && c.validity?.status === 'valid' && c.statement?.data?.schema === T.record && c.statement.data.test_case_identifier?.source_ref === source && c.statement.data.test_case_identifier?.node === node);
    if (late && claim?.statement.data.status === 'inconc') return { text: `重组运行 ${run.body.run} 最近受理的结果 ${result.reference.slice(0, 16)}… 里这一条（条目 ${target.id}）的记录 status 为 inconc；等这一条补齐后在重组运行 ${run.body.run} 单条提交并被受理`, waiting: 'inconc', item: target.id };
    return problem('重组记录不完整，或它的前驱与重组运行不同；按重组回执补齐后重新提交');
}

const DECLARED = PLAN_DATA + '/recomposition';
const DISCLOSED = '/fields/recomposition';
const LATE_DISCLOSED = '/late/recomposition';

/** message is for the people who read the Hub, english for the model that writes the plan. */
export interface RecompositionGap { message: string; english: string; verdict: Extract<Verdict, 'inconc' | 'fail'> }
export function recompositionGaps(slots: PlanSlots, proof: any, where: { item?: string } = {}): RecompositionGap[] {
    if (!proof)
        return [];
    const issues: RecompositionGap[] = [], use = slots.recomposition;
    // Both readers are given the same place and the same allowed values, unless the English form has its own.
    const note = (form: RefusalForm, english: RefusalForm, verdict: RecompositionGap['verdict'] = 'inconc') => issues.push({ message: refusalText(form), english: refusalEnglish({ place: form.place, allowed: form.allowed, ...english }), verdict });
    const expects = slots.expects.map((e, i) => ({ ...e, identity: e.id ?? String(i + 1), index: i }));
    const slotsRead = (): any[] => proof.record?.expected_results?.slots ?? [];
    const atomOf = (slot: any) => !use ? proof.record?.traceability?.source_atoms?.find?.((a: any) => a.id === slot.atom_id) : proof.record.traceability.source_atoms.find((a: any) => a.id === slot.atom_id);
    const serving = (slot: any): string[] => { const atom = atomOf(slot); return expects.filter(e => e.quote?.reference === atom?.quote_ref && e.quote?.text === atom?.text && (slot.criterion_id === undefined || e.criterion === slot.criterion_id)).map(e => e.identity); };
    const late = proof.late === true, digestOf = (): string => typeof proof.record_sha256 === 'string' ? proof.record_sha256 : recordSha256(proof.record);
    const file = late
        ? (where.item === undefined ? '运行目录的 late.json 里本条目的 ' : `运行目录的 late.json 里 items 中 id 为 ${where.item} 的条目的 `)
        : (where.item === undefined ? '冻结条目文件 items/<序号>.json ' : `冻结条目文件 items/<序号>.json（里面的 id 是 ${where.item}）`);
    const at = late ? LATE_DISCLOSED : DISCLOSED;
    const disclosed = late
        ? `${file}${at}（late.json 由 download-run.ts 或 refresh-late.ts 写，是 Hub 这次检查时取的最近受理的重组结果）：record_sha256 在 ${at}/record_sha256，case_id 在 ${at}/record/test_case_identifier/id，预期结果判断依据在 ${at}/record/expected_results/slots，receipt 在 ${at}/receipt（只披露，不检查）`
        : `${file}的 ${DISCLOSED}：receipt 在 ${DISCLOSED}/receipt，case_id 在 ${DISCLOSED}/record/test_case_identifier/id，预期结果判断依据在 ${DISCLOSED}/record/expected_results/slots`;
    const found = late
        ? `${at} of ${where.item === undefined ? 'this item' : `the item with id ${where.item}`} in late.json of the run directory, which download-run.ts or refresh-late.ts writes with the latest accepted result of the recomposition that the Hub took for this check: record_sha256 is at ${at}/record_sha256, case_id at ${at}/record/test_case_identifier/id, the expected-result slots at ${at}/record/expected_results/slots, receipt at ${at}/receipt (disclosed only, not checked)`
        : `${at} of the frozen item file items/<n>.json${where.item === undefined ? '' : ` (its id is ${where.item})`}: receipt is at ${at}/receipt, case_id at ${at}/record/test_case_identifier/id, the expected-result slots at ${at}/record/expected_results/slots`;
    const ids = 'in a flat plan the position in expects from 1, written as a string; in blocks the id of the assertion itself';
    const sentence = (slot: any) => { const atom = atomOf(slot); return `reference ${shownValue(atom?.quote_ref)}，text ${shownValue(atom?.text)}`; };
    const quoted = (slot: any) => { const atom = atomOf(slot); return `reference ${shownEnglish(atom?.quote_ref)}, text ${shownEnglish(atom?.text)}`; };
    if (!use) {
        const rows = slotsRead().map(slot => ({ slot: slot.slot_id, assertions: serving(slot), sentence: sentence(slot), quoted: quoted(slot) }));
        const declaration = (none: string) => JSON.stringify({ receipt: proof.receipt, ...(late ? { record_sha256: digestOf() } : {}), case_id: proof.record?.test_case_identifier?.id, slots: rows.map(row => ({ slot: row.slot, assertions: row.assertions.length ? row.assertions : [none] })), rebindings: [] });
        note({
            what: '自动化用例没有声明它消费的重组记录（recomposition）',
            place: DECLARED,
            seen: '没有这个字段',
            also: [
                `值都在${disclosed}；编写简报 briefs/<序号>.md 的自动化用例文件外壳里已经填好同样的 recomposition`,
                `各预期结果判断依据可用的断言 id（引文与它的用例原句相同，平面的自动化用例是 expects 从 1 起的序号写成字符串，分块的是断言自己的 id）：${rows.map(row => row.assertions.length ? `${row.slot} 用 ${listed(row.assertions)}` : `${row.slot} 本条自动化用例没有断言引用它的用例原句（${row.sentence}），先写这样的断言`).join('，')}`,
            ],
            next: `在 ${PLAN_DATA} 里加上 "recomposition": ${declaration('<断言 id>')}`,
        }, {
            what: 'the plan does not declare in recomposition which recomposition record it uses',
            seen: 'nothing',
            also: [
                `The values are in ${found}. The outline of the plan file in the authoring brief briefs/<n>.md has the same recomposition filled in`,
                `The assertions each expected-result slot can take, by id (their quote is the sentence of the case for that slot; ${ids}): ${rows.map(row => row.assertions.length ? `${row.slot} takes ${listedEnglish(row.assertions)}` : `${row.slot} has no assertion in this plan that quotes its sentence (${row.quoted}), so write one first`).join('; ')}`,
            ],
            next: `add to ${PLAN_DATA} "recomposition": ${declaration('<assertion id>')}`,
        });
        return issues;
    }
    const wrongReceipt = !late && use.receipt !== proof.receipt;
    const wrongDigest = late ? use.record_sha256 !== digestOf() : use.record_sha256 !== undefined && use.record_sha256 !== digestOf();
    const caseId = wrongReceipt || wrongDigest ? proof.record?.test_case_identifier?.id : proof.record.test_case_identifier.id;
    if (wrongReceipt || wrongDigest || use.case_id !== caseId) {
        const wrongCase = use.case_id !== caseId, digest = wrongDigest ? digestOf() : '';
        const names = [wrongReceipt ? 'receipt' : '', wrongDigest ? 'record_sha256' : '', wrongCase ? 'case_id' : ''].filter(Boolean);
        const places = names.map(name => `${DECLARED}/${name}`);
        note({
            what: `recomposition 的 ${names.join('、')} 不是本条用例已受理的重组记录的，不能用评审或别的用例的替代`,
            place: places.join('、'),
            seen: [wrongReceipt ? `receipt ${shownValue(use.receipt)}` : '', wrongDigest ? `record_sha256 ${shownValue(use.record_sha256)}` : '', wrongCase ? `case_id ${shownValue(use.case_id)}` : ''].filter(Boolean).join('，'),
            allowed: [wrongReceipt ? `receipt 只能是 ${shownValue(proof.receipt)}` : '', wrongDigest ? `record_sha256 只能是 ${shownValue(digest)}` : '', wrongCase ? `case_id 只能是 ${shownValue(caseId)}` : ''].filter(Boolean),
            also: [`这些值披露在${disclosed}`, ...(late && wrongDigest ? ['这一条的重组记录按 record_sha256 检查：同一重组运行里别的用例被受理只换 receipt，不换这个值；这个值变了，说明这一条的重组记录重新被受理过，自动化用例要按新记录检查改写'] : [])],
            next: '照允许的值改写',
        }, {
            what: `recomposition does not have the ${names.join(' and ')} of the accepted recomposition record of this case; a review or the record of another case is no substitute`,
            place: places.join(', '),
            seen: [wrongReceipt ? `receipt ${shownEnglish(use.receipt)}` : '', wrongDigest ? `record_sha256 ${shownEnglish(use.record_sha256)}` : '', wrongCase ? `case_id ${shownEnglish(use.case_id)}` : ''].filter(Boolean).join(', '),
            allowed: [wrongReceipt ? `receipt only ${shownEnglish(proof.receipt)}` : '', wrongDigest ? `record_sha256 only ${shownEnglish(digest)}` : '', wrongCase ? `case_id only ${shownEnglish(caseId)}` : ''].filter(Boolean),
            also: [`These values are disclosed in ${found}`, ...(late && wrongDigest ? ['The recomposition record of this case is checked by record_sha256: when another case of the same recomposition run is accepted, only receipt changes and not this value. Where this value has changed, the record of this case was accepted again, and the plan has to be checked and rewritten by the new record'] : [])],
            next: 'write the allowed values',
        }, 'fail');
        return issues;
    }
    const recordSlots: any[] = proof.record.expected_results.slots, slotIds: string[] = recordSlots.map(s => s.slot_id);
    const assigned = new Map<string, string>();
    // A structured observation is bound to a cell of the source, so it stands for every sentence of that cell, each with a slot of its own.
    const observed = (id: string, slotId: string): boolean => slots.execution_requirements?.some(rule => rule.expectation === id) === true && recordSlots.some((s: any) => s.slot_id === slotId && atomOf(s)?.quote_ref === id);
    for (const [i, row] of use.slots.entries()) {
        if (!recordSlots.some((s: any) => s.slot_id === row.slot))
            note({
                what: '对应关系里有重组记录之外的预期结果判断依据',
                place: `${DECLARED}/slots/${i}/slot`,
                seen: shownValue(row.slot),
                allowed: slotIds,
                next: '改成允许的预期结果判断依据，或删去这一行',
            }, {
                what: 'the plan names an expected-result slot that the recomposition record does not have',
                seen: shownEnglish(row.slot),
                next: 'write one of the allowed slots, or remove this row',
            }, 'fail');
        for (const [j, id] of row.assertions.entries()) {
            if (assigned.has(id) && !(observed(id, row.slot) && observed(id, assigned.get(id)!)))
                note({
                    what: '不同的预期结果判断依据不能共用一个断言',
                    place: `${DECLARED}/slots/${i}/assertions/${j}`,
                    seen: `断言 ${shownValue(id)} 已经列在 ${assigned.get(id)} 下，又列在 ${row.slot} 下`,
                    next: `每个断言只列在一个预期结果判断依据下；${row.slot} 另选断言 id（本条自动化用例的断言 id：${listed(expects.map(e => e.identity))}）`,
                }, {
                    what: 'two expected-result slots cannot share one assertion',
                    seen: `assertion ${shownEnglish(id)} under ${assigned.get(id)} and again under ${row.slot}`,
                    next: `list each assertion under one slot only; choose another assertion id for ${row.slot} (assertion ids of this plan: ${listedEnglish(expects.map(e => e.identity))})`,
                }, 'fail');
            else
                assigned.set(id, row.slot);
        }
    }
    for (const slot of recordSlots) {
        const rows = use.slots.filter(r => r.slot === slot.slot_id);
        // A structured observation binds the frozen expectation directly. It has no physical assertion id.
        if (rows.length === 1 && rows[0].assertions.length === 1 && slots.execution_requirements?.length) {
            const atom = atomOf(slot);
            const matches = slots.execution_requirements.filter(rule => rule.expectation === atom?.quote_ref);
            const row = matches[0];
            if (atom?.kind === 'expectation' && matches.length === 1 && row && rows[0].assertions[0] === row.expectation &&
                recordSlots.filter(s => s.atom_id === slot.atom_id).length === 1 &&
                (slot.criterion_id === undefined || slot.criterion_id === row.criterion) &&
                slots.steps[row.after - 1] && !slots.steps[row.after - 1].cleanup) continue;
        }
        if (rows.length !== 1 || !rows[0].assertions.length) {
            const offered = serving(slot);
            const row = (none: string) => JSON.stringify({ slot: slot.slot_id, assertions: offered.length ? offered : [none] });
            note({
                what: `重组记录里的预期结果判断依据 ${slot.slot_id} 还没有自己的断言`,
                place: `${DECLARED}/slots`,
                seen: rows.length === 1 ? `${slot.slot_id} 的一行 assertions 是空的` : `${slot.slot_id} 写了 ${rows.length} 行`,
                allowed: offered,
                also: [`允许的是本条自动化用例里引文与 ${slot.slot_id} 的用例原句相同的断言${offered.length ? '' : `；现在没有这样的断言（${sentence(slot)}）`}`],
                next: `为 ${slot.slot_id} 写且只写一行 ${row('<断言 id>')}${offered.length ? '' : '，并先在自动化用例里写一条引文是这句原文的断言'}`,
            }, {
                what: `the expected-result slot ${slot.slot_id} of the recomposition record has no assertion of its own yet`,
                seen: rows.length === 1 ? `a row for ${slot.slot_id} with empty assertions` : `${rows.length} rows for ${slot.slot_id}`,
                also: [`Allowed are the assertions of this plan whose quote is the sentence of the case for ${slot.slot_id}${offered.length ? '' : `; there is none now (${quoted(slot)})`}`],
                next: `write exactly one row for ${slot.slot_id}: ${row('<assertion id>')}${offered.length ? '' : '; before that, write an assertion in the plan whose quote is this sentence'}`,
            });
            continue;
        }
        const atom = proof.record.traceability.source_atoms.find((a: any) => a.id === slot.atom_id), rowIndex = use.slots.indexOf(rows[0]);
        for (const [j, id] of rows[0].assertions.entries()) {
            const e = expects.find(e => e.identity === id);
            if (!e || e.quote.reference !== atom?.quote_ref || e.quote.text !== atom?.text || slot.criterion_id !== undefined && e.criterion !== slot.criterion_id) {
                const offered = serving(slot);
                if (!e)
                    note({
                        what: `预期结果判断依据 ${slot.slot_id} 列的断言不在本条自动化用例里`,
                        place: `${DECLARED}/slots/${rowIndex}/assertions/${j}`,
                        seen: shownValue(id),
                        allowed: expects.map(x => x.identity),
                        also: offered.length === expects.length ? [] : [offered.length ? `其中引文与 ${slot.slot_id} 的用例原句相同的是 ${listed(offered)}` : `其中没有引文与 ${slot.slot_id} 的用例原句相同的（${sentence(slot)}）`],
                        next: '改成允许的断言 id（平面的自动化用例是 expects 从 1 起的序号写成字符串，分块的是断言自己的 id）',
                    }, {
                        what: `the assertion listed for the expected-result slot ${slot.slot_id} is not in this plan`,
                        seen: shownEnglish(id),
                        also: offered.length === expects.length ? [] : [offered.length ? `Those that quote the sentence of the case for ${slot.slot_id}: ${listedEnglish(offered)}` : `None of these quotes the sentence of the case for ${slot.slot_id} (${quoted(slot)})`],
                        next: `write one of the allowed assertion ids (${ids})`,
                    }, 'fail');
                else {
                    const differs = ([['quote.reference', e.quote.reference, atom?.quote_ref], ['quote.text', e.quote.text, atom?.text], ['criterion', e.criterion, slot.criterion_id === undefined ? e.criterion : slot.criterion_id]] as Array<[string, unknown, unknown]>).filter(([, is, should]) => is !== should), onlyCriterion = differs.every(([name]) => name === 'criterion');
                    note({
                        what: `预期结果判断依据 ${slot.slot_id} 的断言 ${shownValue(id)} 与它的用例原句对不上`,
                        place: `${PLAN_DATA}${e.origin ?? `/expects/${e.index}`}/quote`,
                        seen: differs.map(([name, is, should]) => `${name} 是 ${shownValue(is)}，应是 ${shownValue(should)}`).join('，'),
                        next: onlyCriterion ? `把这条断言的 criterion 改成 ${shownValue(slot.criterion_id)}` : `把这条断言的引文改成 ${slot.slot_id} 的用例原句（${sentence(slot)}），断言文字不用变${offered.length ? `；或在 recomposition 里为 ${slot.slot_id} 改列引文已经是它的断言：${listed(offered)}` : ''}`,
                    }, {
                        what: `assertion ${shownEnglish(id)} of the expected-result slot ${slot.slot_id} does not agree with the sentence of the case for it`,
                        seen: differs.map(([name, is, should]) => `${name} ${shownEnglish(is)} in place of ${shownEnglish(should)}`).join(', '),
                        next: onlyCriterion ? `write criterion ${shownEnglish(slot.criterion_id)} in this assertion` : `make the whole sentence of the case for ${slot.slot_id} the quote of this assertion (${quoted(slot)}); its literal does not change${offered.length ? `. Or list for ${slot.slot_id} in recomposition an assertion that already quotes it: ${listedEnglish(offered)}` : ''}`,
                    }, 'fail');
                }
            }
        }
    }
    return issues;
}
