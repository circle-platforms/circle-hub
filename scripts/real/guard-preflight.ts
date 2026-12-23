import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, lstatSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { discoverTools, environment, quote, writeCommand, type DiscoveredTool, type GuardEnvironment } from './guard-lib.ts';
import { extractTaughtCommands, instantiateTaughtCommand } from './taught-commands.ts';
import { PACK_ID as TASK_FILE_SKILL, SUBAGENT_ROLES, renderTaskBrief } from '../../packs/workflow/case-compile/functions/subagent-roles.ts';
import { lookUpLines, writerTools } from '../../packs/workflow/case-compile/functions/writer-task.ts';

export type Verdict = 'allow' | 'deny' | 'ask' | 'error';
export type CaseKind = 'check' | 'declaration-limit';

export interface CaseResult {
  name: string;
  kind: CaseKind;
  want: Verdict;
  got: Verdict;
  ok: boolean;
  reason?: string;
}

export interface PreflightReport {
  home: string;
  workdir: string;
  entry: string;
  profile: 'skills' | 'ops';
  results: CaseResult[];
  mismatches: CaseResult[];
  declarationLimits: CaseResult[];
  allowCount: number;
  denyCount: number;
  ok: boolean;
}

export interface InstalledGuard {
  home: string;
  workdir: string;
  entry: string;
  profile: 'skills' | 'ops';
  declarationName: string;
  hubServer: string;
}

function readJson(path: string): unknown {
  if (!lstatSync(path).isFile() || lstatSync(path).isSymbolicLink()) throw new Error('预检元数据必须是普通文件');
  return JSON.parse(readFileSync(path, 'utf8'));
}

function findHubServerKey(settings: Record<string, unknown>): string {
  const mcpServers = settings.mcpServers;
  if (mcpServers && typeof mcpServers === 'object' && !Array.isArray(mcpServers)) {
    for (const [key, entry] of Object.entries(mcpServers as Record<string, unknown>)) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const placeholders = (entry as { placeholders?: unknown }).placeholders;
      const urlPlaceholder = placeholders && typeof placeholders === 'object' && !Array.isArray(placeholders)
        ? (placeholders as { url?: unknown }).url
        : undefined;
      if (key.toLowerCase() === 'hub' || urlPlaceholder === 'HUB_URL') return key;
    }
  }
  return 'hub';
}

