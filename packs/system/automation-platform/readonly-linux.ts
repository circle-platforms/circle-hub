// Shared by the installed Hub and both workflow packs. Regenerate the isolated pack copies with npm run gen:contracts.
interface BothTexts { message: string; english: string }

/** POSIX-subset command syntax only, or product lexical rules when `lexer` is provided; the caller must establish a command role before using this lexer. */
export function hasBalancedCommandText(text: string, lexer?: { quote_chars?: readonly ('"' | "'")[]; backslash_escape?: boolean }): boolean {
  const quotes = lexer?.quote_chars ?? ['"', "'"];
  const backslashEscape = lexer?.backslash_escape ?? true;
  if (backslashEscape && text.endsWith('\\')) return false;
  let quote: string | null = null; let escaped = false;
  for (const char of text) {
    if (escaped) { escaped = false; continue; }
    if (backslashEscape && char === '\\' && quote !== "'") { escaped = true; continue; }
    if (quote !== null) { if (char === quote) quote = null; }
    else if (quotes.includes(char as '"' | "'")) quote = char;
  }
  return quote === null;
}

/** A refusal in the words the Hub shows and, where these are Chinese, the same in English for the model that wrote the command. */
const refuse = (message: string, english: string = message): BothTexts => ({ message, english });

const CONTROL_CHARS = /[\u0000-\u001f\u007f\u0085\u2028\u2029]/;

const SPECIAL_READONLY = new Set([
  'hostname',
  'echo',
  'ip',
  'ifconfig',
  'find',
  'curl',
  'nghttp',
  'h2load',
  'openssl',
]);

