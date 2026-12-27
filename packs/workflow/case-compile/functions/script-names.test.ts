import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { hostPackage, packageAnswers, WIRE } from '../testing/python-package.ts';
import { readPackage, type HostPackage, type PythonHost } from './package-names.ts';
import { missingText, namesTaken, PYTHON_TREE, type ReadScript } from './script-names.ts';

const python = spawnSync('python3', ['-c', '']).status === 0 ? false : 'no python3 here';
// Without its private module, which may hold a class made from any other.
const { 'wire/_inner.py': _hidden, ...OPEN } = WIRE, PACKAGES = [hostPackage('wire-4.1.0', OPEN)];
const read = (program: string): ReadScript => { const ran = spawnSync('python3', ['-I', '-c', PYTHON_TREE], { input: program, encoding: 'utf8' }); assert.equal(ran.status, 0, ran.stderr); return JSON.parse(ran.stdout) as ReadScript; };
const missing = (program: string, beside: string[] = [], packages: HostPackage[] = PACKAGES) => namesTaken(read(program), { version: [3, 8], packages, all: true }, new Set(beside)).missing;
const OWN = 'from dataclasses import dataclass\nfrom http.server import BaseHTTPRequestHandler\nfrom wire.link import Link\nclass Client:\n    def __init__(self):\n        self.link = Link("a")\n';
const LOOP = 'import wire.events\nfrom wire.link import Link\nlink = Link("a")\nfor event in link.receive(b""):\n';

test('a name that a package does not have is told with its line, what it was taken from and names that are there', { skip: python }, () => {
  const rows: Array<[string, Array<[number[], string, string[]]>]> = [
    // As in the trial: a name with one word more, taken by from, by a module and by its other name.
    ['import sys\nfrom wire.events import DataSeenEvent, Closed\n', [[[2], 'wire.events has no DataSeenEvent', ['DataSeen', 'Event']]]],
    ['import wire.events\nprint(wire.events.Shut)\nprint(1, wire.events.Shut)\n', [[[2, 3], 'wire.events has no Shut', []]]],
    ['import wire.events as happened\ndef run():\n    return happened.WindowGrownEvent\n', [[[3], 'wire.events has no WindowGrownEvent', ['WindowGrown', 'Event']]]],
    ['import wire.event\n', [[[1], 'wire has no module event', ['events']]]],
    ['from wire import connect_link\nfrom wire import event\n', [[[1], 'wire has no connect_link', ['Link', 'link', 'open_link']], [[2], 'wire has no event', ['events']]]],
    ['from wire.codes import Code\nprint(Code.FINE, Code.BROKEN)\n', [[[2], 'wire.codes.Code has no BROKEN', ['FINE', 'REFUSED']]]],
    // An object the script makes by a call of the class.
    ['from wire.link import Link\nlink = Link("a")\nlink.send_data(1, b"")\nlink.send(1, b"")\n', [[[3], 'link is an object of wire.link.Link, which has no send_data', ['send']]]],
    ['import wire.link\nlink = None\ntry:\n    link = wire.link.Link("a")\n    link.received(b"")\nexcept Exception as error:\n    print(error)\n', [[[5], 'link is an object of wire.link.Link, which has no received', ['receive']]]],
    ['from wire.link import Link\nclass Client:\n    def __init__(self):\n        self.link = Link("a")\n    def run(self):\n        self.link.flush()\n', [[[6], 'wire.link.Link has no flush', []]]],
    // One that isinstance has found.
    [`${LOOP}    if isinstance(event, wire.events.WindowGrown):\n        print(event.stream, event.amount)\n    elif isinstance(event, (wire.events.DataSeen, wire.events.Closed)):\n        print(event.length, event.kind)\n`,
      [[[6], 'event is an object of wire.events.WindowGrown, which has no amount', ['stream', 'delta']], [[8], 'event is an object of wire.events.DataSeen or wire.events.Closed, which has no kind', []]]],
    [`${LOOP}    print([one.sort for one in [event] if isinstance(one, wire.events.WindowGrown)])\n    if isinstance(event, wire.events.WindowGrown) and event.size > 0: pass\n`,
      [[[5], 'one is an object of wire.events.WindowGrown, which has no sort', ['delta', 'stream']], [[6], 'event is an object of wire.events.WindowGrown, which has no size', ['delta', 'stream']]]],
    // An argument that a function, a method or a class does not take.
    ['import wire\nlink = wire.open_link(host="a", role="b")\nother = wire.Link(role="a", size=3)\nother.send(1, b"", last=True)\n',
      [[[2], 'wire.link.open_link takes no argument host', ['address', 'role', 'timeout']], [[3], 'wire.link.Link takes no argument size', ['role', 'window', 'on_close']], [[4], 'wire.link.Link.send takes no argument last', ['stream', 'data', 'end', 'padding']]]],
    ['import wire.errors\ntry:\n    pass\nexcept wire.errors.LinkError:\n    pass\n', [[[4], 'wire.errors has no LinkError', ['WireError', 'Busy']]]],
  ];
  for (const [program, wanted] of rows) assert.deepEqual(missing(program).map(({ lines, says, near }) => [lines, says, near]), wanted, program);
  const [first] = missing('import wire.events\nwire.events.Shut\nwire.events.Shut\n'), [second] = missing('import wire\nwire.open_link("a", host=1)\n');
  assert.deepEqual([first!.package, missingText({ ...first!, near: ['Closed', 'Event'] }, 'client.py', ['host1']), missingText(second!, 'client.py', ['host1', 'host2'])], ['wire 4.1.0',
    'client.py, lines 2 and 3: wire.events has no Shut in wire 4.1.0 on host1; it has Closed, Event', 'client.py, line 2: wire.link.open_link takes no argument host in wire 4.1.0 on host1 and host2; it takes address, role, timeout']);
});

