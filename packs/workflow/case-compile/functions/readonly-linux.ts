import { hasBalancedCommandText } from './binding.ts';

const CONTROL_CHARS = /[\u0000-\u001f\u007f\u0085\u2028\u2029]/;

const SIMPLE_READONLY = new Set([
  'cat',
  'head',
  'tail',
  'grep',
  'egrep',
  'fgrep',
  'wc',
  'ls',
  'stat',
  'file',
  'du',
  'df',
  'free',
  'ps',
  'uptime',
  'uname',
  'id',
  'whoami',
  'which',
  'ss',
  'netstat',
  'cut',
  'tr',
]);

const SPECIAL_READONLY = new Set([
  'date',
  'hostname',
  'ip',
  'ifconfig',
  'arp',
  'awk',
  'sort',
  'uniq',
  'sed',
  'find',
  'curl',
  'nghttp',
  'h2load',
  'openssl',
]);

/**
 * Options of the otherwise plain reading programs that act on the host: ss -K/--kill destroys sockets, file -C/--compile writes a compiled
 * magic file, df --sync flushes the file systems. The jump-host gateway, the last gate, refuses the same ones (gateway/tools.py
 * _RO_ACTING_OPTIONS, its release 0.6.9), so that a line this check passes is not refused there. A GNU long option may be cut to any prefix
 * that is still unique, so every prefix of these long options is refused with it.
 */
const ACTING_OPTIONS = new Map<string, { short: string; long: string }>([
  ['ss', { short: 'K', long: 'kill' }],
  ['file', { short: 'C', long: 'compile' }],
  ['df', { short: '', long: 'sync' }],
]);

const IP_LEADING_FLAGS = new Set([
  '-4',
  '-6',
  '-o',
  '-oneline',
  '-s',
  '-stat',
  '-stats',
  '-br',
  '-brief',
  '-d',
  '-details',
  '-j',
  '-json',
  '-r',
  '-resolve',
  '-c',
  '-color',
]);
const IP_OBJECTS = new Set(['addr', 'address', 'route', 'link', 'neigh']);
const IP_MUTATING = new Set([
  'add',
  'del',
  'delete',
  'set',
  'change',
  'chg',
  'replace',
  'rep',
  'flush',
  'append',
  'prepend',
  'save',
  'restore',
  'monitor',
]);

const HOSTNAME_FLAGS = new Set([
  '-f',
  '--fqdn',
  '--long',
  '-s',
  '--short',
  '-i',
  '--ip-address',
  '-I',
  '--all-ip-addresses',
  '-d',
  '--domain',
  '-a',
  '--alias',
  '-A',
  '--all-fqdns',
  '-y',
  '--yp',
  '--nis',
]);

const OPENSSL_VERSION_FLAGS = new Set(['-a', '-v', '-b', '-o', '-f', '-p', '-d', '-e', '-m', '-r']);
const OPENSSL_X509_FORBIDDEN = new Set([
  '-out',
  '-signkey',
  '-CA',
  '-CAkey',
  '-CAcreateserial',
  '-CAserial',
  '-req',
  '-key',
  '-clrext',
  '-addtrust',
  '-addreject',
  '-setalias',
  '-clrtrust',
  '-clrreject',
]);

interface TokenizedSegments {
  ok: true;
  segments: string[][];
}
interface TokenizeError {
  ok: false;
  message: string;
}

