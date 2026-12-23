// Which command a text of the manual is about. A manual writes "this command" and leaves the name to the heading above the text. The command tree of the run
// decides whether a line is the heading of a command, and of which one; where it does not settle that, the text is given to no command.

export interface EntryText { reference: string; statement: string; applicability?: unknown; fragments?: unknown; under?: unknown; unsettled?: unknown }
/** `commands`: the commands of the tree the entry is about. Empty where that is not settled, absent where nothing above the entry writes out a command. */
export type ManualEntry = EntryText & { kind?: unknown; data?: unknown; commands?: string[] };
export interface ManualHeading {
  /** The heading up to its last fixed word, as the manual writes it: `pool method <name> rr`. */
  name: string;
  commands: string[];
  /** The arguments it writes behind the command: the words a place is fixed to, null where it is open. */
  values: Array<string[] | null>;
  /** The line stands in running text, which leads on to it with a colon, and is no heading. */
  inText: boolean;
  source: string; line: number; section: string[]; manual: string;
  /** What stands beneath it up to the next heading, itself included, through the sub-sections of its own section. */
  entries: ManualEntry[];
}

type Row = { [key: string]: unknown };
const isRecord = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((one): one is string => typeof one === 'string' && one !== '') : []);
const oneLine = (text: string): string => text.trim().replaceAll(/\s+/g, ' ');

export interface SourcePlace { source: string; from: number; to: number }
/** Every place of an entry, the one it is shown at first. A text that a section repeats is one entry with a fragment for each place; a paragraph may cite its lines one by one. */
function placesOf(entry: EntryText): SourcePlace[] {
  const places: SourcePlace[] = [];
  for (const fragment of Array.isArray(entry.fragments) ? entry.fragments : []) {
    const found = typeof fragment === 'string' ? /^src:([0-9a-f]{64})\/text@1\/l\/([1-9][0-9]*)(?:-([1-9][0-9]*))?(?::[0-9]+-[0-9]+)?$/.exec(fragment) : null;
    if (found === null) { if (places.length) continue; return []; }
    const from = Number(found[2]), to = Number(found[3] ?? found[2]);
    if (!places.some((place) => place.source === found[1] && from <= place.to + 1 && to >= place.from - 1)) places.push({ source: found[1]!, from, to });
  }
  return places;
}
export const sourceLines = (entry: EntryText): SourcePlace | null => placesOf(entry)[0] ?? null;

/** A part of a written command. `open`: it stands in brackets or in italics and waits for a value; `choices`: the words it offers. */
interface Part { text: string; bold: boolean; open: boolean; choices: string[] }
const CLOSING: { [opening: string]: string } = { '<': '>', '[': ']', '{': '}' };

/**
 * The parts of a line that is nothing but a command written out: words in bold, then parameters in italics or in brackets. The paragraph may go on beneath
 * it. Null for running text, also for one that begins with bold words.
 */
export function headingParts(statement: string): Part[] | null {
  if (!statement.startsWith('**')) return null;
  const parts: Part[] = [];
  let bold = false, italic = false, begun = false;
  for (let at = 0; at < statement.length;) {
    const c = statement[at]!;
    // "***" ends the italics inside the bold words first.
    if (c === '*') { if (statement[at + 1] === '*' && !(italic && statement[at + 2] === '*')) { bold = !bold; at += 2; } else { italic = !italic; at++; } continue; }
    if (c === '\n') { begun = false; at++; continue; }
    if (c === '\\' || /\s/.test(c) || (c === '_' && statement[at + 1]! in CLOSING)) { at++; continue; }
    let end = at + 1;
    if (c in CLOSING) {
      for (let depth = 1; end < statement.length && depth > 0; end++) depth += statement[end] === c ? 1 : statement[end] === CLOSING[c] ? -1 : 0;
      const written = statement.slice(at + 1, end - 1), offered = written.replaceAll(/[*\\]/g, '').split('|').map(oneLine);
      parts.push({ text: `${c}${offered.join('|')}${CLOSING[c]}`, bold: bold && !italic, open: true, choices: c === '<' ? [] : offered });
      if ((written.match(/\*/g)?.length ?? 0) % 2) italic = !italic;
    } else {
      const word = /^(?:"[^"\n]*"|[^\s*\\<[{]+)/.exec(statement.slice(at))?.[0] ?? c;
      // Marks alone, as between two commands or behind a label, are no running text.
      if (!bold && !italic && /[\p{L}\p{N}]/u.test(word)) return begun ? null : parts;
      parts.push({ text: word, bold, open: italic, choices: [] });
      end = at + word.length;
    }
    begun = true;
    at = end;
  }
  return parts;
}

