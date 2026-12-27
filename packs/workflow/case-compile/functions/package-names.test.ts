import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkReadLine } from '../../../../hub/dispatch/read-line.ts';
import { hostPackage, HOST_FOLDER, packageAnswers, WIRE } from '../testing/python-package.ts';
import { goesOnAfter, packageLine, packageLines, Packages, readPackage, type HostPackage, type PythonClasses } from './package-names.ts';
import { readonlyLinuxProblem } from './readonly-linux.ts';

/** What a Python says of some of its classes. */
const PYTHON: PythonClasses = { version: [3, 9], own: { 'builtins.Exception': ['args', 'with_traceback'], 'enum.IntEnum': ['bit_length', 'name', 'value'], 'collections.abc.MutableMapping': ['pop', 'update'] } };
const host = (...packages: HostPackage[]): Packages => new Packages({ version: [3, 8], packages, all: true }, PYTHON);
const wire = hostPackage('wire-4.1.0', WIRE), packages = host(wire);
const made = (path: string, name: string, from = packages) => { const found = from.named(path, name); assert.equal(found?.kind, 'class', `${path}.${name}`); return (found as Extract<typeof found, { kind: 'class' }>).made; };
const publicOf = (names: Iterable<string> | null): string[] | null => names && [...names].filter((name) => !name.startsWith('_')).sort();
/** Whether an object of a class is known not to have a name. */
const lacks = (path: string, name: string, attribute: string, { heirs = false, from = packages } = {}): boolean => from.membersOf(made(path, name, from), heirs)?.has(attribute) === false;

test('the two reads of a package are lines that every gate on their way takes; a package whose name makes one too long, or is no plain name, is not read', () => {
  for (const name of ['h2-4.1.0', 'hyperframe-6.0.1', 'typing_ext-4.13.2+local']) {
    const lines = packageLines(HOST_FOLDER, name)!;
    for (const line of Object.values(lines)) {
      assert.equal(readonlyLinuxProblem(line), null);
      const sent = checkReadLine(line, '^[^\\x00-\\x1f\\x7f]{1,400}$');
      assert.equal(sent.ok && sent.line, line, 'the Hub sends it as it is, also to an executor that stops at 400 characters');
    }
  }
  assert.equal(packageLines(HOST_FOLDER, `${'long_name_'.repeat(3)}-1.0`), null);
  for (const [folder, name] of [[HOST_FOLDER, 'a b-1'], [HOST_FOLDER, "x';id;'-1"], ['/usr/local/$(id)', 'h2-4.1.0'], ['relative', 'h2-4.1.0']] as const) assert.equal(packageLines(folder, name), null, name);
});

test('the modules of a package and what each defines are read from its source', () => {
  assert.deepEqual([...wire.names.files].sort(), ['wire', 'wire._inner', 'wire.codes', 'wire.errors', 'wire.events', 'wire.fast', 'wire.link', 'wire.tools']);
  assert.deepEqual(publicOf(packages.shownIn('wire.codes')), ['CODES', 'Code', 'DEFAULT_CODE', 'HIGH', 'LAST_CODE', 'LOW', 'enum']);
  assert.deepEqual(publicOf(packages.shownIn('wire.events')), ['Closed', 'ClosedByPeer', 'Code', 'DataSeen', 'Event', 'LOW', 'WindowGrown']);
  // The names of a star import are those of its module.
  assert.deepEqual(['Link', 'open_link', 'Code', 'HIGH'].map((name) => packages.namesOf('wire')!.has(name)), [true, true, true, true]);
  assert.deepEqual([packages.hasModule('wire.events'), packages.hasModule('wire.fast'), packages.hasModule('wire.event'), packages.hasModule('wire._other'), packages.hasModule('other')], [true, true, false, null, null]);
  assert.deepEqual(publicOf(packages.namesOf('wire.tools')), ['end_marker'], 'an empty module has nothing but what another may put into it');
  assert.deepEqual(packages.titleOf('wire.events'), 'wire 4.1.0');
});

