import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { hostPackage, WIRE } from '../testing/python-package.ts';
import type { HostPackage } from './package-names.ts';
import { missingNames, missingText, PYTHON_TREE, type ReadScript } from './script-names.ts';

const python = spawnSync('python3', ['-c', '']).status === 0 ? false : 'no python3 here';
// Without its private module, which may hold a class made from any other.
const { 'wire/_inner.py': _hidden, ...OPEN } = WIRE, PACKAGES = [hostPackage('wire-4.1.0', OPEN)];
const read = (program: string): ReadScript => { const ran = spawnSync('python3', ['-I', '-c', PYTHON_TREE], { input: program, encoding: 'utf8' }); assert.equal(ran.status, 0, ran.stderr); return JSON.parse(ran.stdout) as ReadScript; };
const missing = (program: string, beside: string[] = [], packages: HostPackage[] = PACKAGES) => missingNames(read(program), { version: [3, 8], packages, all: true }, new Set(beside));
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
