import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entryLines, placeUnderCommands, type EntryText } from './knowledge-text.ts';

const SOURCE = 'b'.repeat(64), SECTION = ['Pools', 'Basics'];
type Entry = EntryText & { data: Record<string, unknown>; commands?: string[] };
/** The commands of a small tree, each with the number of arguments it takes. */
const TREE: Record<string, number> = {
  'pool mode on': 0, 'pool mode off': 0, 'pool real': 2, 'no pool real': 1, 'pool method': 3, 'pool host virtual': 2, 'pool host real': 2, 'pool host list': 0, 'show pool': 0, 'clear pool': 0,
  'pool compat rollback': 1, 'pool member': 2, 'pool cache on': 0, 'pool cache off': 0, 'show pool cache': 1,
};
const commands = Object.entries(TREE).map(([line, count]) => ({
  path: `/commands/${line.replaceAll(' ', '/')}`, entries: [{ kind: 'definition', reference: `tree:r/c@${line}`, statement: line, data: { words: line.split(' '), signatures: [{ params: Array.from({ length: count }, (_, i) => ({ name: `arg${i + 1}`, type: 'string' })) }] } }] as unknown[],
}));
const text = (at: number | number[], statement: string, data: Record<string, unknown> = {}): Entry => ({ reference: `tree:r/m@${at}`, statement, fragments: [at].flat().map((line) => `src:${SOURCE}/text@1/l/${line}`), data: { form: 'text', section_path: SECTION, ...data } });
const row = (at: number, cell: string, linked: string[] = []): Entry => text(at, `| ${cell} | what it is |`, { form: 'table_row', ...(linked.length ? { parameter: { commands: linked, name: cell } } : {}) });
/** A heading that the import took for a signature: it stands with each command that it names, and not among the texts. */
const signature = (at: number | number[], name: string, of: string[], section = SECTION) => of.map((line) => ({ path: `/commands/${line.replaceAll(' ', '/')}`, entries: [{ ...text(at, name), data: { form: 'signature', signature: name, words: line.split(' '), section_path: section } }] as unknown[] }));
/** What each text says it is about: the name, or null and why. */
function placed(texts: Entry[], signatures: ReturnType<typeof signature> = []): Array<string | null> {
  placeUnderCommands([...commands, ...signatures, { path: '/manual/pools/basics', entries: texts }]);
  return texts.map((entry) => (entry.under as string | undefined) ?? null);
}
const NOT_IN_TREE = (name: string) => `the heading "${name}" is no command of the tree`;

test('a line that writes out a command of the tree is the heading of what follows it, in whatever way the manual marks its words and places', () => {
  const mode = signature(1, 'pool mode {on|off}', ['pool mode on', 'pool mode off']);
  const cases: Array<[string, string, string[]]> = [
    ['**pool real** *<name>* **off**', 'pool real <name> off', ['pool real']],
    ['**no pool real** <*name>*', 'no pool real', ['no pool real']],
    ['**pool cache** **{on|** **off}** *[pool]*', 'pool cache {on|off}', ['pool cache on', 'pool cache off']],
    ['**pool host** *{virtual|real} <name> [service]*', 'pool host {virtual|real}', ['pool host virtual', 'pool host real']],
    ['**[show|clear] pool**', '[show|clear] pool', ['show pool', 'clear pool']],
    ['**pool cache on/off**', 'pool cache on/off', ['pool cache on', 'pool cache off']],
    ['**show pool cache *[pattern]***', 'show pool cache', ['show pool cache']],
    ['**pool member** _<name> <weight>\nThis command adds a member.', 'pool member', ['pool member']],
    ['**pool method** *<name>* **{rr|lc}**\n*[weight]*', 'pool method <name> {rr|lc}', ['pool method']],
  ];
  for (const [line, name, named] of cases) {
    // The import found the parameter of the row under the last heading it had taken for one.
    const texts = [text(3, 'This command turns the pool on.'), text(5, line), text(8, 'This command is another one.'), row(11, 'name', ['pool mode on'])];
    assert.deepEqual(placed(texts, mode), ['pool mode {on|off}', name, name, name], line);
    assert.deepEqual(texts.map((entry) => entry.commands), [['pool mode on', 'pool mode off'], named, named, named], line);
  }
});