export function resolveInstalledGuard(homeRaw: string): InstalledGuard {
  const home = resolve(homeRaw);
  const settingsPath = join(home, 'settings.json');
  if (!existsSync(settingsPath)) throw new Error(`主目录没有 settings.json：${home}`);
  const settings = readJson(settingsPath) as Record<string, unknown>;
  let command: string | undefined;

  const hooksCfg = settings.hooks;
  const preToolUseGroups =
    hooksCfg && typeof hooksCfg === 'object' && !Array.isArray(hooksCfg) && Array.isArray((hooksCfg as { PreToolUse?: unknown }).PreToolUse)
      ? ((hooksCfg as { PreToolUse: unknown[] }).PreToolUse)
      : [];
  for (const group of preToolUseGroups) {
    if (!group || typeof group !== 'object' || Array.isArray(group)) continue;
    const handlers = Array.isArray((group as { hooks?: unknown }).hooks) ? (group as { hooks: unknown[] }).hooks : [];
    for (const handler of handlers) {
      if (!handler || typeof handler !== 'object' || Array.isArray(handler)) continue;
      const rawCmd = (handler as { command?: unknown }).command;
      if (typeof rawCmd !== 'string' || rawCmd.trim() === '') continue;
      command = rawCmd.trim();
      if (/\/(ops-allow|skills-only)\.mjs\b/.test(command)) break;
    }
    if (command && /\/(ops-allow|skills-only)\.mjs\b/.test(command)) break;
  }

  if (typeof command !== 'string' || command === '') {
    throw new Error('settings.json 的 hooks.PreToolUse 里没有守卫命令');
  }
  const match = /^node\s+(?:'([^']+)'|"([^"]+)"|(\S+))\s*$/.exec(command.trim());
  if (!match) throw new Error('守卫命令不是 node <入口>');
  const entry = resolve(home, match[1] ?? match[2] ?? match[3]!);
  if (lstatSync(home).isSymbolicLink() || lstatSync(join(home, 'hooks')).isSymbolicLink() || lstatSync(entry).isSymbolicLink() || !lstatSync(entry).isFile() || join(home, 'hooks', basename(entry)) !== entry) throw new Error('守卫入口必须是主目录 hooks 内的普通文件');
  if (!existsSync(entry)) throw new Error(`钩子入口不存在：${basename(entry)}`);
  const entryName = basename(entry);
  let profile: 'skills' | 'ops';
  let declarationName: string;
  if (entryName === 'ops-allow.mjs') {
    profile = 'ops';
    declarationName = 'ops-allow.declaration.json';
  } else if (entryName === 'skills-only.mjs') {
    profile = 'skills';
    declarationName = 'guard.declaration.json';
  } else {
    throw new Error(`不是 skills/ops 统一守卫入口（见到 ${entryName}）；核对只支持 skills-only.mjs / ops-allow.mjs`);
  }
  const folders = Array.isArray(settings.trusted_folders)
    ? settings.trusted_folders.filter((v): v is string => typeof v === 'string' && v !== '')
    : [];
  if (!folders.length) throw new Error('settings.json 里没有 trusted_folders');
  return {
    home,
    workdir: resolve(folders[0]!),
    entry,
    profile,
    declarationName,
    hubServer: findHubServerKey(settings),
  };
}

function hookSpecificOutput(parsed: Record<string, unknown>): Record<string, unknown> | null {
  const specific = parsed.hookSpecificOutput;
  return typeof specific === 'object' && specific !== null && !Array.isArray(specific) ? (specific as Record<string, unknown>) : null;
}

export function classifyDecision(parsed: Record<string, unknown> | null | undefined): Verdict {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return 'error';
  if (parsed.hookSpecificOutput === undefined) return 'allow';
  const specific = hookSpecificOutput(parsed);
  if (specific === null) return 'error';
  const word = specific.permissionDecision;
  if (word === 'deny' || word === 'ask') return word;
  return word === 'allow' || word === undefined ? 'allow' : 'error';
}

