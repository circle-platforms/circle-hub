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
 * The passages on the commands of these paths, those of one place and on the same commands together, for a row of a table says nothing without its head. A text is told once: manuals of two books, and two chapters of one, can have the same sentence. `told` says of an entry whether the reader has these words of it already, beside its place: then the line gives the commands, the heading and the place alone. What does not fit is named by its commands
 * and places: an analyst has the files of the knowledge and no look-up. Empty where there is none.
 */
export function elsewhereLines(knowledge: BriefKnowledge, paths: readonly string[], told: (reference: string, text: string) => boolean = () => false): string[] {
  type Row = { commands: Set<string>; reference: string; statement: string; text: string; beneath: string | null; path: string; told: boolean };
  const names = new Set(paths.map((path) => decodeURIComponent(path.split('/').slice(2).join(' ')))), found = new Map<string, Row>();
  for (const node of knowledge.nodes.values()) for (const entry of inSourceOrder(node.entries)) for (const { text, commands } of alsoDescribes(entry, node.path)) {
    const asked = commands.filter((one) => names.has(one));
    if (!asked.length) continue;
    const beneath = standsWith(entry, node.path), key = JSON.stringify([entry.statement, text]), row = found.get(key) ?? { commands: new Set(), reference: entry.reference, statement: entry.statement, text, beneath, path: node.path, told: false };
    if (told(entry.reference, text) && !row.told) Object.assign(row, { told: true, reference: entry.reference, beneath, path: node.path });
    for (const one of asked) row.commands.add(one);
    found.set(key, row);
  }
  const groups: Row[][] = [], sameAs = (a: Row, b: Row): boolean => a.told === b.told && a.path === b.path && a.beneath === b.beneath && [...a.commands].join() === [...b.commands].join();
  for (const row of found.values()) { const last = groups.at(-1); if (last && sameAs(last[0]!, row)) last.push(row); else groups.push([row]); }
  const more = groups.slice(PASSAGES), named = ([row, ...others]: Row[]): string => `${[...row!.commands].join(', ')}${row!.beneath === null ? '' : `, beneath ${row!.beneath}`}: ${shortReference(row!.reference)}${others.length ? ` and ${others.length} more entries of this place${row!.told ? '' : ', a line each'}` : ''}`;
  return [...groups.slice(0, PASSAGES).map((group) => `- ${named(group)}${group[0]!.told ? ', given above' : group.map((row) => `\n  ${around(row.statement, row.text).replace(/\n/g, group.length > 1 ? ' ' : '\n  ')}`).join('')}`),
    ...(more.length ? [`- ${more.length} more passages, by their places: ${more.slice(0, PLACES).map(named).join('; ')}${more.length > PLACES ? ` and ${more.length - PLACES} more` : ''}`] : [])];
}