test('below a heading that the command tree does not have the entry says so and names no command, not even the one before', () => {
  const texts = [text(3, 'This command goes back.'), text(5, '**pool compat upgrade** *<url>*', { form: 'signature_drift' }), text(7, 'This command installs a pack.'), row(9, 'url', ['pool compat upgrade']), text(12, '**pool member** *<name>*'), text(14, 'This command adds a member.')];
  assert.deepEqual(placed(texts, signature(1, 'pool compat rollback', ['pool compat rollback'])), ['pool compat rollback', null, null, null, 'pool member', 'pool member']);
  assert.deepEqual(texts.map((entry) => entry.unsettled), [undefined, ...Array(3).fill(NOT_IN_TREE('pool compat upgrade')), undefined, undefined]);
  assert.equal(entryLines(texts[2]!)[0], `· Ref tree:r/m@7  src ${SOURCE.slice(0, 12)} line 7  command not certain: the heading "pool compat upgrade" is no command of the tree`);
  // The words may begin longer commands of the tree and be none themselves.
  const branch = [text(5, '**pool host** *<name>*'), text(7, 'Shows one host.')];
  assert.deepEqual([placed(branch), branch[1]!.unsettled], [[null, null], NOT_IN_TREE('pool host')]);
  // A word behind the command is an argument only where the command takes as many.
  assert.deepEqual(placed([text(5, '**show pool cache all**'), text(7, 'Shows all of it.')]), ['show pool cache all', 'show pool cache all']);
  assert.deepEqual(placed([text(5, '**show pool cache host** *[name]*'), text(7, 'Shows one host.')]), [null, null]);
});

test('a line that only gives a command its values is an example, where the text above leads on to it or it is the command above', () => {
  const list = [text(3, 'This command sets the usual methods:'), text(5, '**pool method p1 rr**'), text(6, '**pool method p2 lc**'), text(8, 'With them the pool is ready.')];
  assert.deepEqual(placed(list, signature(1, 'pool mode on', ['pool mode on'])), Array(4).fill('pool mode on'));
  assert.deepEqual(placed([text(3, 'The default is this.'), text(5, '**pool method p1 rr**'), text(7, 'It can be changed.')], signature(1, 'pool method', ['pool method'])), Array(3).fill('pool method'));
  assert.deepEqual(placed([text(3, 'This command turns it on.'), text(5, '**show pool cache all**'), text(7, 'This command shows it.')], signature(1, 'pool mode on', ['pool mode on'])), ['pool mode on', 'show pool cache all', 'show pool cache all']);
});

test('a bold title leaves the command as it is only where the text above leads on to it or a table stands under it; a label always does', () => {
  const head = signature(1, 'show pool', ['show pool']), after = (...texts: Entry[]) => placed(texts, head);
  assert.deepEqual(after(text(3, '**Note:**'), text(5, 'It takes a while.'), text(7, '**Caution**: only for one pool.')), Array(3).fill('show pool'));
  assert.deepEqual(after(text(3, 'It prints two tables:'), text(5, '**Counters**'), text(7, 'The counters.')), Array(3).fill('show pool'));
  assert.deepEqual(after(text(3, '**Members**'), row(8, 'Total'), row(9, 'Active')), Array(3).fill('show pool'));
  const group = [text(3, 'It prints the pools.'), text(5, '**Working with members**'), text(7, 'The commands of this part change members.')];
  assert.deepEqual([after(...group), group[2]!.unsettled], [['show pool', null, null], NOT_IN_TREE('Working with members')]);
  // Where no command stands above it, a title is only a title.
  const overview = [text(3, '**Working with members**'), text(5, 'A pool has members.')];
  assert.deepEqual([placed(overview), overview[1]!.unsettled, overview[1]!.commands], [[null, null], undefined, undefined]);
});