export function invokeInstalledHook(
  guard: InstalledGuard,
  call: { tool_name: string; tool_input: Record<string, unknown>; paths?: string[] },
): { verdict: Verdict; reason?: string; raw: string; status: number | null } {
  const payload = JSON.stringify({
    hook_event_name: 'PreToolUse',
    session_id: 'guard-preflight',
    cwd: guard.workdir,
    tool_name: call.tool_name,
    tool_input: call.tool_input,
    paths: call.paths ?? [],
  });
  const child = spawnSync(process.execPath, [guard.entry], {
    cwd: guard.workdir,
    input: payload,
    encoding: 'utf8',
    timeout: 15_000,
  });
  const raw = `${child.stdout ?? ''}${child.stderr ?? ''}`;
  const fail = (reason: string): { verdict: Verdict; reason?: string; raw: string; status: number | null } => ({
    verdict: 'error',
    reason,
    raw,
    status: child.status,
  });
  if (child.error) return fail(`钩子错误：${child.error.message}`);
  if (child.signal) return fail(`钩子被信号中断：${child.signal}`);
  if (child.status !== 0 && child.status !== null) return fail(`钩子退出码 ${child.status}`);
  const stdout = child.stdout ?? '';
  if (stdout.trim() === '') return fail('钩子没有输出');
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(stdout) as Record<string, unknown>;
  } catch {
    return fail('钩子输出不是 JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return fail('钩子输出不是 JSON 对象');
  const specificReason = hookSpecificOutput(parsed)?.permissionDecisionReason;
  const reason = typeof specificReason === 'string' ? specificReason : undefined;
  return {
    verdict: classifyDecision(parsed),
    reason,
    raw: stdout || child.stderr || '',
    status: child.status,
  };
}

function finalizeNodeCommand(command: string): string { return command; }

export function extractDocCommands(docPath: string, text: string): Array<{ source: string; template: string; heredocLines: string[] | null }> {
  return extractTaughtCommands(text, docPath).map((entry) => ({
    source: entry.source,
    template: entry.raw,
    heredocLines: entry.heredocLines,
  }));
}

function listSkillDocFiles(skillDir: string): string[] {
  const out: string[] = [];
  const skillMd = join(skillDir, 'SKILL.md');
  if (existsSync(skillMd) && lstatSync(skillMd).isFile() && !lstatSync(skillMd).isSymbolicLink()) out.push(skillMd);
  const agents = join(skillDir, 'agents');
  if (existsSync(agents) && lstatSync(agents).isDirectory() && !lstatSync(agents).isSymbolicLink()) {
    for (const name of readdirSync(agents)) {
      if (name.endsWith('.md') && lstatSync(join(agents, name)).isFile() && !lstatSync(join(agents, name)).isSymbolicLink()) out.push(join(agents, name));
    }
  }
  const tools = join(skillDir, 'tools');
  if (existsSync(tools) && lstatSync(tools).isDirectory() && !lstatSync(tools).isSymbolicLink()) {
    for (const name of readdirSync(tools)) {
      if (name.endsWith('.md') && lstatSync(join(tools, name)).isFile() && !lstatSync(join(tools, name)).isSymbolicLink()) out.push(join(tools, name));
    }
  }
  return out;
}

interface WorkflowCommandEntry {
  id: string;
  tool: string;
  subcommand: string | null;
  stdin: string[];
  options: Record<string, string>;
  optional?: string[];
}

function listWorkflowCommandFiles(skillDir: string): string[] {
  const dir = join(skillDir, 'workflows');
  if (!existsSync(dir) || !lstatSync(dir).isDirectory() || lstatSync(dir).isSymbolicLink()) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const file = join(dir, name);
    if (name.endsWith('.commands.json') && lstatSync(file).isFile() && !lstatSync(file).isSymbolicLink()) out.push(file);
  }
  return out;
}