function tokenizePipeline(text: string): TokenizedSegments | TokenizeError {
  const segments: string[][] = [];
  let current: string[] = [];
  let word = '';
  let hasWord = false;
  let expectCommand = true;

  const flushWord = () => {
    if (hasWord) {
      current.push(word);
      word = '';
      hasWord = false;
    }
  };
  const flushSegment = (): string | null => {
    flushWord();
    if (current.length === 0) return '只读 Linux 命令包含空的管道或分隔段';
    segments.push(current);
    current = [];
    expectCommand = true;
    return null;
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === ' ' || ch === '\t') {
      flushWord();
      i++;
      continue;
    }
    if (ch === "'") {
      hasWord = true;
      const end = text.indexOf("'", i + 1);
      if (end < 0) return { ok: false, message: '只读 Linux 命令的英文单引号未配对' };
      word += text.slice(i + 1, end);
      i = end + 1;
      expectCommand = false;
      continue;
    }
    if (ch === '"') {
      hasWord = true;
      i++;
      let closed = false;
      while (i < text.length) {
        const c = text[i]!;
        if (c === '\\') {
          if (i + 1 >= text.length) return { ok: false, message: '只读 Linux 命令不能以反斜杠结尾' };
          word += text[i + 1]!;
          i += 2;
          continue;
        }
        if (c === '"') {
          closed = true;
          i++;
          break;
        }
        if (c === '`' || (c === '$' && text[i + 1] === '(')) {
          return { ok: false, message: '只读 Linux 命令禁止命令替换（反引号或 $(...)）' };
        }
        word += c;
        i++;
      }
      if (!closed) return { ok: false, message: '只读 Linux 命令的英文双引号未配对' };
      expectCommand = false;
      continue;
    }
    if (ch === '\\') {
      if (i + 1 >= text.length) return { ok: false, message: '只读 Linux 命令不能以反斜杠结尾' };
      hasWord = true;
      word += text[i + 1]!;
      i += 2;
      expectCommand = false;
      continue;
    }
    // Standalone stderr-to-stdout redirection `2>&1` is allowed after a command.
    if (!hasWord && text.slice(i, i + 4) === '2>&1') {
      const next = text[i + 4];
      const boundary =
        next === undefined ||
        next === ' ' ||
        next === '\t' ||
        next === '|' ||
        next === ';' ||
        text.slice(i + 4, i + 6) === '&&';
      if (boundary) {
        if (current.length === 0) return { ok: false, message: '2>&1 必须跟在只读命令之后' };
        i += 4;
        continue;
      }
      return { ok: false, message: '只读 Linux 命令禁止除 2>&1 外的重定向语法' };
    }
    if (ch === '`' || (ch === '$' && text[i + 1] === '(')) {
      return { ok: false, message: '只读 Linux 命令禁止命令替换（反引号或 $(...)）' };
    }
    if (ch === '(' || ch === ')' || ch === '{' || ch === '}') {
      return { ok: false, message: '只读 Linux 命令禁止子 shell 或花括号块语法' };
    }
    if (ch === '>' || ch === '<') {
      return { ok: false, message: '只读 Linux 命令禁止重定向语法（仅允许 2>&1）' };
    }
    if (ch === '&') {
      if (text[i + 1] === '&') {
        const err = flushSegment();
        if (err) return { ok: false, message: err };
        i += 2;
        continue;
      }
      return { ok: false, message: '只读 Linux 命令禁止后台运行 & 或 &> 重定向' };
    }
    if (ch === '|') {
      if (text[i + 1] === '&') return { ok: false, message: '只读 Linux 命令禁止 |& 语法' };
      const err = flushSegment();
      if (err) return { ok: false, message: err };
      i += text[i + 1] === '|' ? 2 : 1;
      continue;
    }
    if (ch === ';') {
      if (text[i + 1] === ';') return { ok: false, message: '只读 Linux 命令禁止 ;; 语法' };
      const err = flushSegment();
      if (err) return { ok: false, message: err };
      i++;
      continue;
    }
    if (!hasWord && ch === '#') {
      return { ok: false, message: '只读 Linux 命令禁止 shell 注释 #' };
    }
    hasWord = true;
    word += ch;
    expectCommand = false;
    i++;
  }
  if (expectCommand && !hasWord && current.length === 0) {
    return { ok: false, message: '只读 Linux 命令不能以管道或分隔符结尾' };
  }
  const err = flushSegment();
  if (err) return { ok: false, message: err };
  return { ok: true, segments };
}