test('nothing is said where the script does not settle what a name is taken from, or takes care of it itself', { skip: python }, () => {
  const quiet: Array<[string, string, string[]?]> = [
    ['the modules of Python, whose version is another one on the host', 'import socket, wire\nfrom collections import nothing_here\nsocket.nothing_here\n'],
    ['a package that was not listed', 'import other.part\nfrom other import name\nother.part.name\n'],
    ['a private name', 'import wire.events\nfrom wire.link import _Private\nwire.events._hidden\nwire.__file__\n'],
    ['a name asked for by a string', 'import wire.events\nif hasattr(wire.events, "Shut"):\n    wire.events.Shut\nkind = getattr(wire.events, "Gone", None)\nwire.events.Gone\n'],
    ['a star import', 'from wire.events import *\nprint(Shut)\n'],
    ['code that is made while the script runs', 'import wire.events\nexec("wire.events.Shut = 1")\nwire.events.Shut\n'],
    ['modules from another folder', 'import sys\nsys.path.insert(0, "/tmp/lib")\nimport wire.events\nwire.events.Shut\n'],
    ['a module of the plan under the same name', 'import wire.events\nfrom wire import anything\nwire.events.Shut\n', ['wire']],
    ['an import the script can do without', 'try:\n    from wire.events import Shut\nexcept ImportError:\n    from wire.events import Finished as Shut\n'],
    ['an error the script handles', 'import wire.events, contextlib\ntry:\n    kind = wire.events.Shut\nexcept (ValueError, AttributeError):\n    kind = wire.events.Gone\nwith contextlib.suppress(AttributeError):\n    wire.events.Shut\n'],
    ['another way after any error', 'from wire.link import Link\nlink = Link("a")\ntry:\n    link.send(1, b"")\nexcept Exception:\n    link.write(b"")\n'],
    ['errors under a name of the script', 'import wire.events\nLACKS = (AttributeError, KeyError)\ntry:\n    wire.events.Shut\nexcept LACKS:\n    pass\n'],
    ['a call whose arguments the script may leave out', 'import wire\ntry:\n    wire.open_link("a", host=1)\nexcept TypeError:\n    wire.open_link("a")\n'],
    ['a test of the version', 'import wire\nif wire.__version__ > "4.2":\n    wire.link.Link("a").flush()\nelse:\n    wire.old_link()\n'],
    ['a name the script sets', 'from wire.link import Link\nimport wire.events\nlink = Link("a")\nlink.count = 1\nlink.count += 1\nwire.events.Mine = 2\nprint(link.count, wire.events.Mine)\n'],
    ['a name with two meanings', 'from wire.link import Link\nlink = Link("a")\nlink = open("x")\nlink.readline()\n'],
    ['a parameter under the name of a module', 'import wire.events as events\ndef run(events):\n    return events.Shut\n'],
    ['a loop over other things', 'from wire.link import Link\nlink = Link("a")\nfor link in [1]:\n    link.real\n'],
    ['what a function returns', 'import wire\nlink = wire.open_link("a")\nlink.anything\n'],
    ['a class of the package that may be another one', `${LOOP}    if isinstance(event, wire.events.Closed):\n        print(event.reason)\n    if isinstance(event, wire.events.Event):\n        print(event.length, event.delta)\n`],
    ['a class of the script made from one of the package', 'import wire.events\nclass More(wire.events.WindowGrown):\n    size = 1\ndef show(event):\n    if isinstance(event, wire.events.WindowGrown):\n        print(event.size)\n'],
    ['a name that is bound again after the test', `${LOOP}    if isinstance(event, wire.events.WindowGrown):\n        event = open("x")\n        event.readline()\n`],
    ['a function that runs after the test', `${LOOP}    if isinstance(event, wire.events.WindowGrown):\n        def later():\n            return event.anything\n`],
    ['a class with names that are not spelled out', 'from wire.link import Loose, Filled\nLoose().anything\nFilled().anything\n'],
    ['a function that takes any keyword', 'from wire.link import tune\ntune(None, speed=1, **{"a": 1})\n'],
    ['the name of a type, which is not looked at', 'import wire.events\ndef run(event: "wire.events.Shut") -> None:\n    kind: wire.events.Shut\n'],
    ['what Python gives the objects of an enumeration, and a class by its metaclass', 'import wire.codes, wire.link\ncode = wire.codes.Code(7)\ncode.to_bytes(4, "big"), code.real, code.name, wire.codes.Code.from_bytes(b"a", "big"), wire.codes.Code.mro()\nwire.link.Table.register(dict)\n'],
    ['an attribute that another class of the script has from a class of Python', `${OWN}class Handler(BaseHTTPRequestHandler):\n    def do_GET(self):\n        self.link.sendall(b"")\n`],
    ['one that it has from its own body, a property or a dataclass', `${OWN}class First:\n    link = open("x")\n    def run(self):\n        self.link.readline()\nclass Second:\n    @property\n    def link(self): return 1\n    def run(self):\n        self.link.real\n@dataclass\nclass Third:\n    link: object\n    def run(self):\n        self.link.anything\n`],
    ['one that the body of the same class gives another meaning', 'from wire.link import Link\nclass Client:\n    link = open("x")\n    def start(self):\n        self.link = Link("a")\n    def run(self):\n        self.link.readline()\n'],
    ['a name the script looks for in a list of all', 'import wire.events\nif "Shut" in dir(wire.events):\n    wire.events.Shut\nif "Gone" in wire.events.__dict__:\n    wire.events.Gone\n'],
    ['a name beside a star import of the package itself', 'import wire\nwire.HIGH\nwire.Code.FINE\nwire.DEFAULT_CODE\nwire.events.DataSeen().stream\n'],
  ];
  for (const [what, program, beside] of quiet) assert.deepEqual(missing(program, beside).map(({ says }) => says), [], what);
  assert.deepEqual(missing('import wire.events\nwire.events.Shut\n', [], []), [], 'a host of which no package was listed');
});