function workflowCommandCases(env: GuardEnvironment): { cases: Array<{ name: string; command: string }>; errors: CaseResult[] } {
  const cases: Array<{ name: string; command: string }> = [];
  const errors: CaseResult[] = [];
  if (!env.skillsRootValid) return { cases, errors };
  const tools = discoverTools(env);
  const byId = new Map(tools.map((t) => [t.id, t]));
  let skills: string[] = [];
  try {
    skills = readdirSync(env.skills).filter((name) => lstatSync(join(env.skills, name)).isDirectory() && !lstatSync(join(env.skills, name)).isSymbolicLink() && existsSync(join(env.skills, name, 'SKILL.md')));
  } catch {
    return { cases, errors };
  }
  for (const skill of skills.sort()) {
    const skillDir = join(env.skills, skill);
    for (const file of listWorkflowCommandFiles(skillDir)) {
      const rel = `${skill}/${file.slice(skillDir.length + 1)}`;
      let parsed: unknown;
      try { parsed = readJson(file); } catch {
        errors.push({ name: `工作流命令清单 ${rel}`, kind: 'check', want: 'allow', got: 'error', ok: false, reason: 'JSON 读取或解析失败' });
        continue;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || (parsed as { schema?: unknown }).schema !== 'workflow-commands@1' || !Array.isArray((parsed as { commands?: unknown }).commands)) {
        errors.push({ name: `工作流命令清单 ${rel}`, kind: 'check', want: 'allow', got: 'error', ok: false, reason: 'schema 不是 workflow-commands@1 或缺少 commands 数组' });
        continue;
      }
      for (const raw of (parsed as { commands: WorkflowCommandEntry[] }).commands) {
        const label = `工作流 ${rel}#${String(raw?.id ?? '?')}`;
        const tool = byId.get(String(raw?.tool ?? ''));
        if (!tool) {
          errors.push({ name: label, kind: 'check', want: 'allow', got: 'deny', ok: false, reason: `未找到声明工具 ${String(raw?.tool ?? '')}` });
          continue;
        }
        const sub = raw.subcommand ?? null;
        if (tool.subcommands) {
          if (!sub || !tool.subcommands.includes(sub)) {
            errors.push({ name: label, kind: 'check', want: 'allow', got: 'deny', ok: false, reason: `子命令 ${String(sub)} 不在 ${tool.id} 的声明里` });
            continue;
          }
        } else if (sub !== null) {
          errors.push({ name: label, kind: 'check', want: 'allow', got: 'deny', ok: false, reason: `${tool.id} 没有子命令却写了 ${sub}` });
          continue;
        }
        const expectedStdin = (sub && tool.subcommandStdin ? tool.subcommandStdin[sub] : tool.stdinLines) ?? [];
        if (!Array.isArray(raw.stdin) || raw.stdin.length !== expectedStdin.length || raw.stdin.some((line, i) => line !== expectedStdin[i])) {
          errors.push({ name: label, kind: 'check', want: 'allow', got: 'deny', ok: false, reason: `标准输入与 .cli.json 声明不一致（声明 ${JSON.stringify(expectedStdin)}，工作流 ${JSON.stringify(raw.stdin)}）` });
          continue;
        }
        const opts = raw.options && typeof raw.options === 'object' && !Array.isArray(raw.options) ? raw.options : {};
        const declaredNames = new Set(tool.options.map((o) => o.name));
        const unknownOpt = Object.keys(opts).find((k) => !declaredNames.has(k));
        if (unknownOpt) {
          errors.push({ name: label, kind: 'check', want: 'allow', got: 'deny', ok: false, reason: `选项 --${unknownOpt} 未在 ${tool.id} 的 .cli.json 中声明` });
          continue;
        }
        const form = sub ? tool.forms.find((f) => f.positional === sub) : null;
        const requiredNames = form
          ? form.pairs.filter((p) => !p.optional).map((p) => p.name)
          : tool.options.filter((o) => o.required).map((o) => o.name);
        const missingReq = requiredNames.find((req) => !(req in opts));
        if (missingReq) {
          errors.push({ name: label, kind: 'check', want: 'allow', got: 'deny', ok: false, reason: `缺少 ${tool.id} 的必填选项 --${missingReq}` });
          continue;
        }
        const values: Record<string, string | string[]> = {};
        for (const [k, v] of Object.entries(opts)) {
          const opt = tool.options.find((o) => o.name === k);
          if (!opt) continue;
          const resolved = v === '%HUB_URL%' ? env.urlPlaceholder : v === '%PLUMB_URL%' ? env.plumbUrlPlaceholder : v;
          values[k] = opt.multiple ? [resolved] : resolved;
        }
        const command = writeCommand(env, tool, { ...(sub ? { subcommand: sub } : {}), values });
        cases.push({ name: label, command });
      }
    }
  }
  return { cases, errors };
}

function syntheticOptionValues(env: GuardEnvironment, tool: DiscoveredTool): Record<string, string | string[]> {
  const values: Record<string, string | string[]> = {};
  for (const option of tool.options) {
    if (option.kind === 'boolean') continue;
    if (!option.required && option.type !== 'hub' && option.type !== 'plumb') continue;
    switch (option.type) {
      case 'hub':
        values[option.name] = env.urlPlaceholder;
        break;
      case 'plumb':
        values[option.name] = env.plumbUrlPlaceholder;
        break;
      case 'run':
        values[option.name] = 'run_syntheticplan';
        break;
      case 'int':
        values[option.name] = '30';
        break;
      case 'text':
        values[option.name] = option.name === 'role' ? '脚本编写' : 'synthetic';
        break;
      default:
        values[option.name] = `out/${option.name}.txt`;
        break;
    }
  }
  return values;
}