// Long options require an exact spelling. getopt_long accepts unique prefixes
// (https://man7.org/linux/man-pages/man3/getopt_long.3.html), including write options.
// A colon in the short option list requires a value, two colons make it optional inline.
// A suffix "=" in the long option list requires a value, "=?" makes it optional inline.
// The gateway's corresponding _RO_OPTIONS table has the same read-only entries.
const READ_OPTIONS: Record<string, readonly [string, string]> = {
  cat: [
    "AbEnstTuv",
    "show-all number-nonblank show-ends number squeeze-blank show-tabs show-nonprinting help version",
  ],
  head: [
    "qv0123456789zc:n:",
    "quiet silent verbose zero-terminated help version bytes= lines=",
  ],
  tail: [
    "Ffqv0123456789zrc:n:s:",
    "retry quiet silent verbose zero-terminated help version bytes= lines= max-unchanged-stats= pid= sleep-interval= follow=?",
  ],
  grep: [
    "EFGPivwxbHhLlonqscaIUrzRZyTe:f:m:A:B:C:d:D:",
    "extended-regexp fixed-strings basic-regexp perl-regexp ignore-case invert-match word-regexp line-regexp null-data no-messages count files-without-match files-with-matches only-matching quiet silent text binary line-number byte-offset with-filename no-filename initial-tab null recursive dereference-recursive line-buffered help version regexp= file= max-count= before-context= after-context= context= directories= devices= exclude= exclude-from= exclude-dir= include= label= binary-files= color=? colour=?",
  ],
  wc: [
    "clLmw",
    "bytes chars lines max-line-length words help version files0-from=",
  ],
  ls: [
    "aAbBcCdDfFgGhHiklLmMnNoOpPqQrRsStuUvxXZ1I:T:w:",
    "all almost-all author escape directory dired file-type full-time group-directories-first human-readable inode kibibytes literal numeric-uid-gid no-group hide-control-chars show-control-chars reverse size recursive si context zero help version block-size= format= hide= ignore= indicator-style= sort= time= time-style= tabsize= width= quoting-style= classify=? color=? hyperlink=?",
  ],
  stat: [
    "fLtc:",
    "dereference file-system terse help version format= printf= cached=?",
  ],
  file: [
    "bcdhiklLnNrsvzZ0e:f:F:m:P:",
    "brief checking-printout debug dereference no-dereference ignore-printf mime mime-type mime-encoding keep-going list no-buffer no-pad raw special-files version compress compress-no-fork print0 help exclude= exclude-quiet= files-from= separator= magic-file= parameter=",
  ],
  du: [
    "abcDhHkLlsxS0PB:d:t:X:",
    "all apparent-size count-links dereference dereference-args human-readable inodes kilo one-file-system no-dereference separate-dirs si summarize total null help version block-size= exclude= exclude-from= files0-from= max-depth= threshold= time-style= time=?",
  ],
  df: [
    "aHhiklmPTB:t:x:",
    "all human-readable inodes local no-sync portability si total print-type help version block-size= type= exclude-type= output=?",
  ],
  free: [
    "bkmghtlVwc:s:",
    "bytes kilo mega giga tera peta kibi mebi gibi tebi pebi human si lohi total wide help version count= seconds=",
  ],
  ps: [
    "aAdefHjlLMPsTwZC:G:g:o:p:t:U:u:",
    "context cumulative deselect forest headers no-headers no-heading info version help cols= columns= width= rows= lines= format= group= user= Group= User= pid= ppid= sid= tty= sort=",
  ],
  uptime: [
    "psV",
    "pretty since help version",
  ],
  uname: [
    "amnrspvio",
    "all machine nodename kernel-release kernel-name processor hardware-platform operating-system kernel-version help version",
  ],
  id: [
    "aGgnruzZ",
    "group groups name real user zero context help version",
  ],
  whoami: [
    "",
    "help version",
  ],
  which: [
    "a",
    "all help version skip-dot skip-tilde show-dot show-tilde tty-only",
  ],
  ss: [
    "aBbdeEilmnoOprRsStuUwxXz46HZTA:f:F:",
    "all listening numeric resolve options extended memory processes info summary timers contexts ipv4 ipv6 packet netlink sctp tcp udp raw unix help version oneline bpf cgroup no-header query= family= filter=",
  ],
  netstat: [
    "acCDeFgilMnNoprstTuvVwWxA:",
    "all continuous cache extend fib groups interfaces listening masquerade numeric numeric-hosts numeric-ports numeric-users programs route statistics timer verbose wide tcp udp raw unix udplite sctp help version protocol=",
  ],
  cut: [
    "nszb:c:d:f:",
    "complement only-delimited zero-terminated help version bytes= characters= fields= delimiter= output-delimiter=",
  ],
  tr: [
    "cCdst",
    "complement delete squeeze-repeats truncate-set1 help version",
  ],
  sort: [
    "bCcdfigMhnRrsuVzmk:S:t:T:",
    "ignore-leading-blanks check dictionary-order ignore-case general-numeric-sort ignore-nonprinting month-sort human-numeric-sort numeric-sort random-sort reverse stable unique version-sort zero-terminated merge help version batch-size= buffer-size= field-separator= files0-from= key= parallel= random-source= sort= temporary-directory=",
  ],
  uniq: [
    "cdiuzf:s:w:D::",
    "count repeated ignore-case unique zero-terminated help version skip-fields= skip-chars= check-chars= all-repeated=? group=?",
  ],
  sed: [
    "nErsuze:l:",
    "quiet silent regexp-extended separate unbuffered null-data posix sandbox debug help version expression= line-length=",
  ],
  awk: [
    "bcCMNOPStVe:F:v:L::",
    "characters-as-bytes traditional copyright gen-pot bignum use-lc-numeric optimize posix sandbox non-decimal-data lint-old no-optimize re-interval help version source= field-separator= assign= lint=?",
  ],
  date: [
    "uRd:r:I::",
    "universal utc rfc-email rfc-822 help version date= reference= rfc-3339= iso-8601=?",
  ],
  arp: [
    "aenvVhA:H:i:",
    "all numeric verbose version help protocol= hardware-type= device=",
  ],
};
READ_OPTIONS.egrep = READ_OPTIONS.grep!;
READ_OPTIONS.fgrep = READ_OPTIONS.grep!;

interface ReadOptions {
  options: { name: string; value?: string; position: number }[];
  operands: string[];
  firstOperandAt: number;
}