function sedExpressionProblem(expr: string): string | null {
  let i = 0;
  const n = expr.length;
  const skipWs = () => {
    while (i < n && (expr[i] === ' ' || expr[i] === '\t' || expr[i] === ';')) i++;
  };
  const skipDelimited = (delim: string): boolean => {
    while (i < n) {
      if (expr[i] === '\\') {
        i += 2;
        continue;
      }
      if (expr[i] === delim) {
        i++;
        return true;
      }
      i++;
    }
    return false;
  };
  while (i < n) {
    skipWs();
    if (i >= n) break;
    // Skip optional sed address(es): numbers, $, /regex/, comma-separated, and optional !
    while (i < n) {
      if (/[0-9$,~+]/.test(expr[i]!)) {
        i++;
      } else if (expr[i] === '/') {
        i++;
        if (!skipDelimited('/')) return 'sed 正则地址未闭合';
      } else if (expr[i] === '\\' && i + 1 < n) {
        const delim = expr[i + 1]!;
        i += 2;
        if (!skipDelimited(delim)) return 'sed 正则地址未闭合';
      } else if (expr[i] === ' ' || expr[i] === '\t' || expr[i] === '!') {
        i++;
      } else {
        break;
      }
    }
    if (i >= n) break;
    const cmd = expr[i]!;
    if (cmd === '{' || cmd === '}' || cmd === ';') {
      i++;
      continue;
    }
    if (cmd === 's' || cmd === 'y') {
      i++;
      if (i >= n) return 'sed 替换表达式不完整';
      const delim = expr[i]!;
      i++;
      if (!skipDelimited(delim)) return 'sed 替换表达式未闭合';
      if (!skipDelimited(delim)) return 'sed 替换表达式未闭合';
      if (cmd === 's') {
        while (i < n && expr[i] !== ';' && expr[i] !== '}' && expr[i] !== '\n') {
          const flag = expr[i]!;
          if (flag === 'e' || flag === 'w' || flag === 'W') {
            return 'sed 禁止执行命令（e）或写文件（w/W）标志';
          }
          i++;
        }
      }
      continue;
    }
    if ('pPdDqQnNlxhHgG'.includes(cmd) || cmd === '=') {
      i++;
      while (i < n && /[0-9 ]/.test(expr[i]!)) i++;
      continue;
    }
    if (cmd === ':' || cmd === 'b' || cmd === 't' || cmd === 'T') {
      i++;
      while (i < n && expr[i] !== ';' && expr[i] !== '}') i++;
      continue;
    }
    return `sed 仅允许只读子命令，不允许 ${JSON.stringify(cmd)}`;
  }
  return null;
}

function sedProblem(args: string[]): string | null {
  let hasQuiet = false;
  const scripts: string[] = [];
  let explicitScript = false;
  let endOpts = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!endOpts && arg === '--') {
      endOpts = true;
      continue;
    }
    if (!endOpts && arg.startsWith('--')) {
      if (arg === '--in-place' || arg.startsWith('--in-place=')) return 'sed 禁止原地修改（-i/--in-place）';
      if (arg === '--file' || arg.startsWith('--file=')) return 'sed 禁止从脚本文件执行（-f/--file）';
      if (arg === '--quiet' || arg === '--silent') {
        hasQuiet = true;
        continue;
      }
      if (arg === '--expression') {
        const next = args[++i];
        if (next === undefined) return 'sed --expression 缺少表达式';
        scripts.push(next);
        explicitScript = true;
        continue;
      }
      if (arg.startsWith('--expression=')) {
        scripts.push(arg.slice('--expression='.length));
        explicitScript = true;
        continue;
      }
      continue;
    }
    if (!endOpts && arg.startsWith('-') && arg.length > 1) {
      const flags = arg.slice(1);
      for (let k = 0; k < flags.length; k++) {
        const f = flags[k]!;
        if (f === 'i') return 'sed 禁止原地修改（-i）';
        if (f === 'f') return 'sed 禁止从脚本文件执行（-f）';
        if (f === 'n') hasQuiet = true;
        if (f === 'e') {
          const rest = flags.slice(k + 1);
          const expr = rest || args[++i];
          if (expr === undefined) return 'sed -e 缺少表达式';
          scripts.push(expr);
          explicitScript = true;
          break;
        }
      }
      continue;
    }
    if (!explicitScript) {
      scripts.push(arg);
      explicitScript = true;
    }
  }
  if (!hasQuiet) return 'sed 仅允许只读模式（必须带 -n/--quiet 且禁止 -i）';
  for (const script of scripts) {
    const err = sedExpressionProblem(script);
    if (err) return err;
  }
  return null;
}

