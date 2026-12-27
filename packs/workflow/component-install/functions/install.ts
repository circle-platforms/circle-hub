// The install check, at acceptance and again right before the Hub writes its intent: the parameters of the dispatch come from what was
// frozen with the run, by the table policies/install.json. What is in the kit is judged by the target, which holds the public key.
import { GENERATOR, groupFrom, isRecord } from './common.ts';

const at = (value: unknown, path: string): unknown => path.split('/').slice(1).reduce<unknown>((node, key) => (isRecord(node) ? node[key] : undefined), value);

export default function check(input: unknown): unknown[] {
  const raw = isRecord(input) ? input : {}, subject = isRecord(raw.subject) ? raw.subject : {};
  const id = isRecord(subject.item) && typeof subject.item.id === 'string' ? subject.item.id : '', item = id === '' ? {} : { item: id };
  const group = groupFrom(subject.group), table = isRecord(raw.table) && isRecord(raw.table.parameters) ? raw.table.parameters : null;
  if (group === null || table === null) {
    const missing = group === null ? '运行记录里没有本包冻结的安装分组；用本包重新开运行' : '任务包自带的派发参数表不完整；联系任务包作者修正 policies/install.json';
    return [{ verdict: 'inconc', reason: group === null ? 'missing_input' : 'check_error', missing, statement: missing, grounds: [], tier: 'blocking', ...item }];
  }
  const grounds = [`src:${group.request_sha256}`, `src:${group.manifest_sha256}/json@1/${group.bed_pointer}`];
  if (typeof subject.predecessor !== 'string') return [{ verdict: 'fail', code: 'component-install.booking_missing', statement: `运行没有前驱：先用 test-bed 预订整台 ${group.bed}，再以那次预订的运行号为 predecessor 开本运行`, grounds, tier: 'blocking', ...item }];
  const data = {
    sha256: group.request_sha256, items: [group.item], bed: { id: group.bed, manifest_sha256: group.manifest_sha256 }, generator: GENERATOR, plan_run: subject.predecessor,
    install: { kind: group.item, name: group.name, release: group.release, attempt: group.attempt },
  };
  const parameters = Object.fromEntries(Object.entries(table).map(([key, path]) => [key, at(data, String(path))]));
  return [{ verdict: 'pass', statement: `在 ${group.bed} 上第 ${group.attempt} 次安装，装 ${group.name} ${group.release}；不证明装得上`, grounds, tier: 'blocking', ...item, data: { ...data, parameters } }];
}