test('the script is read and not run', { skip: python }, () => {
  assert.deepEqual(missing('import sys, wire.events\nsys.exit(3)\nopen("/nowhere/at/all")\nwire.events.Shut\n').map(({ lines }) => lines), [[4]]);
});

// 18689 of 2026-12-26: the answer on one package had 16,000 of its 30,000 characters, and what the scripts take from the modules behind them was compared with nothing, without a word.
test('what a script takes from its packages and was compared with nothing is named', { skip: python }, () => {
  const { structure, values } = packageAnswers('wire-4.1.0', OPEN), cut = readPackage(structure.slice(0, structure.indexOf('class Table')), values)!, whole: PythonHost = { version: [3, 8], packages: PACKAGES, all: true };
  assert.ok(cut.modules.has('wire.events') && !cut.modules.has('wire.link') && cut.files.has('wire.link'));
  const part: PythonHost = { ...whole, packages: [{ ...PACKAGES[0]!, names: cut }] }, open = (program: string, host: PythonHost | null = whole, beside: string[] = []) => namesTaken(read(program), host, new Set(beside)).open;
  assert.deepEqual(open('from wire.events import DataSeen\nfrom wire.link import Link\nLink("a").flush()\n', part), ['wire.link'], 'a module behind the end of the answer');
  assert.deepEqual(open('import wire.link, wire.events\nwire.link.open_link()\nwire.events.DataSeen\nwire.link.Link\n', part), ['wire.link']);
  assert.deepEqual(open('from wire.events import DataSeen\nfrom wire.link import Link, open_link\nLink("a").send(1, b"")\n'), [], 'names that are there');
  assert.deepEqual(open('from wire.link import Loose, Filled\nLoose().anything\nFilled().fill()\nFilled().other\n'), ['wire.link.Loose', 'wire.link.Filled'], 'a class that makes names while it runs, but for one that it has in any case');
  assert.deepEqual(open('import json, os.path\nfrom otherwise.part import Query\nimport helper\n', whole, ['helper']), ['otherwise.part'], 'a package that was not listed, and neither a module of Python nor one of the plan');
  assert.deepEqual(open('import json\nfrom wire.events import Shut\nimport wire.link\n', null), ['wire.events', 'wire.link'], 'a host that was not read');
  assert.deepEqual(open('import sys, json\nsys.path.insert(0, "/tmp/lib")\nimport wire.events\nwire.events.Shut\n'), ['wire.events'], 'a script that says where its modules come from');
  assert.deepEqual(open('from wire.events import *\n'), ['wire.events']);
  assert.deepEqual(open('try:\n    from wire.link import Link\nexcept ImportError:\n    Link = None\n', part), [], 'what the script takes care of itself');
  // What it takes outside of that is not taken care of there.
  assert.deepEqual(open('import sys\ntry:\n    import h9.events, wire.link\nexcept ImportError:\n    sys.exit("none")\nh9.events.Nope()\nwire.link.Link("a")\nprint(h9)\n', part), ['h9.events', 'wire.link']);
  // Of a module that makes names while it runs a class has names that were compared with nothing, also where the class itself is certainly there.
  const loose = { ...hostPackage('loose-1.0', { 'loose/__init__.py': 'for name in ("a", "b"):\n    globals()[name] = 1\n\n\nclass Kind:\n    ONE = 1\n\n\ndef make(size): return Kind()\n' }) }, both: PythonHost = { ...whole, packages: [...PACKAGES, loose] };
  for (const program of ['from loose import Kind\nprint(Kind.THREE)\n', 'import loose\nloose.Kind.THREE\n', 'from loose import Kind\nKind().nope\n', 'import loose as other\nother.make(1, colour=2)\n', 'import loose\nloose.THREE\n']) assert.deepEqual(open(program, both), ['loose'], program);
  assert.deepEqual(open('from loose import make\nmake(3)\n', both), [], 'a name that is there, and nothing taken from it');
  // What a function gives back is no name of the package: yaml.safe_load(text).get("a").
  for (const program of ['import loose\nloose.make(3).items()\n', 'from loose import make\nmade = make(3)\nmade.get("a")\n', 'import loose\nmade = loose.make(3)\nprint(made.text.strip())\n']) assert.deepEqual(open(program, both), [], program);
  // Another package of the host was not read, and may put modules into this one: that a name is not among those of the package shows nothing then, and is said.
  const other: PythonHost = { ...whole, all: false };
  for (const program of ['from wire import conection\n', 'import wire\nwire.conection\n', 'import wire.conection\n']) assert.deepEqual([open(program, other).map((path) => path.split('.')[0]), missing(program).length], [['wire'], 1], program);
  // A module that a newer Python no longer brings is still one of Python on the host.
  assert.deepEqual(open('import asyncore, smtpd, imp, distutils.util, telnetlib, binhex, formatter, parser, symbol, dummy_threading\n'), []);
});