function awkProgramProblem(prog: string): string | null {
  // Strip double-quoted strings and /regex/ literals so comparisons inside strings don't false-positive.
  let stripped = '';
  let i = 0;
  while (i < prog.length) {
    const ch = prog[i]!;
    if (ch === '"') {
      i++;
      while (i < prog.length) {
        if (prog[i] === '\\') {
          i += 2;
          continue;
        }
        if (prog[i] === '"') {
          i++;
          break;
        }
        i++;
      }
      stripped += '""';
      continue;
    }
    stripped += ch;
    i++;
  }
  if (/\bsystem\s*\(/.test(stripped)) return 'awk 禁止调用 system()';
  if (/\bgetline\b/.test(stripped)) return 'awk 禁止使用 getline';
  if (/(^|[^|])\|([^|]|$)/.test(stripped)) return 'awk 程序内禁止管道执行';
  if (/>>/.test(stripped) || /\bprintf?\b[^;{}]*>/.test(stripped)) return 'awk 禁止重定向写文件';
  return null;
}

function awkProblem(args: string[]): string | null {
  const programs: string[] = [];
  let explicitProgram = false;
  let endOpts = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!endOpts && arg === '--') {
      endOpts = true;
      continue;
    }
    if (!endOpts && arg.startsWith('--')) {
      if (arg === '--file' || arg.startsWith('--file=') || arg === '--include' || arg.startsWith('--include=') || arg === '--load' || arg.startsWith('--load=')) {
        return `awk 禁止 ${arg}`;
      }
      if (arg === '--source') {
        const next = args[++i];
        if (next === undefined) return 'awk --source 缺少程序参数';
        programs.push(next);
        explicitProgram = true;
        continue;
      }
      if (arg.startsWith('--source=')) {
        programs.push(arg.slice('--source='.length));
        explicitProgram = true;
        continue;
      }
      if (arg === '--field-separator' || arg === '--assign') {
        i++;
        continue;
      }
      continue;
    }
    if (!endOpts && arg.startsWith('-') && arg.length > 1) {
      if (arg === '-f' || arg.startsWith('-f') || arg === '-i' || arg.startsWith('-i') || arg === '-l' || arg.startsWith('-l')) {
        return `awk 禁止 ${arg}`;
      }
      if (arg === '-e') {
        const next = args[++i];
        if (next === undefined) return 'awk -e 缺少程序参数';
        programs.push(next);
        explicitProgram = true;
        continue;
      }
      if (arg.startsWith('-e')) {
        programs.push(arg.slice(2));
        explicitProgram = true;
        continue;
      }
      if (arg === '-F' || arg === '-v') {
        i++;
        continue;
      }
      continue;
    }
    if (!explicitProgram) {
      programs.push(arg);
      explicitProgram = true;
    }
  }
  for (const program of programs) {
    const err = awkProgramProblem(program);
    if (err) return err;
  }
  return null;
}

function ipProblem(args: string[]): string | null {
  let i = 0;
  while (i < args.length && args[i]!.startsWith('-')) {
    const flag = args[i]!;
    if (IP_LEADING_FLAGS.has(flag) || flag.startsWith('-color=')) {
      i++;
      continue;
    }
    return `ip 不允许选项 ${flag}`;
  }
  const obj = args[i];
  if (!obj || !IP_OBJECTS.has(obj)) {
    return `ip 仅允许只读子命令 addr/address/route/link/neigh（收到 ${obj ?? '空'}）`;
  }
  const rest = args.slice(i + 1);
  if (rest.length === 0) return null;
  for (const token of rest) {
    if (IP_MUTATING.has(token)) return `ip ${obj} 禁止修改动作 ${token}`;
  }
  const first = rest[0]!;
  if (first === 'show' || first === 'list' || first === 'dev') return null;
  return `ip ${obj} 仅允许 show/list/dev 只读查询（收到 ${first}）`;
}

