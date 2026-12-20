import { capture, inspectBundle, reindex, safeFile } from './replay/bundle.ts';
import { runReplay } from './replay/run.ts';
import { compareReplay } from './replay/compare.ts';
import { ReplayError, requireFact, sha } from './replay/types.ts';
export async function main(argv: string[], out: (line: string) => void = console.log): Promise<number> {
  try {
    const [command, ...args] = argv;
    const allowed: Record<string, string[]> = { capture: ['home', 'session', 'circle-app', 'out', 'guard-context'], inspect: ['bundle', 'source-sha'], reindex: ['bundle', 'out', 'source-sha', 'guard-context'], run: ['bundle', 'circle-app', 'out', 'timeout-ms', 'pace', 'speed', 'source-sha'], compare: ['bundle', 'circle-app', 'out', 'candidate-guard', 'guard-timeout-ms', 'timeout-ms', 'source-sha', 'survey', 'mirror-base', 'replace', 'candidate-entry', 'candidate-settings', 'candidate-skills', 'candidate-protocol', 'mcp-server', 'permission-mode', 'on-failure', 'decision-only', 'candidate-all-cases', 'no-harness'] };
    requireFact(command in allowed, '子命令必须是 capture、inspect、reindex、run 或 compare');
    const values = new Map<string, string>();
    const flags = new Set(['survey', 'decision-only', 'candidate-all-cases', 'no-harness']);
    const candidateGuards: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const key = args[i].slice(2);
      requireFact(args[i].startsWith('--') && allowed[command].includes(key) && (key === 'candidate-guard' || !values.has(key)) && (flags.has(key) || args[i + 1] !== undefined), '参数缺失、重复或不支持');
      if (key === 'candidate-guard')
        candidateGuards.push(args[++i]);
      else
        values.set(key, flags.has(key) ? 'true' : args[++i]);
    }
    const need = (key: string) => { const v = values.get(key); requireFact(v && v.length > 0, '缺少必要参数'); return v; };
    const number = (key: string, defaultValue: number) => { const raw = values.get(key); const n = raw === undefined ? defaultValue : Number(raw); requireFact(Number.isFinite(n) && n > 0, '运行限额和速度必须为正数'); return n; };
    if (command === 'capture') {
      const target = need('out');
      capture({ home: need('home'), session: need('session'), app: need('circle-app'), out: target, guardContext: values.get('guard-context') });
      const b = inspectBundle(target);
      out(JSON.stringify({ counts: b.counts, sha256: sha(safeFile(target, 'source.json')), missing: b.gaps.length }));
      return 0;
    }
    const bundle = need('bundle');
    if (values.has('source-sha'))
      requireFact(sha(safeFile(bundle, 'source.json')) === need('source-sha'), '回放包根摘要不符');
    if (command === 'reindex') {
      const target = need('out');
      reindex({ bundle, out: target, guardContext: values.get('guard-context') });
      const b = inspectBundle(target);
      out(JSON.stringify({ counts: b.counts, bound: b.bound, graph: b.source.graph, from: b.source.reindexed?.from, sha256: sha(safeFile(target, 'source.json')), missing: b.gaps.length }));
      return 0;
    }
    const b = inspectBundle(bundle);
    if (command === 'inspect') {
      out(JSON.stringify({ counts: b.counts, bound: b.bound, graph: b.source.graph ?? 1, sha256: sha(safeFile(bundle, 'source.json')), guardContext: Boolean(b.source.indexHashes['guard-contexts.json']), missing: b.gaps.map(g => ({ fact: g.fact, next: g.next, ...(g.kind ? { kind: g.kind } : {}), blocking: g.blocking ?? false })) }));
      return b.gaps.some(g => g.blocking) ? 2 : 0;
    }
    // No time limit unless one is asked for
    const common = { bundle, app: values.has('no-harness') ? values.get('circle-app') : need('circle-app'), out: need('out'), timeoutMs: values.has('timeout-ms') ? number('timeout-ms', 1) : undefined };
    if (command === 'compare') {
      const protocol = values.get('candidate-protocol');
      requireFact(protocol === undefined || protocol === '1.17.0' || protocol === '1.18', '候选协议只能是 1.17.0 或 1.18');
      const onFailure = values.get('on-failure');
      requireFact(onFailure === undefined || onFailure === 'block' || onFailure === 'continue', '失败处理只能是 block 或 continue');
      const r = await compareReplay({ ...common, guard: candidateGuards.length ? candidateGuards : undefined, replace: values.get('replace'), candidateEntry: values.get('candidate-entry'), candidateSettings: values.get('candidate-settings'), candidateSkills: values.get('candidate-skills'), protocol, mcpServer: values.get('mcp-server'), permissionMode: values.get('permission-mode'), onFailure, decisionOnly: values.has('decision-only'), allCases: values.has('candidate-all-cases'), noHarness: values.has('no-harness'), guardTimeoutMs: number('guard-timeout-ms', 10000), survey: values.has('survey'), mirrorBase: values.get('mirror-base') });
      out(JSON.stringify({ status: r.status, mode: r.mode, harness: r.harness, counts: { compared: r.compared, attempted: r.attempted, matched: r.matched, mismatched: r.mismatched, unknown: r.unknown }, sha256: sha(safeFile(common.out, 'report.json')) }));
      return r.exit;
    }
    const pace = values.get('pace') ?? 'fast';
    requireFact(pace === 'fast' || pace === 'recorded', 'pace 必须是 fast 或 recorded');
    const r = await runReplay({ ...common, app: need('circle-app'), pace, speed: number('speed', 1) });
    out(JSON.stringify({ status: r.status, counts: r.actual, recordedWith: r.coverage.recordedWith, replayedWith: r.coverage.replayedWith, crossVersion: r.coverage.crossVersion, sha256: sha(safeFile(common.out, 'report.json')), missing: r.gaps?.length ?? 0 }));
    return r.exit;
  }
  catch (error) {
    const e = error instanceof ReplayError ? error : new ReplayError('无法读取或运行指定回放材料', 1);
    out(JSON.stringify({ fact: e.message, next: typeof e.detail.next === 'string' ? e.detail.next : e.exit === 2 ? '补齐对应版本与边界证据后重试' : '核对参数、材料摘要与输出目录后重试' }));
    return e.exit;
  }
}
if (import.meta.main)
  process.exitCode = await main(process.argv.slice(2));