function readOptions(bin: string, args: string[]): ReadOptions | BothTexts {
  const [short, long] = READ_OPTIONS[bin]!;
  const arity = new Map<string, 'flag' | 'required' | 'optional'>();
  for (const match of short.matchAll(/([^:])(:{0,2})/g)) {
    arity.set('-' + match[1], match[2] === ':' ? 'required' : match[2] === '::' ? 'optional' : 'flag');
  }
  for (const option of long.split(' ').filter(Boolean)) {
    const [name, suffix] = option.split('=');
    arity.set('--' + name, suffix === undefined ? 'flag' : suffix === '?' ? 'optional' : 'required');
  }
  const options: ReadOptions['options'] = [];
  const operands: string[] = [];
  let endOptions = false;
  let firstOperandAt = Infinity;
  const allowed = [...arity.keys()].join(', ');
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (endOptions || arg === '-' || !arg.startsWith('-')) {
      if (operands.length === 0) firstOperandAt = i + 1;
      operands.push(arg);
      continue;
    }
    if (arg === '--') {
      endOptions = true;
      continue;
    }
    const position = i + 1;
    const invalid = () => refuse(`${bin} argument ${position}: received ${JSON.stringify(arg)}. Allowed options (full spellings): ${allowed || 'none'}`);
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      const name = eq < 0 ? arg : arg.slice(0, eq);
      const kind = arity.get(name);
      if (kind === undefined || (kind === 'flag' && eq >= 0)) return invalid();
      const value = eq >= 0 ? arg.slice(eq + 1) : kind === 'required' ? args[++i] : undefined;
      if (kind === 'required' && value === undefined) return refuse(`${bin} argument ${position}: received ${JSON.stringify(arg)}; ${name} requires a value`);
      options.push({ name, value, position });
      continue;
    }
    for (let offset = 1; offset < arg.length; offset++) {
      const name = '-' + arg[offset];
      const kind = arity.get(name);
      if (kind === undefined) return invalid();
      if (kind === 'flag') {
        options.push({ name, position });
        continue;
      }
      const value = arg.slice(offset + 1) || (kind === 'required' ? args[++i] : undefined);
      if (kind === 'required' && value === undefined) return refuse(`${bin} argument ${position}: received ${JSON.stringify(arg)}; ${name} requires a value`);
      options.push({ name, value, position });
      break;
    }
  }
  return { options, operands, firstOperandAt };
}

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
const OPENSSL_X509_FLAGS = new Set([
  '-noout', '-text', '-dates', '-startdate', '-enddate', '-subject', '-issuer', '-serial', '-next_serial',
  '-fingerprint', '-hash', '-subject_hash', '-subject_hash_old', '-issuer_hash', '-issuer_hash_old',
  '-ocspid', '-ocsp_uri', '-email', '-pubkey', '-modulus', '-purpose', '-alias',
  '-md5', '-sha1', '-sha224', '-sha256', '-sha384', '-sha512',
]);
const OPENSSL_X509_VALUES = new Set(['-in', '-inform', '-nameopt', '-certopt', '-ext', '-checkend', '-checkhost', '-checkemail', '-checkip']);

