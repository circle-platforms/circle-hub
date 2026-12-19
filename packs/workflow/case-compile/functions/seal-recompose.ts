// Client-side lossless assembly only. This never confers Hub admission or chooses a semantic state.
import { CallFailure } from './text.ts';
const object = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const body = (v: any, kind: string) => object(v) && v.kind === kind && object(v.body) ? v.body : v;
export function assembleRecompose(runExport: unknown, parts: unknown[], model: string) {
    const raw = body(runExport, 'run'), run = object(raw) && object(raw.run) ? raw.run : raw;
    if (!object(run) || typeof run.run !== 'string' || !Array.isArray(run.items) || !model)
        throw new CallFailure("invalid_parameters", '缺少完整的测试用例或模型信息', "提供包含 run 和 items 的完整运行导出，并用 --model 写明本次重组模型");
    const items = new Map<string, any>(run.items.map((i: any) => [i.id, i])), latest = new Map<string, any>();
    for (const part of parts) {
        const submission = body(part, 'submission');
        if (!object(submission) || submission.run !== run.run || !Array.isArray(submission.items))
            throw new CallFailure("invalid_parameters", '重组后的用例不属于本次用例重组', "用 --parts 提供属于 --run 运行的原始提交集合，每条提交须有 items 数组");
        for (const row of submission.items) {
            if (!object(row) || !items.has(row.item))
                throw new CallFailure("invalid_parameters", '重组后的用例包含本次用例重组以外的测试用例', "只保留当前运行 items 中声明的测试用例，其他运行另行组装");
            const claims = row.slots?.record;
            if (!Array.isArray(claims) || claims.length === 0)
                continue;
            if (claims.length !== 1 || !object(claims[0]?.data))
                throw new CallFailure("invalid_parameters", '每条测试用例必须只对应一条重组后的用例', "为该测试用例只保留一条 slots.record，且 record.data 必须是对象");
            const item = items.get(row.item), record = claims[0].data;
            if (record.schema === 'recompose-record@1')
                throw new CallFailure("invalid_parameters", `测试用例 ${String(row.item)} 的重组记录是升级前的 recompose-record@1：这版只认 recompose-record@2，它的字段改了名，还多了需要作者写明的预置条件状态，不替它换算`, "在新版 recompose 上重新做这次用例重组：start_run 以本运行为 predecessor 开新修订，按新版 skill 写精简记录并交 submit-records；旧记录和旧运行不改写");
            if (record.schema !== 'recompose-record@2' || record.test_case_identifier?.source_ref !== item.fields?.source_ref || record.test_case_identifier?.node !== item.fields?.node || record.test_case_identifier?.id !== item.fields?.case_id)
                throw new CallFailure("invalid_parameters", '重组后的用例与测试用例不对应', "按当前运行中该用例的 source_ref、node 和 case_id 恢复原始重组记录");
            if (record.predecessor !== undefined && record.predecessor !== run.predecessor)
                throw new CallFailure("invalid_parameters", '重组后的用例与上一次用例重组不对应', "使用当前运行 predecessor 对应的重组记录，勿混入其他前驱的结果");
            const copy = structuredClone(claims[0]);
            if (run.predecessor !== undefined)
                copy.data.predecessor = run.predecessor;
            latest.set(row.item, copy);
        }
    }
    const missing = run.items.filter((i: any) => !latest.has(i.id)).map((i: any) => i.id), draft = { run: run.run, model, items: run.items.map((i: any) => ({ item: i.id, handling: 'handled', slots: { record: latest.has(i.id) ? [latest.get(i.id)] : [] } })) };
    return { draft, missing, admitted: false as const };
}
