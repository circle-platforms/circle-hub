// The names a Python package on a test host has, taken from the text of its source: what each module defines, and what its classes and their objects have. Python itself cannot be asked: the
// gate of a host read lets no line through that runs it. Where the text does not settle what exists, a module or a class is open, and nothing is called missing from it.

/** An executor may stop at this length of a line (HOST_PACKAGES_LINE). A package whose name makes a longer one is not read. */
const LINE_CHARS = 400;
/**
 * The reads of a package, each one line of awk over its source. Of an answer 16,000 characters are given back, which holds h2 whole, and of the 28 files of aioquic ten.
 * `structure` has the files of the package, then of each its classes, functions, decorators and imports whole, and of any other line at the margin the first word, which ends a class. An empty
 * line stands for a branch or a loop one step from the margin, in which names may be defined that stand too deep to be printed. `values` has what is assigned at the margin, in a class and
 * to an attribute. A path begins a file, and "#" says that nothing was cut off. Modules whose names begin with _ are named and not opened.
 * `after`: so many of the files that are opened came whole before (goesOnAfter), and this read goes on behind them. It does not name the files again. With the count the line of a long name
 * is too long, and what was cut off of such a package stays unknown.
 */
export function packageLine(kind: 'structure' | 'values', folder: string, name: string, after = 0): string | null {
  if (!/^\/[\w./-]+$/.test(folder) || !/^[\w.+-]+$/.test(name)) return null;
  const opened = `ARGV[ARGC++]=substr(FILENAME,1,${folder.length + 1})$1`;
  const files = kind === 'structure' && !after ? `{if($1~"[.]py$|so$"){print$1;if($1!~"/_[a-z]|o$")${opened}}next}` : `{if($1!~"/_[a-z]|[^y]$"${after ? `&&${after - 1}<n++` : ''})${opened};next}`;
  const lines = kind === 'structure'
    ? [String.raw`{p=q||$0~"^ *@|class |def [^_]|f __[ign]|import |seta|__di|ys.mod|glob";q=p&&$0~"[[(,\\\\] *(#.*)?$"}`, `p||$0~"^    (if |for |try:)|^[$-~]"{if(!p)sub(/ .*/,"");gsub(/  /," ");print}`]
    : [`$0~"^[$-~]|^ ? ? ? ?([^ #][^(]*=|[^ #:.]+: )|^[ (]*[^(]*[.][^_(][^(=!<>]*=[^=]|^[^[(]*[])] ="{if(/^[^ ]/){c=NR;if($0!~"=|: |^cl")$0="-"}`, String.raw`sub(/=[^=\\]*([(["{].*)?$/,"=");gsub(/  +/," ");if(!s[c$0]++)print}`];
  const line = `awk -F, 'NR==FNR${files}FNR<2{print FILENAME}${lines.join('')}END{print"#"}' ${folder}/${name}.dist-info/RECORD`;
  return line.length > LINE_CHARS ? null : line;
}
/** The first read of each kind, null where one of them is no line that an executor takes. */
export function packageLines(folder: string, name: string): { structure: string; values: string } | null {
  const structure = packageLine('structure', folder, name), values = packageLine('values', folder, name);
  return structure === null || values === null ? null : { structure, values };
}
/** An answer that is still cut off after so many reads is left as it is. */
export const ANSWER_PARTS = 6;
/** The names of the files that keep the two answers, beside the other reads of the test hosts. */
export const answerFiles = (name: string): { structure: string; values: string } => ({ structure: `names-${name}`, values: `names-${name}-values` });
/** The file of a read that goes on where the one before it was cut off, the second being part 2. No version of a package ends so. */
export const partFile = (file: string, part: number): string => (part < 2 ? file : `${file}.part${part}`);
/** The lines that `structure` prints whole, and where one goes on in the next: its program has the same two. A comment may look like either. */
const WHOLE = /^ *@|class |def [^_]|f __[ign]|import |seta|__di|ys.mod|glob/, GOES_ON = /[[(,\\] *(?:#.*)?$/, COMMENT = /^\s*#/;

export interface Parameters { names: string[]; /** It takes any keyword. */ any: boolean }
export interface ClassNames {
  module: string; name: string; bases: string[];
  /** What the class and its methods define and assign, and maybe more: a name that is not here is not defined in the class. `shown` are those that certainly are. */
  names: Set<string>; shown: Set<string>;
  /** The parameters of its methods, null for one that is defined twice or has a decorator, which may change them. */
  methods: Map<string, Parameters | null>;
  /** Its objects may have more names. */
  open: boolean;
  /** Another class may stand under its name, or it may be made from others than were read. */
  vague: boolean;
}
interface Imported { module: string; name?: string }
export interface ModuleNames {
  name: string; /** It is the __init__.py of a folder, into which another package may put modules. */ folder: boolean; names: Set<string>; shown: Set<string>; classes: Map<string, ClassNames>; functions: Map<string, Parameters | null>;
  /** The module, or the name of one, that an imported name stands for: more than one where a second import stands in for the first. */
  imports: Map<string, Imported[]>;
  /** The modules it takes all names of. */
  stars: string[];
  open: boolean;
  /** A gateway hid words of it, and a name of it may be among these. */
  masked: boolean;
  /** Every module that it imports or takes a name from, wherever it does, also as the module that such a name would be. */
  reaches: Set<string>;
}
export interface PackageNames {
  /** All modules of the package, those that were not opened included. */
  files: Set<string>;
  modules: Map<string, ModuleNames>;
  /** Attributes that the package gives to objects from outside of their class. `allGiven`: the answer that has them was not cut off. */
  given: Set<string>; allGiven: boolean;
  /** Every module was read whole, so that no class of the package is unknown. */
  whole: boolean;
}

/** The dotted name of h2/events.py, h2/__init__.py or lxml/etree.cpython-38-x86_64-linux-gnu.so. */
const moduleOf = (path: string): string => path.replace(/\.(?:py|[^/]*so)$/, '').replace(/\/__init__$/, '').replaceAll('/', '.');
/** The module a module lies in, empty for one that lies in none. */
export const parentOf = (name: string): string => name.slice(0, Math.max(0, name.lastIndexOf('.')));
const lastOf = (name: string): string => name.slice(name.lastIndexOf('.') + 1);

const HEADER = /^(?:# .*\n)+/, MASK = '****';
/** The path in a line that begins a file, null for any other line. A path in a text begins no file. */
const pathIn = (line: string, folder: string, listed: ReadonlySet<string>): string | null => (line.startsWith(`${folder}/`) && listed.has(line.slice(folder.length + 1)) ? line.slice(folder.length + 1) : null);
/** The line that says that nothing was cut off, -1 where there is none. A comment of nothing but "#" is printed too where the line before it goes on, and is no end. */
function endOf(answer: readonly string[]): number { const last = answer.lastIndexOf('#'); return GOES_ON.test(answer[last - 1] ?? '') && answer.slice(last + 1).some(Boolean) ? -1 : last; }
/** The first answer of `structure` in its lines, the files that it names, in their order, and the folder they are in. Null where it does not name them all. */
function listingOf(answer: string): { lines: string[]; at: number; folder: string; listed: string[] } | null {
  // The kept answers begin with two lines about the read. A comment of the source may look like them.
  const lines = answer.replace(HEADER, '').split('\n'), at = lines.findIndex((line) => line === '#' || line.startsWith('/')), own = lines.slice(0, Math.max(at, 0));
  const path = own.filter((one) => one && lines[at]!.endsWith(`/${one}`)).sort((a, b) => b.length - a.length)[0];
  return path === undefined ? null : { lines: lines.slice(at), at, folder: lines[at]!.slice(0, -path.length - 1), listed: own.filter((line) => /^\w/.test(line)) };
}
/**
 * Where the next read of one kind goes on, as packageLine takes it: behind the files that came whole. Null where nothing was cut off, and where one file alone is longer than an answer.
 * `structure`: the first answer of that kind. `answers`: those of the kind that is asked for, in turn.
 */
export function goesOnAfter(structure: string, answers: readonly string[]): number | null {
  const listing = listingOf(structure);
  if (!listing) return null;
  const listed = new Set(listing.listed), lines = (answers.at(-1) ?? '').replace(HEADER, '').split('\n'), begun = lines.flatMap((line) => pathIn(line, listing.folder, listed) ?? []);
  if (endOf(lines) >= 0 || begun.length < 2) return null;
  // awk counts every file that it opens. Where a package has one more whose name ends in y, a file that came whole comes once more.
  const after = listing.listed.filter((path) => path.endsWith('.py') && !/\/_[a-z]/.test(path)).indexOf(begun.at(-1)!);
  return after > 0 ? after : null;
}
/** The answers of one kind as one. Each goes on with the file in which the one before it was cut off, or somewhat before it. */
function joined(answers: readonly (readonly string[])[], folder: string, listed: ReadonlySet<string>): readonly string[] {
  return answers.reduce((before, next) => {
    const cut = before.findLastIndex((line) => pathIn(line, folder, listed) !== null), from = next.findIndex((line) => pathIn(line, folder, listed) !== null);
    return endOf(before) < 0 && cut >= 0 && next.includes(before[cut]!) ? [...before.slice(0, cut), ...next.slice(from)] : before;
  });
}
/**
 * The files of an answer, each with its lines. The last one counts only where another mark follows it, as the rest was cut off. One whose lines end in \r may lack a name. One in which a gateway hid a word
 * may too, and is among `masked`.
 */
function filesOf(answer: readonly string[], folder: string, listed: ReadonlySet<string>): { files: Map<string, string[]>; whole: boolean; masked: Set<string> } {
  const files = new Map<string, string[]>(), masked = new Set<string>(), end = endOf(answer);
  let at: string | null = null, lines: string[] = [], ended = false, whole = true;
  for (const [i, line] of answer.entries()) {
    const next = i === end ? '' : pathIn(line, folder, listed);
    // What stands behind the end is what awk could not read.
    if (ended) { whole &&= !line; continue; }
    if (next === null) { lines.push(line); continue; }
    if (at !== null) { if (lines.some((one) => one.endsWith('\r'))) whole = false; else files.set(at, lines); if (lines.some((one) => one.includes(MASK))) masked.add(at); }
    [at, lines, ended] = [next, [], next === ''];
  }
  return { files, whole: ended && whole, masked };
}

/** Where the brackets of a text open and close, the commas outside of them, and its comments, none of them inside a string. */
function marksOf(text: string): Array<{ at: number; sign: string; depth: number }> {
  const marks: Array<{ at: number; sign: string; depth: number }> = [];
  for (let i = 0, depth = 0, quote = ''; i < text.length; i++) {
    const c = text[i]!;
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === '#') { const end = text.indexOf('\n', i); i = end < 0 ? text.length : end; }
    else if ('([{'.includes(c)) marks.push({ at: i, sign: c, depth: depth++ });
    else if (')]}'.includes(c)) marks.push({ at: i, sign: c, depth: --depth });
    else if (c === ',') marks.push({ at: i, sign: c, depth });
  }
  return marks;
}
const withoutComments = (text: string): string => text.replace(/#.*$/gm, '').trim();
/**
 * What stands in the bracket a text begins with, at the commas between its parts, and the text behind it. Null where the bracket is not closed. A last part without a comma behind it ends what
 * was printed, and the closing bracket stands on the next line: that is so of a name and of one with a default, while an annotation may go on there.
 */
function inBrackets(text: string): { parts: string[]; rest: string } | null {
  const marks = marksOf(text), end = marks.find((mark) => mark.depth === 0 && ')]}'.includes(mark.sign)), to = end?.at ?? text.length;
  const cuts = [0, ...marks.filter((mark) => mark.sign === ',' && mark.depth === 1 && mark.at < to).map((mark) => mark.at), to];
  const parts = cuts.slice(1).map((cut, i) => withoutComments(text.slice(cuts[i]! + 1, cut))), left = marks.reduce((open, mark) => open + ('([{'.includes(mark.sign) ? 1 : ')]}'.includes(mark.sign) ? -1 : 0), 0);
  if (!end && (left !== 1 || !/^(?:\*{0,2}[\w.]+|\w+\s*(?::[^=]*)?=[\s\S]*[\w"'\])}])$/.test(parts.at(-1)!))) return null;
  return { parts: parts.filter(Boolean), rest: end ? withoutComments(text.slice(to + 1)) : ':' };
}
const parametersOf = (parts: readonly string[]): Parameters => ({ names: parts.flatMap((part) => /^[A-Za-z_]\w*/.exec(part)?.[0] ?? []), any: parts.some((part) => part.startsWith('**')) });

/** Decorators and metaclasses of Python itself that give a class no other public name. */
const PLAIN = /^(?:(?:enum\.)?unique|(?:functools\.)?total_ordering|(?:dataclasses\.)?dataclass\b.*|(?:typing\.)?(?:final|runtime_checkable)|metaclass\s*=\s*(?:(?:abc\.)?ABCMeta|(?:enum\.)?EnumMeta))$/s;

/** The classes, functions and imports of a module. True where it sets attributes by strings on objects that may be of any of its classes. */
function readStructure(module: ModuleNames, lines: readonly string[], put: Set<string>): boolean {
  let scope: ClassNames | 'module' | 'function' = 'module', decorators: string[] = [], byText = false;
  // Of each class what is defined in it, and where a part of it depends on a condition, by how far they stand from the margin: a function inside a method stands farther than the method.
  const defined = new Map<ClassNames, Array<{ name: string; depth: number; takes: Parameters | null }>>(), branches = new Map<ClassNames, number>();
  for (let i = 0; i < lines.length; i++) {
    let text = lines[i]!;
    if (COMMENT.test(text)) continue;
    for (let on = WHOLE.test(text) && GOES_ON.test(text); on && i + 1 < lines.length; on = GOES_ON.test(lines[i]!)) text = `${text.replace(/\\ *$/, '')}\n${lines[++i]!}`;
    const body = text.trimStart(), depth = text.length - body.length, made = /^class\s+(\w+)\s*(?=[(:])/.exec(body), makes = /^(?:async\s+)?def\s+(\w+)\s*/.exec(body), marks = decorators;
    // Nothing but the word it begins with was printed of a line at the margin, and nothing at all of an "if", a "for" or a "try" one step from it, unless it has one of the words of WHOLE.
    if (!text || /^ {2}(?:if |for |try:)/.test(text)) { if (typeof scope === 'object') branches.set(scope, 2); else if (scope === 'module') module.open = true; }
    if (!text) continue;
    // The bracket that closes the parameters of a function may stand at the margin.
    if (/^[)\]}]/.test(text)) continue;
    if (!depth && !made && !makes) scope = /^(?:async|def)$/.test(text) ? 'function' : 'module';
    if (/^(?:exec|locals|vars)\(/.test(text)) module.open = true;
    if (body.startsWith('@')) { decorators = [...marks, withoutComments(body.slice(1))]; continue; }
    decorators = [];
    const names = scope === 'module' ? module.names : scope === 'function' ? null : scope.names;
    if (made && depth) names?.add(made[1]!);
    else if (made) {
      const name = made[1]!, behind = body.slice(made[0].length), given = behind.startsWith('(') ? inBrackets(behind) : { parts: [], rest: withoutComments(behind) };
      // Of a class that is made twice either may be there, and what a class has on its own line is not read.
      const vague = !given || module.names.has(name) || [...marks, ...given.parts.filter((part) => /^\w+\s*=/.test(part))].some((part) => !PLAIN.test(part));
      scope = { module: module.name, name, bases: (given?.parts ?? []).filter((part) => !/^\w+\s*=/.test(part)), names: new Set(), shown: new Set(), methods: new Map(), open: !/^:\s*(?:pass|\.\.\.|(["']).*\1)?$/.test(given?.rest ?? ''), vague };
      module.classes.set(name, scope); module.names.add(name); module.shown.add(name); defined.set(scope, []);
    } else if (makes) {
      const name = makes[1]!, given = inBrackets(body.slice(makes[0].length)), takes = given && !marks.length ? parametersOf(given.parts) : null;
      if (typeof scope === 'object' && depth) { defined.get(scope)!.push({ name, depth, takes }); if (/^__getattr(?:ibute)?__$/.test(name)) scope.open = true; }
      else if (scope !== 'function' || !depth) { module.shown.add(name); module.functions.set(name, depth || module.names.has(name) ? null : takes); if (name === '__getattr__') module.open = true; }
      (depth ? names : module.names)?.add(name);
      if (!depth) scope = 'function';
    } else if (/\bimport\s/.test(body)) {
      // A line without a comma ends the names in a bracket, and any other end was not printed: a comment or an empty line stands between them.
      if (names && /[(,]$/.test(withoutComments(body))) (typeof scope === 'object' ? scope : module).open = true;
      for (const one of body.split(';')) if (/\bimport\s/.test(one)) readImport(module, one.trimStart(), names, scope === 'module');
    }
    else {
      // Another object is put in the place of a module.
      const paths = /\bsys\.modules(?:\.\w+\(|\[[^\]]*\]\s*(?:=[^=]|$))/.test(body) ? [...body.matchAll(/["']([\w.]+)["']/g)].map((one) => one[1]!) : null;
      if (/\bglobals\(|\bsys\.modules\[__name__\]/.test(body) || paths?.length === 0) module.open = true;
      for (const path of paths ?? []) put.add(path);
      for (const name of /^global\s+([\w, ]+)/.exec(body)?.[1]!.split(',') ?? []) module.names.add(name.trim());
      // What a class does so to its own objects concerns that class alone.
      if (typeof scope === 'object' && /\bsetattr\(\s*(?:self|cls)\b|\b(?:self|cls)\.__dict__/.test(body)) scope.open = true; else if (/\bsetattr\(|\.__dict__/.test(body)) byText = true;
    }
  }
  for (const [made, all] of defined) {
    const nearest = Math.min(...all.map((one) => one.depth));
    if (branches.has(made) && branches.get(made)! <= nearest) made.open = true;
    // In a module whose classes stand farther than four blanks from the margin nothing is printed of what they assign.
    else if (all.length && nearest > 2) for (const one of module.classes.values()) one.open = true;
    for (const { name, depth, takes } of all) if (depth === nearest) { made.methods.set(name, made.methods.has(name) ? null : takes); made.shown.add(name); }
  }
  return byText;
}
/** `names`: those of the module or of the class in which the import stands, null in a function. */
function readImport(module: ModuleNames, body: string, names: Set<string> | null, ofModule: boolean): void {
  const text = body.replace(/#.*$/gm, ''), whole = /^(?:from|import)\b/.test(text), [, dots = '', path = '', all] = /^from\s+(\.*)\s*([\w.]*)\s+import\b([\s\S]*)$/.exec(text) ?? [];
  const home = (module.folder ? module.name : parentOf(module.name)).split('.'), up = home.slice(0, dots.length ? home.length + 1 - dots.length : 0), from = [...up, path].filter(Boolean).join('.');
  if (all !== undefined) module.reaches.add(from);
  if (all?.trim() === '*') { module.stars.push(from); return; }
  const listed = all ?? /\bimport\s([\s\S]*)$/.exec(text)?.[1] ?? '';
  for (const one of listed.replace(/[()\\;]/g, ' ').split(',')) {
    const [, name, as] = /^\s*([\w.]+)(?:\s+as\s+(\w+))?/.exec(one) ?? [];
    if (!name) continue;
    const given = as ?? name.split('.')[0]!, target: Imported = all !== undefined ? { module: from, name } : { module: as ? name : given }, known = module.imports.get(given) ?? [];
    module.reaches.add(all === undefined ? name : `${from}.${name}`);
    names?.add(given);
    if (ofModule && whole) module.shown.add(given);
    if (ofModule && whole && !known.some((one) => one.module === target.module && one.name === target.name)) module.imports.set(given, [...known, target]);
  }
}

function readValues(module: ModuleNames, lines: readonly string[], given: Set<string>): void {
  let scope: ClassNames | null = null;
  for (const printed of lines) {
    if (COMMENT.test(printed)) continue;
    // What a gateway hides behind a word like "token" may be the "=" too. The attribute before it is there, whatever it is set to.
    if (printed.includes(MASK)) for (const [, attribute] of printed.matchAll(/\.\s*([A-Za-z_]\w*)/g)) given.add(attribute!);
    // No target stands in a comment or in a string.
    const line = printed.replace(/\s#.*$/, '').replace(/(["']).*?\1|["'].*$/g, '');
    if (!/^\s/.test(line)) { const made = /^class\s+(\w+)/.exec(line); scope = made ? module.classes.get(made[1]!) ?? null : null; if (made) continue; }
    // stream_events[0].weight = 1 defines no stream_events.
    const typed = /^\s*(?!(?:else|try|finally)\b)[\w.]+\s*(?=:)/.exec(line), last = [...line.matchAll(/(?<![=!<>:])=(?!=)/g)].at(-1), left = typed?.[0] ?? line.slice(0, last?.index ?? 0);
    if (left.includes(';')) (scope ?? module).open = true;
    // Two words that nothing parts are no target: a line of a description.
    if (/[A-Za-z_]\w*\s+[A-Za-z_]/.test(left.replace(/\[[^\]]*\]|\([^)]*\)/g, '')) && !/^\s*(?:if|elif|else|for|while|with|try|except|finally|async)\b/.test(left)) continue;
    // Some of the names stand on lines that were not printed.
    if (/^[^[(]*[\])] =|\\$|^\s*__slots__\b/.test(line)) (scope ?? module).open = true;
    for (const [, owner, attribute, name] of left.matchAll(/([\w\])]*)\s*\.\s*([A-Za-z_]\w*)|([A-Za-z_]\w*)/g)) {
      const isOwn = scope !== null && (owner === 'self' || owner === 'cls');
      if (name === undefined) { (isOwn ? scope!.names : given).add(attribute!); if (isOwn) scope!.shown.add(attribute!); continue; }
      if (!left.includes('.')) (scope ?? module).shown.add(name);
      // What is assigned to a name once more is no longer the function or the class that was defined under it.
      if (scope?.methods.has(name)) scope.methods.set(name, null); else if (!scope && module.functions.has(name)) module.functions.set(name, null);
      if (!scope && module.classes.has(name)) module.classes.get(name)!.vague = true;
      (scope?.names ?? module.names).add(name);
    }
  }
}

/** What the answers of a package say, null where the first does not even name all its files. A module counts where both kinds have it whole. Of a kind that was read in parts these are given in turn. */
export function readPackage(structure: string | readonly string[], values: string | readonly string[]): PackageNames | null {
  const [parts, others] = [structure, values].map((one) => (typeof one === 'string' ? [one] : one)) as [readonly string[], readonly string[]], listing = listingOf(parts[0] ?? '');
  if (!listing) return null;
  const { folder, listed } = listing, paths = new Set(listed), linesOf = (texts: readonly string[]): string[][] => texts.map((text) => text.replace(HEADER, '').split('\n'));
  const first = filesOf(joined([listing.lines, ...linesOf(parts.slice(1))], folder, paths), folder, paths), second = filesOf(joined(linesOf(others), folder, paths), folder, paths);
  const modules = new Map<string, ModuleNames>(), given = new Set<string>(), put = new Set<string>(), hiding: ModuleNames[] = [];
  const whole = first.whole && second.whole;
  for (const path of listed) {
    // An empty file gives no line to begin with: many a package has one for a folder.
    const none = whole && path.endsWith('/__init__.py') && !/\/_[a-z]/.test(path) ? [] : null, defined = first.files.get(path) ?? none, assigned = second.files.get(path) ?? none, name = moduleOf(path), masked = first.masked.has(path) || second.masked.has(path);
    const module: ModuleNames = { name, folder: path.endsWith('/__init__.py'), names: new Set(), shown: new Set(), classes: new Map(), functions: new Map(), imports: new Map(), stars: [], open: masked, masked, reaches: new Set() };
    const byText = readStructure(module, defined ?? assigned?.filter((line) => line.startsWith('class ')) ?? [], put);
    if (assigned) readValues(module, assigned, given);
    // Of a module that is not there whole this alone counts: what it gives to objects from outside.
    if (!defined || !assigned) continue;
    if (['globals', '__path__', '__getattr__'].some((name) => module.names.has(name))) module.open = true;
    for (const made of module.classes.values()) if (masked || byText || made.names.has('__getattr__')) made.open = true;
    if (assigned.some((line) => line.trim() === MASK)) hiding.push(module);
    modules.set(name, module);
  }
  for (const path of put) if (modules.has(path)) modules.get(path)!.open = true;
  // A line of which nothing is left may have given an attribute to any object that comes to the file: one of a class of its own, or of any module that its imports lead to over all steps.
  const led = new Set(hiding);
  for (const { reaches } of led) for (const path of reaches) if (modules.has(path)) led.add(modules.get(path)!);
  for (const { classes } of led) for (const made of classes.values()) made.open = true;
  // Of a line of a class that hides a word it is not known what the class is made from.
  const made = [...first.masked].every((path) => !first.files.get(path)?.some((line) => /^\s*class\b/.test(line) && line.includes(MASK)));
  return { files: new Set([...listed.map(moduleOf), ...put]), modules, given, allGiven: second.whole, whole: whole && made && listed.every((path) => !path.endsWith('.py') || modules.has(moduleOf(path))) };
}

export interface HostPackage { name: string; version: string; names: PackageNames }
/** The python3 of a host and the packages whose names were read. `all`: it has no other ones where these are. */
export interface PythonHost { version: readonly [number, number]; packages: readonly HostPackage[]; all: boolean }
/** The public names of the classes of Python itself, by module and name, and the version of the Python that said them. */
export interface PythonClasses { version: readonly [number, number]; own: Readonly<Record<string, readonly string[]>> }
/** What a name stands for. */
export type Named = { kind: 'module'; module: string } | { kind: 'class'; made: ClassNames } | { kind: 'call'; module: string; name: string; parameters: Parameters };
/** A class with those it is made from. `known`: they are all known. `inside`: one that is not may be of the same package. */
interface Line { classes: ClassNames[]; own: string[]; known: boolean; inside: boolean }

/** Answers what the packages of one host have. What the listings do not settle is null. */
export class Packages {
  readonly #host: PythonHost;
  readonly #modules = new Map<string, { module: ModuleNames; from: HostPackage }>();
  /** Every module and every folder of modules. */
  readonly #paths = new Set<string>();
  readonly #own: PythonClasses['own'] | null;
  readonly #lines = new Map<ClassNames, Line>();
  constructor(host: PythonHost, python: PythonClasses) {
    this.#host = host;
    for (const from of host.packages) {
      for (const [path, module] of from.names.modules) this.#modules.set(path, { module, from });
      for (const file of from.names.files) for (let path = file; path; path = parentOf(path)) this.#paths.add(path);
    }
    // On a host with a newer Python a class of it may have names that this one does not know.
    this.#own = python.version[0] > host.version[0] || python.version[0] === host.version[0] && python.version[1] >= host.version[1] ? python.own : null;
  }

  /** The package a module is of, as "h2 4.1.0"; empty where two packages have modules under one name. */
  titleOf(path: string): string { const top = path.split('.')[0]!, of = this.#host.packages.filter(({ names }) => [...names.files].some((file) => file.split('.')[0] === top)); return of.length === 1 ? `${of[0]!.name} ${of[0]!.version}` : ''; }
  /** Whether there is such a module. In a folder it may be of a package that was not read. */
  hasModule(path: string): boolean | null {
    if (this.#paths.has(path)) return true;
    const above = this.#modules.get(parentOf(path));
    return !above || above.module.open || above.module.folder && !this.#host.all || lastOf(path).startsWith('_') ? null : false;
  }
  modulesIn(path: string): string[] { return [...this.#paths].filter((one) => parentOf(one) === path).map(lastOf); }
  /** The names in a module, those included that another module may have put into it. */
  namesOf(path: string): Set<string> | null { const names = this.#namesAt(path, 'names'); return names && new Set([...names, ...this.#modules.get(path)!.from.names.given]); }
  /** Whether a module has this name in any case, also where nothing says which others it has. */
  certainly(path: string, name: string): boolean { return this.#paths.has(`${path}.${name}`) || this.#modules.get(path)?.module.shown.has(name) === true; }
  /** Those that it certainly has, to be shown, and the modules in it. */
  shownIn(path: string): string[] { return [...this.#namesAt(path, 'shown') ?? [], ...this.modulesIn(path)]; }
  #namesAt(path: string, of: 'names' | 'shown', seen: readonly string[] = []): string[] | null {
    const module = this.#modules.get(path)?.module;
    if (!module || module.open || seen.includes(path)) return null;
    const starred = module.stars.map((star) => { const more = this.#namesAt(star, of, [...seen, path]); return more && [...more, ...this.modulesIn(star)]; });
    return starred.every((one) => one !== null) ? [...module[of], ...starred.flat()] : null;
  }
  /** Whether a class is listed under this name, also in a module that may have put another thing in its place. */
  listsClass(path: string, name: string, depth = 0): boolean {
    const module = this.#modules.get(path)?.module, taken = module?.imports.get(name) ?? [];
    return module !== undefined && depth < 8 && (module.classes.has(name) || taken.some((one) => one.name !== undefined && this.listsClass(one.module, one.name, depth + 1)) || module.stars.some((star) => this.listsClass(star, name, depth + 1)));
  }
  named(path: string, name: string, depth = 0): Named | null {
    const module = this.#modules.get(path)?.module;
    // What is defined in an open module may have been put in the place of another.
    if (module?.open) return null;
    const made = module?.classes.get(name), takes = module?.functions.get(name), [from, other] = module?.imports.get(name) ?? [];
    if (made) return { kind: 'class', made };
    if (takes) return { kind: 'call', module: path, name: `${path}.${name}`, parameters: takes };
    if (from && !other && takes === undefined && depth < 8) return from.name === undefined ? { kind: 'module', module: from.module } : this.named(from.module, from.name, depth + 1);
    return module?.names.has(name) || !this.hasModule(`${path}.${name}`) ? null : { kind: 'module', module: `${path}.${name}` };
  }

  #lineOf(made: ClassNames, seen: readonly ClassNames[] = []): Line {
    const kept = this.#lines.get(made);
    if (kept) return kept;
    const line: Line = { classes: [made], own: [], known: true, inside: false }, { module, from } = this.#modules.get(made.module)!;
    for (const base of made.bases) {
      const [first, ...rest] = /^[\w.]*/.exec(base)![0].split('.'), taken = module.imports.get(first!) ?? [], here = module.names.has(first!), called = /^[\w.]*\s*\(/.test(base);
      const paths = module.classes.has(first!) || called ? [] : here ? taken.map((one) => [one.module, one.name, ...rest].filter(Boolean).join('.')) : [['builtins', first, ...rest].join('.')];
      const own = paths.flatMap((path) => (this.#own?.[path] ? [this.#own[path]] : []));
      if (own.length) { line.own.push(...own.flat()); continue; }
      // A module with a hidden word names nothing for certain, and a class of it that is made from another of it is.
      let value: Named | null = module.masked && !rest.length && !called && module.classes.has(first!) ? { kind: 'class', made: module.classes.get(first!)! } : here && !called ? this.named(made.module, first!) : null;
      for (const step of rest) value = value?.kind === 'module' ? this.named(value.module, step) : null;
      if (value?.kind === 'class' && value.made !== made && !seen.includes(value.made)) {
        const above = this.#lineOf(value.made, [...seen, made]);
        line.classes.push(...above.classes); line.own.push(...above.own); line.known &&= above.known; line.inside ||= above.inside;
      } else { line.known = false; line.inside ||= here ? !taken.length || taken.some((one) => from.names.files.has(one.module)) : module.stars.some((star) => from.names.files.has(star)); }
    }
    if (!seen.length) this.#lines.set(made, line);
    return line;
  }
  #namesIn({ classes, own, known }: Line): string[] | null { return known && !classes.some((one) => one.open || one.vague) ? [...classes.flatMap((one) => [...one.names]), ...own] : null; }
  /**
   * What an object of a class has, and with `heirs` what one of any class of the package that is made from it has. The names of the modules count in, as a line at the margin that is part of
   * a long text looks like the end of a class, and so do the attributes that the packages give to objects from outside: where these are not all known, neither is what an object has.
   */
  membersOf(made: ClassNames, heirs: boolean): Set<string> | null {
    const { from } = this.#modules.get(made.module)!, line = this.#lineOf(made), all = [line];
    if (heirs) {
      if (!from.names.whole) return null;
      const others = [...from.names.modules.values()].flatMap((one) => [...one.classes.values()]).map((one) => this.#lineOf(one));
      if (others.some((one) => !one.known && one.inside)) return null;
      all.push(...others.filter((one) => one.classes.includes(made)));
    }
    const names = all.map((one) => this.#namesIn(one)), homes = [...new Set(all.flatMap((one) => one.classes).map((one) => this.#modules.get(one.module)!))];
    return names.every((one) => one !== null) && homes.every((home) => home.from.names.allGiven) ? new Set([...names.flat(), ...homes.flatMap((home) => [...home.module.names, ...home.from.names.given])]) : null;
  }
  /** The names of a class of Python itself, by module and name, as far as this host has the same. */
  ownOf(path: string): readonly string[] | null { return this.#own?.[path] ?? null; }
  /** Its own names and those of the classes it is made from, to be shown. */
  shownOf(made: ClassNames): string[] { return this.#lineOf(made).classes.flatMap((one) => [...one.shown]); }
  /** The parameters of a method as an object of the class has it. */
  methodOf(made: ClassNames, name: string): Parameters | null {
    const line = this.#lineOf(made), having = line.classes.filter((one) => one.names.has(name));
    // What is put into a class by a string may be a method. How its objects are made is left alone.
    // One of a class may stand among the names of its module (membersOf).
    if (line.classes.some((one) => this.#modules.get(one.module)!.module.names.has(name))) return null;
    return line.known && !line.classes.some((one) => one.vague || one.open && name !== '__init__') && (having.length === 1 || having[0] === made) && !line.own.includes(name) ? having[0]!.methods.get(name) ?? null : null;
  }
  /** Whether a call of the class gives an object of just this class. */
  makes(made: ClassNames): boolean { return !this.#lineOf(made).classes.some((one) => one.names.has('__new__')); }
}