interface TokenizedSegments {
  ok: true;
  segments: string[][];
}
interface TokenizeError extends BothTexts {
  ok: false;
}
const unreadable = (message: string, english: string = message): TokenizeError => ({ ok: false, message, english });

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
  const flushSegment = (): TokenizeError | null => {
    flushWord();
    if (current.length === 0) return unreadable('只读 Linux 命令包含空的管道或分隔段', 'a read-only Linux command has nothing between two pipes or separators');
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
      if (end < 0) return unreadable('只读 Linux 命令的英文单引号未配对', 'a single quote of the read-only Linux command is not closed');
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
          if (i + 1 >= text.length) return unreadable('只读 Linux 命令不能以反斜杠结尾', 'a read-only Linux command does not end in a backslash');
          const next = text[i + 1]!;
          // In double quotes the shell only removes escapes of $, backtick, ", and backslash.
          if (['$', '`', '"', '\\'].includes(next)) {
            word += next;
            i += 2;
          } else {
            word += c;
            i++;
          }
          continue;
        }
        if (c === '"') {
          closed = true;
          i++;
          break;
        }
        if (c === '`' || c === '$') {
          return unreadable('Shell variable and command expansion is forbidden');
        }
        word += c;
        i++;
      }
      if (!closed) return unreadable('只读 Linux 命令的英文双引号未配对', 'a double quote of the read-only Linux command is not closed');
      expectCommand = false;
      continue;
    }
    if (ch === '\\') {
      if (i + 1 >= text.length) return unreadable('只读 Linux 命令不能以反斜杠结尾', 'a read-only Linux command does not end in a backslash');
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
        if (current.length === 0) return unreadable('2>&1 必须跟在只读命令之后', '2>&1 must stand behind a read-only command');
        i += 4;
        continue;
      }
      return unreadable('只读 Linux 命令禁止除 2>&1 外的重定向语法', 'a read-only Linux command takes no redirection but 2>&1');
    }
    if (ch === '`' || ch === '$') {
      return unreadable('Shell variable and command expansion is forbidden');
    }
    if ('*?[]'.includes(ch)) {
      return unreadable('Unquoted filename expansion is forbidden; quote or escape the literal pattern');
    }
    if (ch === '(' || ch === ')' || ch === '{' || ch === '}') {
      return unreadable('只读 Linux 命令禁止子 shell 或花括号块语法', 'a read-only Linux command takes no subshell and no block in braces');
    }
    if (ch === '>' || ch === '<') {
      return unreadable('只读 Linux 命令禁止重定向语法（仅允许 2>&1）', 'a read-only Linux command takes no redirection; only 2>&1 is allowed');
    }
    if (ch === '&') {
      if (text[i + 1] === '&') {
        const err = flushSegment();
        if (err) return err;
        i += 2;
        continue;
      }
      return unreadable('只读 Linux 命令禁止后台运行 & 或 &> 重定向', 'a read-only Linux command takes no & (background) and no &> (redirection)');
    }
    if (ch === '|') {
      if (text[i + 1] === '&') return unreadable('只读 Linux 命令禁止 |& 语法', 'a read-only Linux command takes no |&');
      const err = flushSegment();
      if (err) return err;
      i += text[i + 1] === '|' ? 2 : 1;
      continue;
    }
    if (ch === ';') {
      if (text[i + 1] === ';') return unreadable('只读 Linux 命令禁止 ;; 语法', 'a read-only Linux command takes no ;;');
      const err = flushSegment();
      if (err) return err;
      i++;
      continue;
    }
    if (!hasWord && ch === '#') {
      return unreadable('只读 Linux 命令禁止 shell 注释 #', 'a read-only Linux command takes no shell comment (#)');
    }
    hasWord = true;
    word += ch;
    expectCommand = false;
    i++;
  }
  if (expectCommand && !hasWord && current.length === 0) {
    return unreadable('只读 Linux 命令不能以管道或分隔符结尾', 'a read-only Linux command does not end in a pipe or a separator');
  }
  const err = flushSegment();
  if (err) return err;
  return { ok: true, segments };
}

// The programs of awk and sed that a read-only line of a test host may carry. Whatever is not named here is refused: nothing is looked for that is dangerous.
// The same rule stands in the gateway; readonly-awk-sed.json is the table that both are held against.
const FUNCTIONS = new Set(['length', 'substr', 'index', 'split', 'sub', 'gsub', 'match', 'tolower', 'toupper', 'sprintf', 'int']);
const WORDS = new Set(['BEGIN', 'END', 'if', 'else', 'print', 'printf', 'next', 'exit', 'in']);
const BUILT_IN = new Set(['NR', 'NF', 'FNR', 'FS', 'OFS', 'ORS', 'RS', 'FILENAME', 'ARGV', 'ARGC', 'RSTART', 'RLENGTH', 'SUBSEP']);
const RESERVED = new Set(['getline', 'system', 'close', 'fflush', 'function', 'func', 'while', 'for', 'do', 'delete', 'return', 'nextfile', 'switch', 'case', 'default', 'break', 'continue']);
const PAIRS = new Set(['&&', '||', '==', '!=', '<=', '>=', '!~', '++', '--', '+=', '-=', '*=', '%=']);
const SINGLE = new Set([...'{}(),;$[]+-*%=<>!~?:']);
const BEFORE_REGEX = new Set(['', '{', '}', '(', ',', ';', '!', '~', '!~', '&&', '||']);

/** The place behind a regular expression that begins behind its first slash, or -1. A slash in brackets is refused: programs differ on whether it ends the expression. */
function regexEnd(text: string, at: number): number {
  for (let i = at; i < text.length;) {
    const ch = text[i]!;
    if (ch === '/') return i + 1;
    if (ch === '\\') { if (i + 1 >= text.length) return -1; i += 2; continue; }
    if (ch !== '[') { i++; continue; }
    i++;
    if (text[i] === '^') i++;
    if (text[i] === ']') i++;
    for (;; ) {
      if (i >= text.length || text[i] === '/') return -1;
      if (text[i] === ']') { i++; break; }
      if (text[i] === '\\') { if (i + 1 >= text.length || text[i + 1] === '/') return -1; i += 2; continue; }
      if (text[i] === '[' && ':.='.includes(text[i + 1] ?? ' ')) {
        const end = text.indexOf(text[i + 1] + ']', i + 2);
        if (end < 0 || text.slice(i, end).includes('/')) return -1;
        i = end + 2; continue;
      }
      i++;
    }
  }
  return -1;
}