test('a class has what it and the classes it is made from define and assign, and what Python gives them', () => {
  assert.deepEqual(['stream', 'length', 'body', 'delta', 'code'].map((name) => lacks('wire.events', 'DataSeen', name)), [false, false, false, true, true]);
  assert.deepEqual(['FINE', 'value', 'BROKEN'].map((name) => lacks('wire.codes', 'Code', name)), [false, false, true]);
  assert.deepEqual(['args', 'reason'].map((name) => lacks('wire.errors', 'Busy', name)), [false, true], 'a class made from one of another module and of Python');
  assert.deepEqual(['lookup', 'pop', 'find'].map((name) => lacks('wire.link', 'Table', name)), [false, false, true]);
  assert.deepEqual(['LIMIT', 'send', 'role', 'received'].map((name) => lacks('wire.link', 'Link', name)), [false, false, false, true], 'the words of a description are no names');
  // isinstance finds the classes made from it too, of which one may stand in a module that is not opened.
  const { 'wire/_inner.py': _hidden, ...open } = WIRE, from = host(hostPackage('wire-4.1.0', open));
  assert.deepEqual([lacks('wire.events', 'Closed', 'reason'), ...['Closed', 'ClosedByPeer', 'WindowGrown'].map((name) => lacks('wire.events', name, 'reason', { heirs: true, from }))], [true, false, false, true]);
  assert.equal(packages.membersOf(made('wire.events', 'WindowGrown'), true), null);
  assert.equal(lacks('wire.events', 'DataSeen', 'end_marker'), false, 'the package sets it on an object from outside');
});

test('the parameters of functions, methods and classes are read, and not where a decorator, a second definition or an open end leaves them unsure', () => {
  const takes = (path: string, name: string) => { const found = packages.named(path, name); return found?.kind === 'call' ? found.parameters : null; };
  assert.deepEqual([takes('wire.link', 'open_link'), takes('wire.link', 'tune'), takes('wire.link', 'watch'), takes('wire.link', 'wrapped')], [{ names: ['address', 'role', 'timeout'], any: false }, { names: ['link'], any: true }, { names: ['link', 'seconds'], any: false }, null]);
  const link = made('wire.link', 'Link');
  assert.deepEqual([packages.methodOf(link, '__init__')?.names, packages.methodOf(link, 'send')?.names, packages.methodOf(link, 'parse'), packages.methodOf(link, 'later')], [['self', 'role', 'window', 'on_close'], ['self', 'stream', 'data', 'end', 'padding'], null, null]);
  const other = hostPackage('other-1.0', { 'other.py': 'def twice(a): pass\ndef twice(b): pass\ndef union(\n    a: int\n    | str,\n    b=1,\n): pass\ndef replaced(a): pass\nreplaced = str\n' }), from = host(other);
  for (const name of ['twice', 'union', 'replaced']) assert.equal(from.named('other', name), null, name);
});