// In a compile of 2026-12-26 and 2026-12-27 a client of a plan was made from a class of a package, took self.quic, which that class does not have, and failed ten times on the device. The class it was made from is made from one of
// asyncio, the first parameter of a method was not looked at, and so nothing was said.
const WAVE = hostPackage('wave-1.0', {
  'wave/__init__.py': '', 'wave/core.py': 'class Core:\n    def send_headers(self, stream, headers): pass\n\n    def flush(self): pass\n',
  'wave/aio.py': 'import asyncio\nfrom .core import Core\n\n\nclass WaveProtocol(asyncio.DatagramProtocol):\n    def __init__(self, core: Core):\n        self._core = core\n        self._transport = None\n\n    def transmit(self): pass\n\n    def wave_event_received(self, event): pass\n',
});
const FROM = 'import asyncio, threading\nfrom wave.aio import WaveProtocol as P\nfrom wave.core import Core\n', IN = 'class A(P):\n    def f(self): return self.core\n';
/** All of these at one go: Python is started once. */
const taken = (programs: readonly string[], others: readonly string[] = [], beside = ['helper']): string[][] => {
  const ran = spawnSync('python3', ['-I', '-c', PYTHON_TREE.replace('tree(ast.parse(sys.stdin.read()))', '[tree(ast.parse(one)) for one in json.loads(sys.stdin.read())]')], { input: JSON.stringify(programs.map((program) => FROM + program)), encoding: 'utf8', maxBuffer: 1 << 28 });
  assert.equal(ran.status, 0, ran.stderr);
  const all = JSON.parse(ran.stdout) as Omit<ReadScript, 'tree'> & { tree: ReadScript['tree'][] };
  return all.tree.map((tree) => namesTaken({ ...all, tree }, { version: [3, 8], packages: [WAVE], all: true }, new Set(beside), others).missing.map((one) => missingText(one, 'x.py', ['host1'])));
};
const eachOf = (programs: Readonly<Record<string, string>>): Array<[string, string[]]> => { const names = Object.keys(programs), found = taken(Object.values(programs)); return names.map((name, at) => [name, found[at]!]); };