const outsideAwk = (word: string): BothTexts => refuse(`awk 只读程序不接受“${word}”`, `The read-only awk program does not accept ${JSON.stringify(word)}`);

/** What of an awk program is outside of the rule, or null. */
function awkProgramProblem(program: string): BothTexts | null {
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(program)) return refuse('只读命令不能含有控制字符', 'a control character');
  const open: string[] = [];
  let before = '', printing = false;
  for (let i = 0; i < program.length;) {
    const ch = program[i]!;
    if (ch === ' ') { i++; continue; }
    if (ch === '"') {
      let end = i + 1;
      while (end < program.length && program[end] !== '"') end += program[end] === '\\' ? 2 : 1;
      if (end >= program.length) return refuse('awk 字符串没有闭合', 'a string that is not closed');
      if (program.slice(i, end).includes('/inet')) return refuse('awk 只读程序不能指定网络连接', 'the name of a network connection');
      i = end + 1; before = 'value'; continue;
    }
    if (ch === '/') {
      if (!BEFORE_REGEX.has(before)) return refuse('awk 只读程序中的斜杠只能用在正则表达式里', 'a slash where no regular expression begins');
      const end = regexEnd(program, i + 1);
      if (end < 0) return refuse('awk 正则表达式没有闭合，或方括号里有斜杠', 'a regular expression that is not closed or has a slash in brackets');
      i = end; before = 'value'; continue;
    }
    const number = /^[0-9]+(?:\.[0-9]+)?/.exec(program.slice(i))?.[0];
    if (number !== undefined) { i += number.length; before = 'value'; continue; }
    const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(program.slice(i))?.[0];
    if (word !== undefined) {
      i += word.length;
      const called = /^ *\(/.test(program.slice(i));
      if (word === 'system') return refuse('awk 禁止调用 system()', 'awk must not call system()');
      if (word === 'getline') return refuse('awk 禁止使用 getline', 'awk must not use getline');
      if (RESERVED.has(word)) return outsideAwk(word);
      if (WORDS.has(word)) { if (word === 'print' || word === 'printf') printing = true; before = 'word'; continue; }
      if (called ? !FUNCTIONS.has(word) : /^[A-Z]/.test(word) && !BUILT_IN.has(word)) return outsideAwk(word);
      before = 'value'; continue;
    }
    const pair = program.slice(i, i + 2), sign = PAIRS.has(pair) ? pair : ch;
    if (sign === '|') return refuse('awk 程序内禁止管道执行', 'an awk program must not run a command through a pipe');
    if (ch === '@' && /^@(include|load)\b/.test(program.slice(i))) return refuse('awk forbids loading external code');
    if (sign === ch && !SINGLE.has(ch)) return outsideAwk(ch);
    if (sign === ch && pair === '>>') return outsideAwk('>>');
    if ((sign === '>' || sign === '>=') && printing && !open.includes('(')) return refuse('awk 禁止重定向写文件', 'awk must not write a file by redirection');
    if (sign === '{' || sign === '(' || sign === '[') open.push(sign);
    if (sign === '}' || sign === ')' || sign === ']') { if (open.pop() !== { '}': '{', ')': '(', ']': '[' }[sign]) return refuse('awk 的括号没有配对', 'brackets that do not match'); }
    if (sign === '{' || sign === '}' || sign === ';') { if (open.includes('(') || open.includes('[')) return refuse('awk 的括号没有配对', 'brackets that do not match'); printing = false; }
    i += sign.length; before = sign;
  }
  return open.length ? refuse('awk 的括号没有配对', 'brackets that do not match') : null;
}