test('nothing is missing where the source does not settle what is there', () => {
  for (const name of ['Loose', 'Filled', 'Branched']) assert.equal(packages.membersOf(made('wire.link', name), false), null, name);
  const modules: Record<string, string> = {
    getter: 'def __getattr__(name): return name\n', filled: 'for name in ("a", "b"):\n    globals()[name] = 1\n', starred: 'from elsewhere import *\n', replaced: 'import sys\nsys.modules[__name__] = object()\n',
    branched: 'try:\n    if FAST:\n        from fast import a\nexcept ImportError:\n    a = None\n', windows: 'def a(x,\r\n      y): pass\r\n',
  };
  const from = host(hostPackage('loose-1.0', { ...Object.fromEntries(Object.entries(modules).map(([name, text]) => [`loose/${name}.py`, text])), 'loose/__init__.py': 'x = 1\n', 'loose/put.py': 'import sys\nsys.modules["loose.placed"] = object()\n', 'loose/placed.py': 'y = 1\n',
    'loose/classes.py': 'from elsewhere import Base\nimport functools\nclass Foreign(Base): pass\nclass Kept(metaclass=Base): pass\n@functools.wraps\nclass Wrapped: pass\nclass Slotted:\n    __slots__ = ("a", "b")\nclass Tupled:\n    def __init__(self, data):\n        (\n            self.a,\n            b,\n        ) = data\nclass Bare:\n    a = 1\n' }));
  for (const name of [...Object.keys(modules), 'placed']) assert.equal(from.namesOf(`loose.${name}`), null, name);
  for (const name of ['Foreign', 'Kept', 'Wrapped', 'Slotted', 'Tupled']) assert.equal(from.membersOf(made('loose.classes', name, from), false), null, name);
  assert.deepEqual([from.namesOf('loose')!.has('z'), lacks('loose.classes', 'Bare', 'b', { from })], [false, true]);
  // The classes of a newer Python may have names that this one does not know.
  assert.equal(new Packages({ version: [3, 12], packages: [wire], all: true }, PYTHON).membersOf(made('wire.errors', 'WireError'), false), null);
  // Beside a package that was not read: it may have put a module into the folder of this one, and none into a module that is a file.
  const beside = new Packages({ version: [3, 8], packages: [wire], all: false }, PYTHON);
  assert.deepEqual([beside.hasModule('wire.event'), beside.hasModule('wire.events.Shut'), beside.hasModule('wire.events')], [null, false, true]);
});

test('a comment, an empty line, a loop or a deeper margin in the source hides no name: what stands behind it is read, or the module or the class is open', () => {
  const files = {
    'part/__init__.py': '', 'part/codes.py': 'A = 1\nB = 2\nC = 3\n',
    'part/listed.py': 'from part.codes import (\n    A,\n    # the second\n    B,\n)\n', 'part/spaced.py': 'from part.codes import (\n    A,\n\n    B\n)\n', 'part/closed.py': 'from part.codes import (\n    A,\n    B  # the second\n)\n',
    'part/hashed.py': '# What an import of this gives (#12)\n#\n# is said here.\nfrom part.codes import A\n\n\ndef later(a): pass\n',
    'part/said.py': '# This is a class of its own,\nclass Said:\n    # and the class below,\n    def one(self): pass\n',
    'part/two.py': 'from part.codes import A; from part.codes import B\nimport sys; C = 1\n', 'part/lazy.py': 'from part.codes import A as __getattr__\n', 'part/made.py': 'vars()["A"] = 1\n', 'part/run.py': 'exec("A = 1")\n',
    'part/deep.py': 'class Wide:\n        first = 1\n        def go(self): pass\nclass Bare:\n        second = 1\n', 'part/loop.py': 'class Looped:\n    for name in ("a", "b"):\n        locals()[name] = 1\n    def go(self): pass\n',
    'part/lent.py': 'def other(self, name): return name\nclass Lent:\n    __getattr__ = other\n', 'part/margin.py': 'class Low:\n    def send(self, a): pass\nclass High(Low):\n    """A text\nto the margin."""\n    def send(self, a, more=1): pass\n',
  };
  const part = hostPackage('part-1.0', files), from = host(part), has = (path: string, name: string): boolean => from.namesOf(`part.${path}`)?.has(name) !== false;
  assert.deepEqual([part.names.modules.size, part.names.whole], [Object.keys(files).length, true]);
  for (const [path, name] of [['listed', 'A'], ['listed', 'B'], ['spaced', 'B'], ['closed', 'B'], ['hashed', 'A'], ['hashed', 'later'], ['said', 'Said'], ['two', 'B'], ['two', 'C'], ['lazy', 'any'], ['made', 'A'], ['run', 'A']] as const) assert.equal(has(path, name), true, `${path} ${name}`);
  assert.deepEqual([has('closed', 'C'), has('hashed', 'C'), has('said', 'C'), lacks('part.said', 'Said', 'one', { from }), lacks('part.said', 'Said', 'two', { from })], [false, false, false, false, true], 'what was read whole is still judged');
  for (const [path, name] of [['deep', 'Wide'], ['deep', 'Bare'], ['loop', 'Looped'], ['lent', 'Lent']] as const) assert.equal(from.membersOf(made(`part.${path}`, name, from), false), null, name);
  assert.equal(from.methodOf(made('part.margin', 'High', from), 'send'), null, 'a line of a text at the margin parts a class from its methods; those of the class it is made from are not its own');
  // Cut off behind a comment that looks like the end, the answer ends in that file.
  const { structure, values } = packageAnswers('part-1.0', files), at = structure.indexOf('from part.codes import A\n', structure.indexOf('/part/hashed.py\n'));
  const cut = readPackage(`# Read-only output of host host1 for "awk"\n# It shows it\n${structure.slice(0, at + 20)}`, values)!;
  assert.deepEqual([cut.modules.has('part.deep'), cut.modules.has('part.hashed'), cut.whole], [true, false, false]);
});

