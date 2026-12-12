// Offline only. Verify the existing contract/profile and stage only individually reviewed selectors.
import { cellMethod, cellSelectionPolicy } from '../../../packs/workflow/case-compile/functions/cell-method.ts';
import { parseRuntimeContract } from '../../../packs/workflow/case-compile/functions/runtime-contract.ts';
import { argumentsOf, jsonBytes, main, output, readJson, record, requireFact, summary } from './io.ts';
import { checkProfile } from './runtime-profile.ts';

export function cellProfile(profile: unknown, manifest: unknown, document: unknown, approved?: unknown) {
  const contract = parseRuntimeContract(document);
  requireFact(contract.ok, '运行器合约核验未通过');
  const current = checkProfile(profile, manifest, document);
  requireFact(record(profile) && Array.isArray(profile.unopened) && Array.isArray(profile.allowed) && current.block_model === true, '运行环境配置缺少块执行声明或方法清单');
  const key = (object: string, method: string) => JSON.stringify([object, method]);
  const unopened = profile.unopened;
  const candidates = new Map<string, NonNullable<ReturnType<typeof cellMethod>>>();
  for (const { object, method } of contract.contract.enabled) {
    if (!current.seats.some(seat => seat.object === object) || !unopened.some(v => record(v) && v.object === object && v.method === method)) continue;
    const call = cellMethod(contract.contract, object, method);
    if (call && cellSelectionPolicy(contract.contract, object, method)) candidates.set(key(object, method), call);
  }
  if (approved === undefined) return { count: candidates.size, candidate: null };
  requireFact(Array.isArray(approved) && approved.length > 0, '--approved 要求非空的逐项审批列表');
  const selected = new Set<string>();
  const additions = approved.map((row, index) => {
    requireFact(record(row) && Object.keys(row).length === 3 && typeof row.object === 'string' && typeof row.method === 'string' && row.reviewed === true,
      `--approved/${index} 只接受 object、method 和 reviewed=true`);
    const id = key(row.object, row.method), method = candidates.get(id);
    requireFact(method && !selected.has(id), `--approved/${index} 必须是未开放且有完整取格声明的唯一座位和方法`);
    selected.add(id);
    return { ...method, reviewed: true };
  });
  const candidate = {
    ...profile,
    allowed: [...profile.allowed, ...additions],
    unopened: unopened.filter(row => !selected.has(key(row.object, row.method))),
  };
  checkProfile(candidate, manifest, document);
  return { count: additions.length, candidate };
}

export function run(args: string[]) {
  const { files, options } = argumentsOf(args, 3, ['--approved', '--out']);
  requireFact(Boolean(options['--approved']) === Boolean(options['--out']), '--approved 审批文件和 --out 暂存目录需同时指定或同时省略');
  const profile = readJson(files[0], '运行环境配置');
  const { count, candidate } = cellProfile(profile, readJson(files[1], '设备清单'), readJson(files[2], '执行器合约'),
    options['--approved'] ? readJson(options['--approved'], '审批') : undefined);
  const bytes = jsonBytes(candidate ?? profile);
  if (candidate) output(options['--out'], 'runtime-profile.candidate.json', bytes);
  summary(count, bytes);
}
main(import.meta.url, run);