/** What of a sed script (of sed -n) is outside of the rule, or null. */
function sedExpressionProblem(script: string): BothTexts | null {
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(script)) return refuse('只读命令不能含有控制字符', 'a control character');
  let i = 0;
  const blanks = () => { while (script[i] === ' ') i++; };
  const address = (second: boolean) => {
    const plain = (second ? /^(?:\+?[0-9]+|\$)/ : /^(?:[0-9]+|\$)/).exec(script.slice(i))?.[0];
    if (plain !== undefined) { i += plain.length; return 'yes'; }
    if (script[i] !== '/') return 'none';
    const end = regexEnd(script, i + 1);
    if (end < 0) return 'bad';
    i = end; if (script[i] === 'I') i++;
    return 'yes';
  };
  for (;;) {
    blanks(); while (script[i] === ';') { i++; blanks(); }
    if (i >= script.length) return null;
    const first = address(false);
    if (first === 'bad') return refuse('sed 正则地址没有闭合，或方括号里有斜杠', 'an address that is not closed or has a slash in brackets');
    if (first === 'yes') { blanks(); if (script[i] === ',') { i++; blanks(); if (address(true) !== 'yes') return refuse('sed 只读命令的第二个地址无效', 'an address that sed does not have'); } blanks(); if (script[i] === '!') { i++; blanks(); } }
    const command = script[i];
    if (command === 'p' || command === '=' || command === 'q') i++;
    else if (command === 's' && script[i + 1] === '/') {
      const middle = regexEnd(script, i + 2);
      if (middle < 0) return refuse('sed 替换表达式没有闭合，或方括号里有斜杠', 'a substitution that is not closed or has a slash in brackets');
      let end = middle;
      while (end < script.length && script[end] !== '/') end += script[end] === '\\' ? 2 : 1;
      if (end >= script.length) return refuse('sed 替换表达式未闭合', 'a substitution that is not closed');
      i = end + 1; while (/[gpI0-9]/.test(script[i] ?? '')) i++;
      if (/[ewW]/.test(script[i] ?? '')) return refuse('sed 禁止执行命令（e）或写文件（w/W）标志', 'sed takes no flag that runs a command (e) or writes a file (w, W)');
    } else {
      if (command === 's') return refuse('sed 替换表达式不完整', 'the substitution of sed is not complete');
      if (command === undefined) return refuse('sed 缺少命令', 'sed needs a command');
      return refuse(`sed 仅允许只读子命令，不允许 ${JSON.stringify(command)}`, `sed takes read-only commands only, and ${JSON.stringify(command)} is none`);
    }
    blanks();
    if (i < script.length && script[i] !== ';') return refuse(`sed 只读命令后不接受“${script[i]}”`, `Unexpected character after a read-only sed command: ${JSON.stringify(script[i])}`);
  }
}

function sedProblem(args: ReadOptions): BothTexts | null {
  if (!args.options.some(({name}) => ['-n', '--quiet', '--silent'].includes(name))) {
    return refuse('sed requires -n, --quiet or --silent');
  }
  const explicit = args.options.filter(({ name }) => name === '-e' || name === '--expression');
  const scripts = explicit.map(({ value }) => value!);
  // Some getopt modes stop at the first operand. In that case it can still be the script.
  if (args.firstOperandAt < (explicit[0]?.position ?? Infinity)) scripts.push(args.operands[0]!);
  for (const script of scripts) {
    const problem = sedExpressionProblem(script);
    if (problem !== null) return problem;
  }
  return null;
}

function awkProblem(args: ReadOptions): BothTexts | null {
  const explicit = args.options.filter(({ name }) => name === '-e' || name === '--source');
  const programs = explicit.map(({ value }) => value!);
  if (args.firstOperandAt < (explicit[0]?.position ?? Infinity)) programs.push(args.operands[0]!);
  for (const program of programs) {
    const problem = awkProgramProblem(program);
    if (problem !== null) return problem;
  }
  return null;
}

function ipProblem(args: string[]): BothTexts | null {
  let i = 0;
  while (i < args.length && args[i]!.startsWith('-')) {
    const flag = args[i]!;
    if (IP_LEADING_FLAGS.has(flag) || flag.startsWith('-color=')) {
      i++;
      continue;
    }
    return refuse(`ip 不允许选项 ${flag}`, `ip does not take the option ${flag} here; allowed: ${[...IP_LEADING_FLAGS].join(', ')}`);
  }
  const obj = args[i];
  if (!obj || !IP_OBJECTS.has(obj)) {
    return refuse(`ip 仅允许只读子命令 addr/address/route/link/neigh（收到 ${obj ?? '空'}）`, `ip takes only addr, address, route, link and neigh; got ${obj ?? 'nothing'}`);
  }
  const rest = args.slice(i + 1);
  if (rest.length === 0) return null;
  for (const token of rest) {
    if (IP_MUTATING.has(token)) return refuse(`ip ${obj} 禁止修改动作 ${token}`, `ip ${obj} must not change anything; got ${token}`);
  }
  const first = rest[0]!;
  if (obj === 'route' && first === 'get') return null;
  if (first === 'show' || first === 'list' || first === 'dev') return null;
  return refuse(`ip ${obj} 仅允许 show/list/dev 只读查询（收到 ${first}）`, `ip ${obj} takes only show, list and dev; got ${first}`);
}