test('a name that an object of a class of the script takes, and that neither the script nor any class it is made from has, is told', { skip: python }, () => {
  const found = eachOf({
    'in a method': IN, 'in a function inside one': 'class A(P):\n    def f(self):\n        def g(): return self.core\n        return g\n', 'over two steps': 'class B(P): pass\nclass A(B):\n    def f(self): return self.core\n',
    'under another name than self': 'class A(P):\n    def f(this): return this.core\n', 'of an object that is made here': 'class A(P): pass\nmade = A(None)\nmade.core\n', 'beside a class of Python': 'class A(P, threading.Thread):\n    def f(self):\n        self.start()\n        self.core\n',
    'an attempt whose error is printed': 'class A(P):\n    def f(self):\n        try: Core(self.core)\n        except Exception as error: print(repr(error))\n',
  });
  for (const [name, said] of found) assert.deepEqual([said.length, said[0]?.includes('has no core')], [1, true], name);
  assert.equal(found[0]![1][0], 'x.py, line 5: self is an object of A, which is made from wave.aio.WaveProtocol and has no core (names that begin with _ were not read) in wave 1.0 on host1; it has wave_event_received, transmit');
  // What such a class keeps in itself is an object like any other.
  assert.equal(taken(['class A(P):\n    def __init__(self, *a):\n        super().__init__(*a)\n        self.http = Core()\n    def f(self): self.http.send_header(0, [])\n'])[0]![0], 'x.py, line 8: wave.core.Core has no send_header in wave 1.0 on host1; it has send_headers, flush');
});