/** The command tree by its lines: every command with the number of arguments it takes at most, and every line a command begins with. */
interface TreeLines { takes: Map<string, number>; begun: Set<string> }
function addCommand(tree: TreeLines, words: readonly string[], signatures: readonly unknown[]): void {
  const line = words.join(' ');
  tree.takes.set(line, Math.max(tree.takes.get(line) ?? 0, ...signatures.map((one) => (isRecord(one) && Array.isArray(one.params) ? one.params.length : 0))));
  for (let to = 1; to <= words.length; to++) tree.begun.add(words.slice(0, to).join(' '));
}

/**
 * The commands of the tree that a written command names, and how many of its parts are their words. A part that offers words of the tree ("{on|off}", also
 * "on/off") names a command for each. A further word that is none of the tree is an argument, where the command takes as many.
 */
function commandsOf(parts: readonly Part[], tree: TreeLines): { commands: string[]; words: number } {
  let reached = [''], words = 0;
  for (const part of parts) {
    const read = (choices: readonly string[]): string[] => reached.flatMap((line) => choices.map((word) => `${line} ${word}`.trim())).filter((line) => tree.begun.has(line));
    // One word in brackets is the name of a parameter, but in bold ("[no]") it is a word that may be left out.
    let next = read(!part.open ? [part.text] : part.bold || part.choices.length > 1 ? part.choices : []);
    if (!next.length && !part.open && part.text.includes('/')) next = read(part.text.split('/'));
    if (!next.length) break;
    reached = part.text.startsWith('[') && part.choices.length === 1 ? [...next, ...reached.filter(Boolean)] : next;
    words++;
  }
  const rest = parts.length - words, argument = rest > 0 && !parts[words]!.open;
  return { commands: [...new Set(reached)].filter((line) => tree.takes.has(line) && (!argument || rest <= tree.takes.get(line)!)), words };
}

/** Ends in a colon, so it leads on to what follows. A listing is no sentence: the output of a device may end in one too. */
const leadsOn = (statement: string): boolean => /[:：]\**\s*$/.test(statement) && !/\n\s*\n/.test(statement);
/** One line that begins in bold and does not end as a sentence: an item of a list. */
const isListItem = (statement: string): boolean => /^\*\*[^\n]*[^\s.。!！?？;；]$/.test(statement.trimEnd());
const isTableRow = (entry: ManualEntry | undefined): boolean => isRecord(entry?.data) && entry.data.form === 'table_row';
/** The commands of the heading under which the import found the parameter that a table row describes. */
const commandsOfRow = (entry: ManualEntry): string[] => (isRecord(entry.data) && isRecord(entry.data.parameter) ? strings(entry.data.parameter.commands) : []);

type Written = Pick<ManualHeading, 'name' | 'commands' | 'values'>;
/**
 * What a line of the manual is the heading of: commands of the tree, or none where the tree does not have what it names. Null where the line leaves the
 * command above it as it is.
 */
function headingOf(entry: ManualEntry, tree: TreeLines, above: ManualHeading | null, leads: boolean, tableUnder: boolean): Written | null {
  const parts = isTableRow(entry) ? null : headingParts(entry.statement);
  if (!parts?.length) return null;
  const { commands, words } = commandsOf(parts, tree), rest = parts.slice(words);
  const name = parts.slice(0, Math.max(words, parts.findLastIndex((part) => part.bold) + 1)).map((part) => part.text).join(' ');
  const values = rest.slice(0, rest.findLastIndex((part) => part.bold) + 1).map((part) => (!part.bold || (part.open && !part.choices.length) ? null : part.open ? part.choices : [part.text]));
  // A line that only gives a command its values is an example, where it is the command above it or the text above leads on to it.
  if (commands.length) return rest.length > 0 && rest.every((part) => !part.open) && (leads || above?.commands.join() === commands.join()) ? null : { name, commands, values };
  // A label or a sentence in bold. A title of no command, where there is no command above it, the text above leads on to it, or it is the caption of a table.
  if (/\p{L} ?[:：.。!！?？;；]$/u.test(parts.map((part) => part.text).join(' ')) || (words === 0 && parts.every((part) => !part.open) && (above === null || leads || tableUnder))) return null;
  return { name, commands, values };
}

/** A line of a source: an entry of the manual at one of its places, or a signature, which the import keeps with the command it names. */
interface Line { from: number; to: number; order: number; section: string; path: string[]; entry: ManualEntry; signature: Written | null }

/**
 * Writes on every entry of a manual the command it is about (`under`, `commands`) or why that is not certain (`unsettled`), and returns the headings.
 *
 * The lines of a section are read in the order of their source. A line that writes out a command of the tree is a heading, and what follows is about that
 * command. Nothing is settled below a heading the tree does not have, nor below a command that running text leads on to.
 */