function ifconfigProblem(args: string[]): BothTexts | null {
  if (args.length === 0) return null;
  if (args.length === 1 && (args[0] === '-a' || args[0] === '-s' || /^[A-Za-z0-9][A-Za-z0-9._:@-]*$/.test(args[0]!))) {
    return null;
  }
  return refuse('ifconfig 仅允许无参数或单个接口名只读查询', 'ifconfig takes no argument or the name of one interface');
}

function findProblem(args: string[]): BothTexts | null {
  for (const arg of args) {
    if (/^-(?:exec|execdir|ok|okdir|delete|fls|fprint|fprint0|fprintf)(?:$|=)/i.test(arg)) {
      return refuse(`find 禁止修改或执行选项 ${arg}`, `find takes no option that changes or runs something; got ${arg}`);
    }
  }
  return null;
}

function opensslProblem(args: string[]): BothTexts | null {
  const sub = args[0];
  if (sub === 'version') {
    for (const arg of args.slice(1)) {
      if (!OPENSSL_VERSION_FLAGS.has(arg)) return refuse(`openssl version 不允许参数 ${arg}`, `openssl version does not take ${arg}; allowed: ${[...OPENSSL_VERSION_FLAGS].join(', ')}`);
    }
    return null;
  }
  if (sub === 'x509') {
    let noOut = false;
    for (let i = 1; i < args.length; i++) {
      const arg = args[i]!;
      if (OPENSSL_X509_FLAGS.has(arg)) {
        if (arg === '-noout') noOut = true;
      } else if (OPENSSL_X509_VALUES.has(arg) && i + 1 < args.length) {
        i++;
      } else {
        return refuse(`openssl x509 argument ${i}: received ${JSON.stringify(arg)}. Allowed options: ${[...OPENSSL_X509_FLAGS, ...OPENSSL_X509_VALUES].join(', ')}`);
      }
    }
    return noOut ? null : refuse('openssl x509 requires -noout');
  }
  return refuse(`openssl 仅允许 version 或 x509 -noout 只读查询（收到 ${sub ?? '空'}）`, `openssl takes only version and x509 -noout; got ${sub ?? 'nothing'}`);
}

function dateProblem(args: ReadOptions): BothTexts | null {
  return args.operands.every(arg => arg.startsWith('+')) ? null : refuse('date requires + at the start of every format operand');
}

function hostnameProblem(args: string[]): BothTexts | null {
  for (const arg of args) {
    if (!HOSTNAME_FLAGS.has(arg)) return refuse(`hostname 仅允许只读显示选项（禁止修改主机名参数 ${arg}）`, `hostname takes only options that show the name and must not set it; got ${arg}, allowed: ${[...HOSTNAME_FLAGS].join(', ')}`);
  }
  return null;
}

function segmentOptionsProblem(bin: string, args: string[]): BothTexts | null {
  const parsed = readOptions(bin, args);
  if ('message' in parsed) return parsed;
  switch (bin) {
    case 'sed':
      return sedProblem(parsed);
    case 'awk':
      return awkProblem(parsed);
    case 'date':
      return dateProblem(parsed);
    case 'uniq':
      return parsed.operands.length <= 1 ? null : refuse('uniq forbids an output file operand');
    default:
      return null;
  }
}

/** What a line that only reads may run, and how to learn a tool's presence without running it. The task of a writer has it, and so has the refusal of a program: two rounds lost 226 calls to guessing, and of 197 reads by writers that were told only that the line reads, 58 read nothing. */
export const ALLOWED_PROGRAMS = `Allowed programs: ${[...Object.keys(READ_OPTIONS), ...SPECIAL_READONLY].sort().join(', ')}. curl, nghttp and h2load only with --version. ip route also accepts get. Programs may be joined with | ; && or ||. Leave a space after a quoted word. Shell expansion and output files are not allowed. To see whether a tool is there, use which <tool>. A program is never run for that.`;

