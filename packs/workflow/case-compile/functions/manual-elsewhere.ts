// What the manual says of a command beneath the heading of another. That an object is off until a second command turns it on can stand with the second alone, and whoever has only the first in hand never meets it. Which passages these are the product
// declares, each by its own words; here they are only shown, word for word, with the command they stand with and their place.
import type { BriefKnowledge } from './authoring-brief.ts';
import { alsoDescribes, inSourceOrder, standsWith } from './generated/skills/command-tools/command-check/knowledge-text.ts';
import { shortReference } from './plan-defaults.ts';

const PASSAGES = 12, PASSAGE_CHARS = 420, PLACES = 20;
/** A statement, or of a longer one the part around the declared words, which are never cut. */
function around(statement: string, text: string): string {
  const said = statement.trim(), at = said.indexOf(text);
  if (said.length <= PASSAGE_CHARS || at < 0) return said.length <= PASSAGE_CHARS ? said : `${said.slice(0, PASSAGE_CHARS)}...`;
  const beside = Math.max(0, Math.floor((PASSAGE_CHARS - text.length) / 2)), from = at <= beside ? 0 : at - beside, to = Math.min(said.length, at + text.length + beside);
  return `${from ? '...' : ''}${said.slice(from, to)}${to < said.length ? '...' : ''}`;
}
/**
 * The passages on the commands of these paths, those of one place together, for a row of a table says nothing without its head: the head can be declared for more commands than a row, and then each line has its own before it. A place is left out where others have all its texts for the same commands, for manuals of two books, and two chapters of one, can
 * have the same sentence; one that has more is told whole, for two tables can have the same head. `told` says of an entry whether the reader has these words of it already, beside its place: then the line gives the commands, the heading and the place alone. What does not fit is named by its commands
 * and places: an analyst has the files of the knowledge and no look-up. Empty where there is none.
 */
export function elsewhereLines(knowledge: BriefKnowledge, paths: readonly string[], told: (reference: string, text: string) => boolean = () => false): string[] {
  type Row = { commands: string[]; reference: string; statement: string; text: string; beneath: string | null; path: string; told: boolean };
  const names = new Set(paths.map((path) => decodeURIComponent(path.split('/').slice(2).join(' ')))), rows: Row[] = [];
  for (const node of knowledge.nodes.values()) for (const entry of inSourceOrder(node.entries)) {
    const asked = Map.groupBy(alsoDescribes(entry, node.path).flatMap(({ text, commands }) => commands.filter((one) => names.has(one)).map((command) => ({ text, command }))), ({ text }) => text);
    for (const [text, found] of asked) rows.push({ commands: [...new Set(found.map(({ command }) => command))], reference: entry.reference, statement: entry.statement, text, beneath: standsWith(entry, node.path), path: node.path, told: told(entry.reference, text) });
  }
  const places = [...Map.groupBy(rows, (row) => JSON.stringify([row.path, row.beneath, row.told])).values()], said = new Set<string>(), kept = new Set<Row[]>();
  // What the reader has already comes first: a second place of it adds nothing.
  for (const place of [...places.filter(([row]) => row!.told), ...places.filter(([row]) => !row!.told)]) {
    const texts = place.flatMap((row) => row.commands.map((command) => JSON.stringify([row.statement, row.text, command])));
    if (texts.some((text) => !said.has(text))) kept.add(place);
    for (const text of texts) said.add(text);
  }
  const groups = places.filter((place) => kept.has(place)), listed = (commands: Iterable<string>): string => [...new Set(commands)].join(', ');
  const more = groups.slice(PASSAGES), named = (group: Row[]): string => { const [row, ...others] = group; return `${listed(group.flatMap(({ commands }) => commands))}${row!.beneath === null ? '' : `, beneath ${row!.beneath}`}: ${shortReference(row!.reference)}${others.length ? ` and ${others.length} more entries of this place${row!.told ? '' : ', a line each'}` : ''}`; };
  const lineOf = (row: Row, group: Row[]): string => `\n  ${group.some((one) => listed(one.commands) !== listed(row.commands)) ? `${listed(row.commands)}: ` : ''}${around(row.statement, row.text).replace(/\n/g, group.length > 1 ? ' ' : '\n  ')}`;
  return [...groups.slice(0, PASSAGES).map((group) => `- ${named(group)}${group[0]!.told ? ', given above' : group.map((row) => lineOf(row, group)).join('')}`),
    ...(more.length ? [`- ${more.length} more passages, by their places: ${more.slice(0, PLACES).map(named).join('; ')}${more.length > PLACES ? ` and ${more.length - PLACES} more` : ''}`] : [])];
}