export function placeUnderCommands(nodes: ReadonlyArray<{ path?: unknown; entries?: unknown }>): ManualHeading[] {
  const tree: TreeLines = { takes: new Map(), begun: new Set() }, sources = new Map<string, Line[]>(), loose: ManualEntry[] = [];
  let order = 0;
  for (const node of nodes) {
    const path = typeof node.path === 'string' ? node.path : '', ofTree = path.startsWith('/commands/');
    if (!ofTree && !path.startsWith('/manual/')) continue;
    for (const entry of (Array.isArray(node.entries) ? node.entries.filter(isRecord) : []) as unknown as ManualEntry[]) {
      const data = isRecord(entry.data) ? entry.data : {}, words = ofTree ? strings(data.words) : [];
      if (words.length && Array.isArray(data.signatures)) addCommand(tree, words, data.signatures);
      const signature = ofTree && data.form === 'signature' && typeof data.signature === 'string' ? { name: oneLine(data.signature), commands: [words.join(' ')], values: [] } : null;
      if (ofTree && signature === null) continue;
      const section = strings(data.section_path), key = section.join('\n'), places = placesOf(entry);
      if (!places.length && !ofTree) loose.push(entry);
      for (const { source, from, to } of places) (sources.get(source) ?? sources.set(source, []).get(source)!).push({ from, to, order: order++, section: key, path: section, entry, signature });
    }
  }
  const absent = (name: string): string => `the heading "${name}" is not in the command tree`;
  const headings: ManualHeading[] = [], names = new Map<ManualEntry, string[]>();
  // An entry with several places is about the command of each.
  const settle = (entry: ManualEntry, { name, commands }: Pick<Written, 'name' | 'commands'>): void => {
    const said = names.get(entry);
    if (said === undefined) { names.set(entry, [name]); entry.commands = [...commands]; }
    else if (!said.includes(name)) { said.push(name); entry.commands = [...new Set([...entry.commands!, ...commands])]; }
  };
  const doubt = (entry: ManualEntry, why: string): void => { entry.unsettled = why; entry.commands ??= []; };
  /** Where no line above it writes out a command, a row is about the commands the import found its parameter under. */
  const settleByRow = (entry: ManualEntry): void => {
    const said = commandsOfRow(entry), commands = said.filter((command) => tree.takes.has(command));
    if (commands.length) settle(entry, { name: commands.join(', '), commands }); else if (said.length) doubt(entry, absent(said.join(', ')));
  };
  // Without line numbers the order is not known: a heading speaks of its command, and what stands beneath it cannot be told.
  for (const entry of loose) {
    const heading = headingOf(entry, tree, null, false, false);
    if (heading?.commands.length) settle(entry, heading); else if (heading) doubt(entry, absent(heading.name)); else settleByRow(entry);
  }
  for (const [source, lines] of sources) {
    lines.sort((a, b) => a.from - b.from || Number(b.signature !== null) - Number(a.signature !== null) || a.to - b.to || a.order - b.order);
    let above = null as ManualHeading | null, reach = null as ManualHeading | null, unsettled = '', leads = false, end = 0, section = '';
    for (const [index, { from, to, entry, signature, ...line }] of lines.entries()) {
      if (line.section !== section) {
        if (reach?.section.some((name, depth) => line.path[depth] !== name)) reach = null;
        above = null; unsettled = ''; leads = false; section = line.section;
      }
      // Where the source has more between the two than blank lines, the text led on to that: a picture, which the import leaves out.
      if (from > end + 3) leads = false;
      end = to;
      const next = lines[index + 1], heading: Written | null = signature ?? headingOf(entry, tree, above, leads, next?.section === section && isTableRow(next.entry));
      if (heading !== null) {
        // The import keeps one signature for each command that a line names.
        if (above?.line === from && above.name === heading.name) above.commands = [...new Set([...above.commands, ...heading.commands])];
        else {
          above = reach = { ...heading, commands: [...heading.commands], inText: leads, source, line: from, section: line.path, manual: isRecord(entry.data) ? String(entry.data.manual_name ?? '') : '', entries: [] };
          headings.push(above);
        }
        unsettled = !above.commands.length ? absent(above.name) : above.inText ? `"${above.name}" stands in running text, not as a heading` : '';
      }
      if (signature !== null) continue;
      reach?.entries.push(entry);
      const here = above;
      if (here === null) settleByRow(entry);
      else if (!unsettled || (here.inText && commandsOfRow(entry).some((command) => here.commands.includes(command)))) settle(entry, here);
      else doubt(entry, unsettled);
      leads = leadsOn(entry.statement) || (leads && (heading !== null || isListItem(entry.statement)));
    }
  }
  // A command that is settled at one place of an entry stands, also where another of its places settles none.
  for (const [entry, said] of names) { entry.under = said.length > 5 ? `${said.slice(0, 4).join(', ')} and ${said.length - 4} more` : said.join(', '); delete entry.unsettled; }
  return headings;
}