/** program: the one that is not on the list. */
export interface LinuxRefusal extends BothTexts { program?: string }
const notListed = (bin: string): LinuxRefusal => ({ ...refuse(`${bin} is not on the read-only list of host commands. ${ALLOWED_PROGRAMS}`), program: bin });

function segmentProblem(segment: string[]): LinuxRefusal | null {
  const [bin, ...args] = segment;
  if (!bin) return refuse('只读 Linux 命令段缺少可执行程序名', 'a part of the read-only Linux command names no program');
  if (bin.includes('=')) return refuse(`只读 Linux 命令禁止环境变量赋值前缀 ${bin}`, `a read-only Linux command takes no variable in front of the program; got ${bin}`);
  if (bin.includes('/')) return refuse(`只读 Linux 命令必须使用白名单内的裸命令名（不允许路径 ${bin}）`, `a read-only Linux command names its program without a path; got ${bin}`);
  if (Object.hasOwn(READ_OPTIONS, bin)) return segmentOptionsProblem(bin, args);
  if (bin === 'echo') return null;
  if (!SPECIAL_READONLY.has(bin)) return notListed(bin);
  // These programs have their own grammar. None accepts arbitrary double-dash options.
  const longFlags = bin === 'hostname' ? [...HOSTNAME_FLAGS].filter(flag => flag.startsWith('--'))
    : ['curl', 'nghttp', 'h2load'].includes(bin) ? ['--version']
      : bin === 'find' ? ['--help', '--version'] : [];
  for (const [i, arg] of args.entries()) {
    if (arg.startsWith('--') && arg !== '--' && !longFlags.includes(arg)) {
      return refuse(`${bin} argument ${i + 1}: received ${JSON.stringify(arg)}. Allowed long options (full spellings): ${longFlags.join(', ') || 'none'}`);
    }
  }
  switch (bin) {
    case 'ip':
      return ipProblem(args);
    case 'ifconfig':
      return ifconfigProblem(args);
    case 'find':
      return findProblem(args);
    case 'curl':
      return args.length === 1 && (args[0] === '-V' || args[0] === '--version')
        ? null
        : refuse('curl may only be asked for its version (-V or --version). What it can do is listed in that answer; a request belongs in a step of the plan.');
    case 'nghttp':
      return args.length === 1 && args[0] === '--version' ? null : refuse('nghttp may only be asked for its version (--version); a request belongs in a step of the plan.');
    case 'h2load':
      return args.length === 1 && args[0] === '--version' ? null : refuse('h2load may only be asked for its version (--version); a request belongs in a step of the plan.');
    case 'openssl':
      return opensslProblem(args);
    case 'hostname':
      return hostnameProblem(args);
    default:
      return notListed(bin);
  }
}

/** The words of the Hub for a command readonlyLinuxRefusal refuses. */
export const readonlyLinuxProblem = (cmd: string): string | null => readonlyLinuxRefusal(cmd)?.message ?? null;

/**
 * Deterministic read-only Linux shell validator shared by `device_readonly_shell` plan checks and `tools/host-read.ts`.
 * Returns null when the command is an allowed single-line balanced read-only command/pipeline, or a refusal reason.
 */
export function readonlyLinuxRefusal(cmd: string): LinuxRefusal | null {
  if (typeof cmd !== 'string') return refuse('只读 Linux 命令必须是字符串', 'a read-only Linux command must be a string');
  const trimmed = cmd.trim();
  if (!trimmed) return refuse('只读 Linux 命令不能为空', 'the read-only Linux command is empty');
  if (CONTROL_CHARS.test(trimmed)) return refuse('只读 Linux 命令必须是单行文字，不能包含换行或控制字符', 'a read-only Linux command is one line, without a line break or a control character');
  if (!hasBalancedCommandText(trimmed)) return refuse('只读 Linux 命令引号必须成对且不能以反斜杠结尾', 'the quotes of a read-only Linux command are closed, and it does not end in a backslash');
  const tokenized = tokenizePipeline(trimmed);
  if (!tokenized.ok) return refuse(tokenized.message, tokenized.english);
  for (const segment of tokenized.segments) {
    const err = segmentProblem(segment);
    if (err) return err;
  }
  return null;
}

/** Only devices under test have a separate command grammar. */
export function hostReadRefusal(device: unknown, line: string): LinuxRefusal | null {
  const type = device && typeof device === 'object' && 'type' in device ? device.type : undefined;
  return type === 'load-balancer' ? null : readonlyLinuxRefusal(line);
}