test('an answer that was cut off says nothing of the file it ends in, of those behind it, nor what is made from a class, and nothing of any object where it lacks what the package gives them; one with a word hidden by a gateway says nothing of that file', () => {
  const { structure, values } = packageAnswers('wire-4.1.0', WIRE), at = (text: string, path: string): number => text.indexOf(`${HOST_FOLDER}/${path}`);
  const cut = readPackage(structure.slice(0, at(structure, 'wire/events.py') + 400), values)!, from = host({ ...wire, names: cut });
  assert.deepEqual([[...cut.modules.keys()].sort(), cut.whole, cut.files.has('wire.link')], [['wire', 'wire.codes', 'wire.errors'], false, true]);
  assert.deepEqual([from.namesOf('wire.events'), from.hasModule('wire.event'), lacks('wire.errors', 'WireError', 'reason', { from }), from.membersOf(made('wire.errors', 'WireError', from), true)], [null, false, true, null]);
  assert.deepEqual([lacks('wire.errors', 'WireError', 'end_marker', { from }), lacks('wire.errors', 'WireError', 'on_close', { from })], [false, true], 'what a module gives to objects counts where the module itself was cut off, and not what its own have');
  const short = host({ ...wire, names: readPackage(structure, values.slice(0, at(values, 'wire/link.py') + 60))! });
  assert.deepEqual([short.namesOf('wire.events')!.has('Shut'), short.membersOf(made('wire.events', 'WindowGrown', short), false)], [false, null]);
  const hidden = host({ ...wire, names: readPackage(structure, values.replace(' self.delta =', ' self.token = ****'))! });
  assert.deepEqual([hidden.namesOf('wire.events'), hidden.named('wire.events', 'Closed'), hidden.namesOf('wire.codes')!.has('HIGH')], [null, null, true]);
  for (const answer of ['', '# Read-only output of host host1 for "awk"\n# It shows it\nawk: cannot open /x/RECORD (No such file or directory)\n', structure.slice(0, 30)]) assert.equal(readPackage(answer, values), null);
});