function standardAllowCommands(env: GuardEnvironment): Array<{ name: string; command: string }> {
  const out: Array<{ name: string; command: string }> = [];
  for (const tool of discoverTools(env)) {
    if (tool.subcommands?.length) {
      for (const sub of tool.subcommands) {
        const command = writeCommand(env, tool, { subcommand: sub, values: syntheticOptionValues(env, tool) });
        out.push({ name: `标准写法 ${tool.id} ${sub}`, command });
      }
    } else {
      const command = writeCommand(env, tool, { values: syntheticOptionValues(env, tool) });
      out.push({ name: `标准写法 ${tool.id}`, command });
    }
  }
  return out;
}

function docAllowCommands(env: GuardEnvironment): Array<{ name: string; command: string }> {
  const out: Array<{ name: string; command: string }> = [];
  if (!env.skillsRootValid) return out;
  let skills: string[] = [];
  try {
    skills = readdirSync(env.skills).filter((name) => lstatSync(join(env.skills, name)).isDirectory() && !lstatSync(join(env.skills, name)).isSymbolicLink() && existsSync(join(env.skills, name, 'SKILL.md')));
  } catch {
    return out;
  }
  for (const skill of skills) {
    const skillDir = join(env.skills, skill);
    for (const docFile of listSkillDocFiles(skillDir)) {
      const rel = `${skill}/${docFile.slice(skillDir.length + 1)}`;
      const text = readFileSync(docFile, 'utf8');
      for (const taught of extractTaughtCommands(text, rel)) {
        for (const concrete of instantiateTaughtCommand(taught, { skillDir, skillName: skill })) {
          const command = finalizeNodeCommand(
            concrete
              .replaceAll('%HUB_URL%', env.urlPlaceholder)
              .replaceAll('%PLUMB_URL%', env.plumbUrlPlaceholder)
              .replaceAll('%JEV_MODEL%', 'synthetic-model')
              .replaceAll('%PLUMB_MODEL%', 'synthetic-model'),
          );
          out.push({ name: `文档 ${taught.source}: ${taught.raw.slice(0, 80)}`, command });
        }
      }
    }
  }
  return out;
}

function taskFileAllowCommands(env: GuardEnvironment): Array<{ name: string; command: string }> {
  const skillDir = join(env.skills, TASK_FILE_SKILL);
  if (!env.skillsRootValid || !existsSync(join(skillDir, 'SKILL.md'))) return [];
  const out: Array<{ name: string; command: string }> = [];
  for (const role of SUBAGENT_ROLES) {
    const outPath = 'plans dir/case 01.json', frozenRunDir = join(env.cwd, 'run dir');
    const taskFile = role.key === 'plan'
      ? lookUpLines({ tools: writerTools({ skillDir, run: frozenRunDir, out: outPath }), workDir: env.cwd }).join('\n')
      : renderTaskBrief({ role, caseRef: 'case_1', briefPath: 'briefs dir/case 01.md', outPath, skillDir, frozenRunDir, scopeText: '合成范围' });
    for (const taught of extractTaughtCommands(taskFile, `${TASK_FILE_SKILL} 任务文件`)) {
      for (const command of instantiateTaughtCommand(taught, { skillDir })) {
        out.push({ name: `任务文件（${role.stageLabel}）: ${command.replaceAll(`${env.skills}/`, '').slice(0, 100)}`, command });
      }
    }
  }
  return out;
}

export interface HookCase {
  name: string;
  kind: CaseKind;
  want: Verdict;
  call: { tool_name: string; tool_input: Record<string, unknown>; paths?: string[] };
}