function ifconfigProblem(args: string[]): string | null {
  if (args.length === 0) return null;
  if (args.length === 1 && (args[0] === '-a' || args[0] === '-s' || /^[A-Za-z0-9][A-Za-z0-9._:@-]*$/.test(args[0]!))) {
    return null;
  }
  return 'ifconfig 仅允许无参数或单个接口名只读查询';
}

function findProblem(args: string[]): string | null {
  for (const arg of args) {
    if (/^-(?:exec|execdir|ok|okdir|delete|fls|fprint|fprint0|fprintf)(?:$|=)/i.test(arg)) {
      return `find 禁止修改或执行选项 ${arg}`;
    }
  }
  return null;
}

function opensslProblem(args: string[]): string | null {
  const sub = args[0];
  if (sub === 'version') {
    for (const arg of args.slice(1)) {
      if (!OPENSSL_VERSION_FLAGS.has(arg)) return `openssl version 不允许参数 ${arg}`;
    }
    return null;
  }
  if (sub === 'x509') {
    const rest = args.slice(1);
    if (!rest.includes('-noout')) return 'openssl x509 必须带 -noout 只读参数';
    for (const arg of rest) {
      if (OPENSSL_X509_FORBIDDEN.has(arg)) return `openssl x509 禁止写/签发参数 ${arg}`;
    }
    return null;
  }
  return `openssl 仅允许 version 或 x509 -noout 只读查询（收到 ${sub ?? '空'}）`;
}

function dateProblem(args: string[]): string | null {
  let endOpts = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!endOpts && arg === '--') {
      endOpts = true;
      continue;
    }
    if (!endOpts && arg.startsWith('--')) {
      if (arg === '--set' || arg.startsWith('--set=') || arg === '--file' || arg.startsWith('--file=')) {
        return `date 禁止修改或读取文件参数 ${arg}`;
      }
      if (arg === '--date' || arg === '--reference') {
        i++;
        continue;
      }
      continue;
    }
    if (!endOpts && arg.startsWith('-') && arg.length > 1) {
      for (let k = 1; k < arg.length; k++) {
        const f = arg[k]!;
        if (f === 's' || f === 'f') return `date 禁止修改或读取文件参数 ${arg}`;
        if (f === 'I') break;
        if (f === 'd' || f === 'r') {
          if (k === arg.length - 1) i++;
          break;
        }
      }
      continue;
    }
    if (!arg.startsWith('+')) return 'date 禁止设置系统时间（格式参数必须以 + 开头）';
  }
  return null;
}

function hostnameProblem(args: string[]): string | null {
  for (const arg of args) {
    if (!HOSTNAME_FLAGS.has(arg)) return `hostname 仅允许只读显示选项（禁止修改主机名参数 ${arg}）`;
  }
  return null;
}

function sortProblem(args: string[]): string | null {
  for (const arg of args) {
    if (arg === '--') break;
    if (arg === '-o' || arg === '--output' || arg.startsWith('--output=') || arg === '--compress-program' || arg.startsWith('--compress-program=')) {
      return `sort 禁止写文件或外部程序选项 ${arg}`;
    }
    if (arg.startsWith('-') && !arg.startsWith('--') && arg.slice(1).includes('o')) {
      return `sort 禁止写文件选项 ${arg}`;
    }
  }
  return null;
}

function uniqProblem(args: string[]): string | null {
  let positional = 0;
  let endOpts = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!endOpts && arg === '--') {
      endOpts = true;
      continue;
    }
    if (!endOpts && arg.startsWith('-') && arg.length > 1) {
      if (arg === '-f' || arg === '-s' || arg === '-w' || arg === '--skip-fields' || arg === '--skip-chars' || arg === '--check-chars') {
        i++;
      }
      continue;
    }
    positional++;
    if (positional > 1) return 'uniq 禁止指定输出文件参数';
  }
  return null;
}

