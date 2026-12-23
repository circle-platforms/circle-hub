// Default run subject is supplied by Hub: every frozen item plus the actually submitted slots.
export default function (input: any) {
    const items = input.subject?.items ?? [], expected = items.map((i: any) => i.id), actual = items.filter((i: any) => i.slots?.record?.length === 1), missing = items.filter((i: any) => !i.slots?.record?.length).map((i: any) => i.id), wrong = actual.filter((i: any) => i.slots.record[0].data?.test_case_identifier?.source_ref !== i.fields?.source_ref || i.slots.record[0].data?.test_case_identifier?.node !== i.fields?.node).map((i: any) => i.id);
    if (wrong.length || new Set(expected).size !== expected.length)
        return [{ verdict: 'fail', code: 'recompose.atom_dropped', statement: '分片条目与冻结来源不是一一对应；重组模型在封批之前按原集合补回，不改原文', grounds: [], tier: 'blocking', data: { wrong, missing_fact: '条目来源身份不相等', next_action: '按冻结集合重新提交', owner: '重组模型', due: '封批之前', english: `the records of these items do not carry the identity the run froze for them: ${wrong.join(', ')}. Hand in one record for each item as it was downloaded` } }];
    if (missing.length)
        return [{ verdict: 'inconc', reason: 'missing_input', missing: '完整任务集合尚未逐项登记；等待重组模型在封批之前补齐 ' + missing.join('、'), statement: '分片不能独立封整批，按实际冻结全集计算缺案', grounds: [], tier: 'blocking', data: { total: expected.length, supplied: actual.length, missing, next_action: '读取已存提交并汇总实际全集后重新提交', owner: '重组模型', due: '封批之前', english: `these items of the run have no record: ${missing.join(', ')}` } }];
    return [{ verdict: 'pass', statement: '实际提交与冻结任务全集一一对应；完整产物还要求每个条目所有要求均满足', grounds: [], tier: 'blocking', data: { total: expected.length, supplied: actual.length, missing: [] } }];
}