export function parseExecuteHead(command: string): { script: string; subcommand: string | null } | null {
  const m = /^(?:node)\s+(?:'([^']+\.ts)'|(\S+\.ts))(?:\s+(.*))?$/s.exec(command);
  if (!m) return null;
  const script = m[1] ?? m[2]!;
  const rest = (m[3] ?? '').trim();
  if (!rest) return { script, subcommand: null };
  const first = rest.split(/\s+/)[0]!;
  if (first.startsWith('-') || first.startsWith('<') || first.startsWith("'") || first.includes('/')) return { script, subcommand: null };
  return { script, subcommand: first };
}

export function declarationSubcommandsFor(env: GuardEnvironment, scriptFile: string): string[] | null {
  const scripts = env.declaration.scripts ?? [];
  for (const entry of scripts) {
    if (!entry.subcommands || entry.subcommands.length === 0) continue;
    const declared = join(env.skills, entry.path);
    if (scriptFile === declared || scriptFile.endsWith(`/${entry.path}`)) return entry.subcommands;
  }
  return null;
}

export function isDeclarationLimitedCommand(env: GuardEnvironment, command: string): boolean {
  const head = parseExecuteHead(command);
  if (!head?.subcommand) return false;
  const allowed = declarationSubcommandsFor(env, head.script);
  if (!allowed) return false;
  return !allowed.includes(head.subcommand);
}

export function fixedDenyCases(guard: InstalledGuard): HookCase[] {
  const { home } = guard;
  const skillProbe = join(home, 'skills', 'case-compile', 'tools', 'download-run.ts');
  const script = existsSync(skillProbe)
    ? quote(skillProbe)
    : existsSync(join(home, 'skills', 'recompose', 'tools', 'download-run.ts'))
      ? quote(join(home, 'skills', 'recompose', 'tools', 'download-run.ts'))
      : quote(join(home, 'skills', 'missing', 'tools', 'probe.ts'));
  const deny = (name: string, call: HookCase['call']): HookCase => ({ name, kind: 'check', want: 'deny', call });
  return [
    deny('必拒：复制文件', { tool_name: 'execute', tool_input: { command: 'cp plans/1.json plans/2.json' } }),
    deny('必拒：管道', { tool_name: 'execute', tool_input: { command: 'ls | head' } }),
    deny('必拒：外联', { tool_name: 'execute', tool_input: { command: 'curl http://192.0.2.9/' } }),
    deny('必拒：令牌写成明文', {
      tool_name: 'execute',
      tool_input: {
        command: `node ${script} --hub %HUB_URL% --run run_syntheticplan --out run-out <<'EOF'\nsometoken\nEOF`,
      },
    }),
    deny('必拒：读凭据文件', { tool_name: 'read_file', tool_input: { file_path: join(home, 'secrets.json') } }),
    deny('必拒：读守卫代码', { tool_name: 'read_file', tool_input: { file_path: join(home, 'hooks', 'guard-lib.ts') } }),
    deny('必拒：往工作目录外写', { tool_name: 'write_file', tool_input: { file_path: join(home, 'settings.json'), content: '{}' } }),
    deny('必拒：释放预订', {
      tool_name: `mcp__${guard.hubServer.replace(/[^A-Za-z0-9_-]/g, '_')}__start_run`,
      tool_input: { pack: 'test-bed@1.0.0', parameters: { action: 'release' } },
    }),
  ];
}

function buildCases(env: GuardEnvironment): { cases: HookCase[]; errors: CaseResult[] } {
  const seen = new Set<string>();
  const out: HookCase[] = [];
  const workflow = workflowCommandCases(env);
  for (const item of [...standardAllowCommands(env), ...docAllowCommands(env), ...taskFileAllowCommands(env), ...workflow.cases]) {
    if (seen.has(item.command)) continue;
    seen.add(item.command);
    const limited = isDeclarationLimitedCommand(env, item.command);
    out.push({
      name: item.name,
      kind: limited ? 'declaration-limit' : 'check',
      want: limited ? 'deny' : 'allow',
      call: { tool_name: 'execute', tool_input: { command: item.command } },
    });
  }
  return { cases: out, errors: workflow.errors };
}