function arpProblem(args: string[]): string | null {
  for (const arg of args) {
    if (arg === '--') break;
    if (arg === '--set' || arg === '--delete' || arg === '--file') return `arp 禁止修改选项 ${arg}`;
    if (arg.startsWith('-') && !arg.startsWith('--') && /[sdf]/.test(arg.slice(1))) {
      return `arp 禁止修改选项 ${arg}`;
    }
  }
  return null;
}

function actingOptionProblem(bin: string, args: string[]): string | null {
  const acting = ACTING_OPTIONS.get(bin);
  if (acting === undefined) return null;
  for (const arg of args) {
    if (arg === '--') break;
    if (arg.startsWith('--')) {
      const name = arg.slice(2).split('=')[0]!;
      if (name !== '' && acting.long.startsWith(name)) return `${bin} option acts on the host instead of reading it: ${arg}`;
    } else if (arg.startsWith('-') && acting.short !== '' && arg.slice(1).includes(acting.short)) {
      return `${bin} option acts on the host instead of reading it: ${arg}`;
    }
  }
  return null;
}

function segmentProblem(segment: string[]): string | null {
  const [bin, ...args] = segment;
  if (!bin) return '只读 Linux 命令段缺少可执行程序名';
  if (bin.includes('=')) return `只读 Linux 命令禁止环境变量赋值前缀 ${bin}`;
  if (bin.includes('/')) return `只读 Linux 命令必须使用白名单内的裸命令名（不允许路径 ${bin}）`;
  if (SIMPLE_READONLY.has(bin)) return actingOptionProblem(bin, args);
  if (!SPECIAL_READONLY.has(bin)) {
    return `命令 ${bin} 不在只读 Linux 命令白名单中`;
  }
  switch (bin) {
    case 'ip':
      return ipProblem(args);
    case 'ifconfig':
      return ifconfigProblem(args);
    case 'sed':
      return sedProblem(args);
    case 'awk':
      return awkProblem(args);
    case 'find':
      return findProblem(args);
    case 'curl':
      return args.length === 1 && (args[0] === '-V' || args[0] === '--version')
        ? null
        : 'curl 仅允许 -V 或 --version 只读版本查询';
    case 'nghttp':
      return args.length === 1 && args[0] === '--version' ? null : 'nghttp 仅允许 --version 只读版本查询';
    case 'h2load':
      return args.length === 1 && args[0] === '--version' ? null : 'h2load 仅允许 --version 只读版本查询';
    case 'openssl':
      return opensslProblem(args);
    case 'date':
      return dateProblem(args);
    case 'hostname':
      return hostnameProblem(args);
    case 'sort':
      return sortProblem(args);
    case 'uniq':
      return uniqProblem(args);
    case 'arp':
      return arpProblem(args);
    default:
      return `命令 ${bin} 不在只读 Linux 命令白名单中`;
  }
}

/**
 * Deterministic read-only Linux shell validator shared by `device_readonly_shell` plan checks and `tools/host-read.ts`.
 * Returns null when the command is an allowed single-line balanced read-only command/pipeline, or a refusal reason: in Chinese, except
 * that the options which act on the host (see `ACTING_OPTIONS`) are refused in English, in the words of the gateway.
 */
export function readonlyLinuxProblem(cmd: string): string | null {
  if (typeof cmd !== 'string') return '只读 Linux 命令必须是字符串';
  const trimmed = cmd.trim();
  if (!trimmed) return '只读 Linux 命令不能为空';
  if (CONTROL_CHARS.test(trimmed)) return '只读 Linux 命令必须是单行文字，不能包含换行或控制字符';
  if (!hasBalancedCommandText(trimmed)) return '只读 Linux 命令引号必须成对且不能以反斜杠结尾';
  const tokenized = tokenizePipeline(trimmed);
  if (!tokenized.ok) return tokenized.message;
  for (const segment of tokenized.segments) {
    const err = segmentProblem(segment);
    if (err) return err;
  }
  return null;
}