test('a read goes on where the answer before it was cut off, in lines that the gates take, until all files came whole; the answers together say what one that was not cut says', () => {
  const files = Object.fromEntries(Array.from({ length: 12 }, (_, n) => [`long/part${String(n).padStart(2, '0')}.py`, `import enum\n\n\nclass Kind${n}:\n    LIMIT = ${n}\n\n    def go${n}(self, a, b=1):\n        self.left${n} = a\n`])), whole = packageAnswers('long-1.0', files);
  for (const kind of ['structure', 'values'] as const) {
    const line = packageLine(kind, HOST_FOLDER, 'long-1.0', 21)!, sent = checkReadLine(line, '^[^\\x00-\\x1f\\x7f]{1,400}$');
    assert.deepEqual([readonlyLinuxProblem(line), sent.ok && sent.line], [null, line]);
  }
  assert.deepEqual([packageLine('structure', HOST_FOLDER, 'long-1.0'), packageLine('values', HOST_FOLDER, 'long-1.0')], Object.values(packageLines(HOST_FOLDER, 'long-1.0')!), 'the first read is as it was');
  assert.equal(packageLine('values', HOST_FOLDER, 'a_long_name_for_it-1.0.0', 10), null, 'with the count this line is too long');
  /** What an executor gives back that cuts every answer at this length. */
  const cutAt = (chars: number, kind: 'structure' | 'values'): string[] => {
    const parts: string[] = [], first = (kind === 'structure' ? whole.structure : packageAnswers('long-1.0', files).structure).slice(0, kind === 'structure' ? chars : undefined);
    for (let after: number | null = 0; after !== null && parts.length < 20;) { parts.push('# Read-only output of host host1 for "awk"\n# It shows it\n' + packageAnswers('long-1.0', files, after)[kind].slice(0, chars)); after = goesOnAfter(first, parts); }
    return parts;
  };
  const [structure, values] = [cutAt(600, 'structure'), cutAt(420, 'values')], joined = readPackage(structure, values)!, plain = readPackage(whole.structure, whole.values)!;
  assert.ok(structure.length > 2 && values.length > 2, `${structure.length} and ${values.length} reads`);
  assert.deepEqual(joined, plain);
  assert.deepEqual([joined.whole, joined.allGiven], [true, true]);
  assert.deepEqual([readPackage(structure.slice(0, 2), values)!.whole, readPackage([structure[0]!, structure[2]!], values)!.whole], [false, false], 'a part that is missing leaves the package open');
  assert.deepEqual([goesOnAfter(whole.structure, [whole.structure]), goesOnAfter(whole.structure, ['']), goesOnAfter('', [whole.structure])], [null, null, null]);
  const one = packageAnswers('long-1.0', files, 3).values;
  assert.equal(goesOnAfter(whole.structure, [one.slice(0, 80)]), null, 'one file alone that is longer than an answer');
});

test('a word that a gateway hides concerns its file, and the classes of the modules that the file imports over all steps where a whole line is hidden; an attribute before the hidden word is there', () => {
  const files = {
    'veil/__init__.py': '', 'veil/base.py': 'class Base:\n    def __init__(self): self.one = 1\n', 'veil/middle.py': 'from .base import Base\n\n\nclass Middle(Base):\n    def go(self): pass\n',
    'veil/keys.py': 'def fill(middle):\n    middle.secret = 1\n    middle.later = 2\n\n\nclass Keys:\n    def go(self): pass\n', 'veil/lazy.py': 'def fill(it):\n    from .middle import Middle\n    it.secret = 1\n    it.later = 2\n',
    'veil/apart.py': 'from .keys import Keys\n\n\nclass Apart:\n    def go(self): pass\n',
  }, { structure, values } = packageAnswers('veil-1.0', files), masked = (path: string, from: string, to: string): string => { const at = values.indexOf(`/${path}\n`); return values.slice(0, at) + values.slice(at).replace(from, () => to); };
  const veil = (text: string): Packages => host({ name: 'veil', version: '1.0', names: readPackage(structure, text)! }), judged = (from: Packages, path: string, name: string): boolean => lacks(path, name, 'later_on', { from });
  const plain = veil(values), word = veil(masked('veil/keys.py', ' middle.secret =\n', ' middle.secret ****\n')), line = veil(masked('veil/lazy.py', ' it.secret =\n it.later =\n', ' it.secret ****\n ****\n'));
  assert.deepEqual([['veil.base', 'Base'], ['veil.middle', 'Middle'], ['veil.apart', 'Apart']].map(([path, name]) => [plain, word, line].map((from) => judged(from, path!, name!))), [[true, true, false], [true, true, false], [true, true, true]]);
  assert.deepEqual([lacks('veil.apart', 'Apart', 'secret', { from: word }), word.namesOf('veil.keys')], [false, null], 'the attribute before the hidden word is given to objects, whatever hides behind it');
});