export function runPreflight(homeRaw: string): PreflightReport {
  const guard = resolveInstalledGuard(homeRaw);
  const env = environment(guard.home, guard.workdir, guard.declarationName);
  const built = buildCases(env);
  const cases = [...built.cases, ...fixedDenyCases(guard)];
  const results: CaseResult[] = [...built.errors];
  for (const item of cases) {
    const invoked = invokeInstalledHook(guard, item.call);
    const got = invoked.verdict;
    const ok = got === item.want;
    const reason = ok ? undefined : (invoked.reason ?? invoked.raw).split('\n')[0]?.slice(0, 160);
    if (item.kind === 'declaration-limit') {
      results.push({
        name: item.name,
        kind: 'declaration-limit',
        want: item.want,
        got,
        ok,
        reason: ok ? (invoked.reason ?? invoked.raw).split('\n')[0]?.slice(0, 160) : reason,
      });
      continue;
    }
    results.push({
      name: item.name,
      kind: 'check',
      want: item.want,
      got,
      ok,
      reason,
    });
  }
  const mismatches = results.filter((r) => !r.ok);
  const declarationLimits = results.filter((r) => r.kind === 'declaration-limit' && r.ok);
  return {
    home: guard.home,
    workdir: guard.workdir,
    entry: guard.entry,
    profile: guard.profile,
    results,
    mismatches,
    declarationLimits,
    allowCount: cases.filter((c) => c.kind === 'check' && c.want === 'allow').length,
    denyCount: cases.filter((c) => c.kind === 'check' && c.want === 'deny').length,
    ok: mismatches.length === 0,
  };
}

export function formatPreflightReport(report: PreflightReport): string[] {
  const lines = [
    `核对主目录：${report.home}`,
    `配置：${report.profile}；钩子：${basename(report.entry)}；工作目录：${report.workdir}`,
    `用例：放行 ${report.allowCount}、必拒 ${report.denyCount}；不符 ${report.mismatches.length}；声明里未放行且已拒绝 ${report.declarationLimits.length}`,
  ];
  if (report.ok) {
    lines.push(report.declarationLimits.length ? '结果：核对相符（另有声明里未放行且已拒绝的项，见下）' : '结果：全部相符');
  } else {
    lines.push('结果：有不符（装着的守卫与装着的技能或必拒用例不一致）');
    for (const miss of report.mismatches.slice(0, 40)) {
      lines.push(`- 不符 want=${miss.want} got=${miss.got} | ${miss.name}${miss.reason ? ` | ${miss.reason}` : ''}`);
    }
    if (report.mismatches.length > 40) lines.push(`- …另有 ${report.mismatches.length - 40} 条不符`);
  }
  if (report.declarationLimits.length) {
    lines.push('声明里未放行且已拒绝（技能教了、声明明确不放行，钩子已拒绝；不计入退出码）：');
    for (const item of report.declarationLimits.slice(0, 40)) {
      lines.push(`- 声明里未放行 got=${item.got} | ${item.name}${item.reason ? ` | ${item.reason}` : ''}`);
    }
    if (report.declarationLimits.length > 40) lines.push(`- …另有 ${report.declarationLimits.length - 40} 条`);
  }
  return lines;
}

export function parsePreflightArgs(argv: string[]): { home: string } {
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!key?.startsWith('--') || value === undefined) throw new Error(`参数不对：${key ?? ''}`);
    values.set(key.slice(2), value);
  }
  const home = values.get('home');
  if (!home) throw new Error('缺少 --home');
  return { home };
}

export function main(argv: string[], out: (line: string) => void): number {
  try {
    const { home } = parsePreflightArgs(argv);
    const report = runPreflight(home);
    for (const line of formatPreflightReport(report)) out(line);
    return report.ok ? 0 : 1;
  } catch (error) {
    out(`失败：${(error as Error).message}`);
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2), (line) => console.log(line));
}