test('nothing is said of a name that such an object may have after all, or whose error is of no account', { skip: python }, () => {
  const found = eachOf({
    'set in __init__': 'class A(P):\n    def __init__(self, *a):\n        super().__init__(*a)\n        self.core = self._core\n    def f(self): return self.core\n',
    'set by for, with and in a tuple': 'class A(P):\n    def a(self):\n        for self.i in range(3): pass\n        with open("x") as self.fh: pass\n        self.t, self.u = 1, 2\n    def f(self): return self.i, self.fh, self.t, self.u\n',
    'in the body of the class, as a property too': 'class A(P):\n    limit = 3\n    kind: int = 1\n    @property\n    def core(self): return self._core\n    class Inner: pass\n    def f(self): return self.limit, self.kind, self.core, self.Inner\n',
    'announced without a value': 'class A(P):\n    later: int\n    def f(self): return self.later\n', 'in __slots__': 'class A(P):\n    __slots__ = ("core",)\n    def f(self): return self.core\n', '__getattr__': 'class A(P):\n    def __getattr__(self, name): return name\n    def f(self): return self.core\n',
    'given by an heir': IN + 'class B(A):\n    core = 1\n', 'an heir with another class of the package': 'class A(P):\n    def f(self): return self.flush()\nclass B(A, Core): pass\n', 'an heir with a class of Python': 'class A(P):\n    def f(self): return self.start()\nclass B(A, threading.Thread): pass\n',
    'an heir of an heir with a class that is not known': 'from other import Mix\n' + IN + 'class B(A): pass\nclass C(B, Mix): pass\n', 'a decorated heir': 'def deco(c): return c\n' + IN + '@deco\nclass B(A): pass\n', 'an heir made by type()': 'class A(P):\n    def f(self): return self.start()\nB = type("B", (A, threading.Thread), {})\n',
    'a second class that is not known': 'from other import Mix\nclass A(P, Mix):\n    def f(self): return self.core\n', 'a class of the plan': 'from helper import Base\nclass A(Base):\n    def f(self): return self.core\n', 'all names of a module of the plan': 'from helper import *\n' + IN,
    'given to the class': IN + 'A.core = 1\n', 'given by another function': 'def give(it): it.core = 1\n' + IN, 'setattr with a text': 'class A(P):\n    def f(self):\n        setattr(self, "core", 1)\n        return self.core\n', 'setattr with a name that is made': 'class A(P):\n    def f(self, n):\n        setattr(self, n, 1)\n        return self.core\n',
    '__setattr__ with a text': 'class A(P):\n    def __init__(self, *a): object.__setattr__(self, "core", 1)\n    def f(self): return self.core\n', '__setattr__ with a name that is made': 'class A(P):\n    def put(self, n, v): super().__setattr__(n, v)\n    def f(self): return self.core\n',
    '__dict__': 'class A(P):\n    def __init__(self, **k): self.__dict__.update(k)\n    def f(self): return self.core\n', 'vars()': 'class A(P):\n    def __init__(self, **k): vars(self).update(k)\n    def f(self): return self.core\n',
    'a decorated class': 'def deco(c): return c\n@deco\n' + IN, 'a metaclass': 'class M(type): pass\nclass A(P, metaclass=M):\n    def f(self): return self.core\n', 'static and class methods': 'class A(P):\n    @staticmethod\n    def s(self): return self.core\n    @classmethod\n    def c(cls): return cls.core\n',
    'self bound again': 'class A(P):\n    def f(self):\n        self = open("x")\n        return self.core\n', 'two classes of one name': 'class A(P): pass\nclass A(A):\n    def f(self): return self.core\n', 'made from one of two': 'B = P if len([]) else object\nclass A(B):\n    def f(self): return self.core\n',
    'the error is handled': 'class A(P):\n    def f(self):\n        try: return self.core\n        except AttributeError: return self._core\n', 'asked for before': 'class A(P):\n    def f(self): return self.core if hasattr(self, "core") else self._core\n',
    'any error is dropped': 'class A(P):\n    def f(self):\n        try: self.core.go()\n        except Exception: pass\n    def g(self):\n        for i in range(3):\n            try: self.core.go()\n            except: continue\n',
    'what it is made from has it': 'class A(P):\n    def f(self):\n        self.transmit(); self.connection_lost(None); self.error_received(None); self.pause_writing(); self.datagram_received(b"", None)\n        return self.__class__, self._core, self._nothing\n', 'made from Python alone': 'class A(asyncio.Protocol):\n    def f(self): return self.core\n',
  });
  for (const [name, said] of found) assert.deepEqual(said, [], name);
  for (const other of ['from x import A\nA.core = 1\n', 'import x\nclass B(x.A):\n    def core(self): pass\n', 'import x\nsetattr(x.A, "core", 1)\n']) assert.deepEqual(taken([IN], [other]), [[]], 'another script of the plan gives it: ' + other);
  assert.equal(taken([IN], ['import x\nprint(x.A(None).core)\n'])[0]!.length, 1, 'one that only takes it as well gives nothing');
});