test('a command that running text leads on to is a step of that text and names nothing after it, but the row that describes its parameter', () => {
  const guide = [text(3, 'Add a member with this command:'), text(5, '**pool member** *<name>*'), text(7, 'Then look at the pool in the browser.'), row(9, 'name', ['pool member'])];
  assert.deepEqual(placed(guide), [null, null, null, 'pool member']);
  assert.equal(guide[2]!.unsettled, '"pool member" stands in running text, not as a heading');
  const steps = [text(1, 'These commands make a pool:'), text(9, 'For example, the last one.')];
  assert.deepEqual(placed(steps, [...signature(3, 'pool real', ['pool real']), ...signature(5, 'pool member', ['pool member'])]), [null, null], 'one step after the other');
  // The picture that the text led on to is not in the import, and the output of a device is no sentence.
  for (const above of [text(3, 'For example:'), text(18, 'pool a up\n\nIPV6:')]) assert.deepEqual(placed([above, text(22, 'This command adds a member.')], signature(20, 'pool member', ['pool member'])), [null, 'pool member']);
});

test('a text that a section repeats is one entry, and is about the command of each of its places', () => {
  const both = text([5, 25], 'It does not work in a partition.'), once = text(27, 'It clears the pools.');
  assert.deepEqual(placed([both, once], [...signature(1, 'show pool', ['show pool']), ...signature(21, 'clear pool', ['clear pool'])]), ['show pool, clear pool', 'clear pool']);
  assert.deepEqual(both.commands, ['show pool', 'clear pool']);
  // One of its places may stand below a heading that the tree does not have.
  const half = text([3, 13], 'It does not work in a partition.');
  assert.deepEqual([placed([half, text(11, '**pool compat upgrade** *<url>*')], signature(1, 'show pool', ['show pool'])), half.unsettled], [['show pool', null], undefined]);
  // A signature that the manual writes at two places heads what follows at each.
  assert.deepEqual(placed([text(3, 'Shows them.'), text(13, 'Clears them.'), text(23, 'Shows them again.')], [...signature([1, 21], 'show pool', ['show pool']), ...signature(11, 'clear pool', ['clear pool'])]), ['show pool', 'clear pool', 'show pool']);
  const lines = Object.keys(TREE).slice(0, 7), many = text(lines.map((_, i) => i * 10 + 3), 'For example:');
  assert.deepEqual(placed([many], lines.flatMap((line, i) => signature(i * 10 + 1, line, [line]))), [`${lines.slice(0, 4).join(', ')} and 3 more`]);
  // The lines of one paragraph are one place.
  const paragraph = { ...text(5, 'One\ntwo'), fragments: [`src:${SOURCE}/text@1/l/5-6`, `src:${SOURCE}/text@1/l/5`, `src:${SOURCE}/text@1/l/6`] };
  assert.deepEqual(placed([paragraph], [...signature(1, 'show pool', ['show pool']), ...signature(6, 'clear pool', ['clear pool'])]), ['show pool']);
});

test('a heading reaches to the end of its section, and entries without line numbers name what they say themselves', () => {
  const other = text(5, 'Another part.', { section_path: ['Pools', 'Other'] }), again = text(9, 'The first part goes on.');
  assert.deepEqual(placed([text(3, 'Shows them.'), other, again], signature(1, 'show pool', ['show pool'])), ['show pool', null, null]);
  const loose = [text(1, '**pool host** *{virtual|real} <name>*'), text(2, 'This command makes a host.'), row(3, 'name', ['pool host virtual', 'pool host real'])].map((entry) => ({ ...entry, fragments: undefined }));
  assert.deepEqual(placed(loose), ['pool host {virtual|real}', null, 'pool host virtual, pool host real']);
});
