// A synthetic Python package on a synthetic host, and what the two reads of it answer: the lines run on its files here, with the folder of the host in their place.
import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { packageLine, readPackage, type HostPackage } from '../functions/package-names.ts';

export const HOST_FOLDER = '/usr/local/lib/python3.8/dist-packages';
/** `files`: the text of each file by its path in the folder. A package is as its RECORD lists it. `after`: the read goes on behind so many files. */
export function packageAnswers(name: string, files: Readonly<Record<string, string>>, after = 0): { structure: string; values: string } {
  const root = mkdtempSync(join(tmpdir(), 'cc-python-package-')), record = `${name}.dist-info/RECORD`, lines = { structure: packageLine('structure', HOST_FOLDER, name, after)!, values: packageLine('values', HOST_FOLDER, name, after)! };
  const all = { ...files, [record]: [`${name}.dist-info/METADATA,sha256=x,1`, `${record},,`, ...Object.keys(files).sort().flatMap((path) => [`${path},sha256=x,1`, ...(path.endsWith('.py') ? [`${dirname(path)}/__pycache__/${path.split('/').at(-1)!.replace(/\.py$/, '.cpython-38.pyc')},,`] : [])]), ''].join('\n') };
  for (const [path, text] of Object.entries(all)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
  const answer = (line: string): string => {
    const ran = spawnSync('sh', ['-c', line.replaceAll(HOST_FOLDER, root).replace(`,1,${HOST_FOLDER.length + 1})`, `,1,${root.length + 1})`)], { encoding: 'utf8' });
    assert.equal(ran.stderr, '');
    return ran.stdout.replaceAll(root, HOST_FOLDER);
  };
  return { structure: answer(lines.structure), values: answer(lines.values) };
}
export function hostPackage(name: string, files: Readonly<Record<string, string>>): HostPackage {
  const { structure, values } = packageAnswers(name, files), [, title, version] = /^(.*)-([^-]*)$/.exec(name)!;
  return { name: title!, version: version!, names: readPackage(structure, values)! };
}

/** A small package of a protocol, in the ways real ones are written. */
export const WIRE: Readonly<Record<string, string>> = {
  'wire/__init__.py': '"""A synthetic protocol."""\n__version__ = \'4.1.0\'\n\nfrom .link import Link, open_link  # noqa\nfrom .codes import *\n',
  'wire/_inner.py': 'class Hidden:\n    def inner(self): pass\n',
  'wire/fast.cpython-38-x86_64-linux-gnu.so': '\u007fELF def nothing(a):\n',
  'wire/tools/__init__.py': '',
  'wire/codes.py': 'import enum\n\n@enum.unique\nclass Code(enum.IntEnum):\n    #: All is well\n    FINE = 0\n    REFUSED = 7\n\nDEFAULT_CODE = LAST_CODE = Code.FINE\nLOW, HIGH = 1, 9\nCODES: "list" = [\n    1,\n]\n',
  'wire/events.py': `"""
wire/events
~~~~~~~~~~~

class of things that happen, one import a time, for example:
"""
from .codes import (
    Code,
    DEFAULT_CODE as _DEFAULT,
    LOW
)


class Event:
    """
    Base class for all events: stream = the stream.
    """


class DataSeen(Event):
    """Data came."""
    def __init__(self):
        #: The stream
        self.stream = None
        self.length, self.body = 0, b''

    def __repr__(self):
        return "<DataSeen stream:%s>" % (self.stream,)


class WindowGrown(Event):
    def __init__(self):
        self.stream = None
        self.delta = None


class Closed(Event):
    def __init__(self, code=_DEFAULT):
        self.code: "Code" = code


class ClosedByPeer(Closed):
    @property
    def reason(self): return self.code
`,
  'wire/errors.py': 'class WireError(Exception):\n    """Any error."""\n\nclass Busy(WireError): pass\n',
  'wire/link.py': `import collections.abc
from wire import events
from wire.errors import WireError


class Link:
    LIMIT = 1024

    def __init__(self, role, *, window=65535, on_close=None):
        self.role = role
        self._window = window
        self.on_close = on_close
        self.buffer = b''

    def send(self, stream, data, end=False,
             padding=None):
        def later(part): return part
        frame = events.DataSeen()
        frame.end_marker = end
        return later(data)

    def receive(self, data):
        """Gives the events of the data, for example: with received = 1"""
        return []

    @staticmethod
    def parse(text): return text


class Table(collections.abc.MutableMapping):
    def lookup(self, key): return key


class Loose:
    def __getattr__(self, name): return name


class Filled:
    def fill(self, **given):
        for name, value in given.items(): setattr(self, name, value)


class Branched:
    if LIMITED:
        def one(self): pass
        two = 2


def open_link(
    address,
    role="client", timeout=None
):
    link = Link(role)
    return link


def tune(link, **options):
    return link


async def watch(link, seconds): pass


def decorated(function): return function


@decorated
def wrapped(a): pass
`,
};
