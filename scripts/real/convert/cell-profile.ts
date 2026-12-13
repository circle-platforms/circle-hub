// Offline only. Verify the existing contract/profile and stage only individually reviewed selectors.
import { cellMethod, cellSelectionPolicy } from '../../../packs/workflow/case-compile/functions/cell-method.ts';
import { parseRuntimeContract } from '../../../packs/workflow/case-compile/functions/runtime-contract.ts';
import { argumentsOf, jsonBytes, main, output, readJson, record, requireFact, sha256 } from './io.ts';
import { checkProfile } from './runtime-profile.ts';

export function cellProfile(profile: unknown, manifest: unknown, document: unknown, approved?: unknown) {
  const contract = parseRuntimeContract(document);
  requireFact(contract.ok, '运行器合约核验未通过');
  requireFact(record(profile) && Array.isArray(profile.unopened) && Array.isArray(profile.allowed) && Array.isArray(profile.seats) && profile.block_model === true, '运行环境配置缺少块执行声明或方法清单');
  const key = (object: string, method: string) => JSON.stringify([object, method]);
  const counts = { allowed: 0, unopened: 0, unclassified: 0 };
  const unopened = [...profile.unopened];
  const candidates = new Map<string, NonNullable<ReturnType<typeof cellMethod>>>();
  for (const { object, method } of contract.contract.enabled) {
    if (!profile.seats.some(seat => record(seat) && seat.object === object)) continue;
    const call = cellMethod(contract.contract, object, method);
    if (!call || !cellSelectionPolicy(contract.contract, object, method)) continue;
    const matches = (v: unknown) => record(v) && v.object === object && v.method === method;
    if (profile.allowed.some(matches)) { counts.allowed++; continue; }
    if (profile.unopened.some(matches)) counts.unopened++;
    else {
      // Older profiles can predate the selector. Complete only those rows, closed, before the full profile check.
      counts.unclassified++;
      unopened.push({ object, method, parameters: Object.keys(call.parameters).map(name => ({
        name, missing: '取格方法的开放决定', reason: '原配置没有登记此方法', next: '逐项审阅后决定是否开放',
      })) });
    }
    candidates.set(key(object, method), call);
  }
  checkProfile({ ...profile, unopened }, manifest, document);
  if (approved === undefined) return { ...counts, count: candidates.size, candidate: null };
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
  return { ...counts, count: additions.length, candidate };
}

export function run(args: string[]) {
  const { files, options } = argumentsOf(args, 3, ['--approved', '--out']);
  requireFact(Boolean(options['--approved']) === Boolean(options['--out']), '--approved 审批文件和 --out 暂存目录需同时指定或同时省略');
  const profile = readJson(files[0], '运行环境配置');
  const { candidate, ...counts } = cellProfile(profile, readJson(files[1], '设备清单'), readJson(files[2], '执行器合约'),
    options['--approved'] ? readJson(options['--approved'], '审批') : undefined);
  const bytes = jsonBytes(candidate ?? profile);
  if (candidate) output(options['--out'], 'runtime-profile.candidate.json', bytes);
  process.stdout.write(JSON.stringify({ ...counts, sha256: sha256(bytes) }) + '\n');
}
main(import.meta.url, run);
