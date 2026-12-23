import { blockPointer } from './blocks.ts';
import { namesIn } from './length-literals.ts';
import type { PlanSlots } from './slots.ts';
import { commandWords } from './sibling-reference.ts';
import { isRecord } from './text.ts';

export interface PlanAdviceInput {
  device: readonly string[];
  /** What the host steps say, each with the addresses the host that runs it has itself: binding one of them reaches nothing of the device. */
  other: ReadonlyArray<string | { text: string; own: readonly string[] }>;
  has: (path: string) => boolean;
  pairs: ReadonlyArray<readonly [string, string]>;
  siblings?: ReadonlyArray<{ path: string; device: readonly string[] }>;
}

const IPV4 = /(?<![0-9A-Za-z.:])(?:25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])(?:\.(?:25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])){3}(?![0-9A-Za-z]|\.[0-9])/g;
const IPV6 = /(?<![0-9A-Za-z.:])(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}(?![0-9A-Za-z:])|(?<![0-9A-Za-z.:])(?:[0-9A-Fa-f]{1,4}(?::[0-9A-Fa-f]{1,4})*)?::(?:[0-9A-Fa-f]{1,4}(?::[0-9A-Fa-f]{1,4})*)?(?![0-9A-Za-z:])/g;
/** What an address and the slice of a script, data[1::2], can both look like: one group at most on each side of the colons. */
const SHORT = /^[0-9A-Fa-f]*::[0-9A-Fa-f]*$/;
/** Whether the text at `at` stands in an index: in a bracket right behind a name, a call, a string or another index, with no quote opened in it. The bracket of an address, "[::2]:80" or http://[::2]/, stands behind something else. */
function inIndex(text: string, at: number): boolean {
  for (let i = at - 1, depth = 0; i >= 0; i--) {
    const ch = text[i]!, before = text[i - 1] ?? '';
    if (ch === ']') depth++;
    else if (ch === '[' && depth > 0) depth--;
    // A quote that closes a string is the second of its kind in the line, or the fourth.
    else if (ch === '[') return /[\w)\]]/.test(before) || /['"]/.test(before) && text.slice(text.lastIndexOf('\n', i) + 1, i).split(before).length % 2 === 1;
    else if (depth === 0 && /['"`\n]/.test(ch)) return false;
  }
  return false;
}
export function addressesOf(text: string): string[] {
  const six = [...text.matchAll(IPV6)].filter(({ 0: value, index }) => value.length > 2 && !(SHORT.test(value) && inIndex(text, index))).map(([value]) => value);
  return [...new Set([...(text.match(IPV4) ?? []), ...six].map((value) => value.toLowerCase()))];
}

/** What a host calls itself: every address it has, and the loopback. */
const OWN_HOST = /^(?:0\.0\.0\.0|127\.\d+\.\d+\.\d+|::1?|(?:0+:){7}0*[01])$/;

const pathOf = (words: readonly string[]): string => '/commands/' + words.map(encodeURIComponent).join('/');

function switchesOf(words: readonly string[], input: PlanAdviceInput): Array<{ prefix: string[]; pair: readonly [string, string] }> {
  const found: Array<{ prefix: string[]; pair: readonly [string, string] }> = [];
  for (let length = 1; length < words.length; length++) {
    const prefix = words.slice(0, length);
    for (const pair of input.pairs) if (input.has(pathOf([...prefix, pair[0]])) && input.has(pathOf([...prefix, pair[1]]))) found.push({ prefix, pair });
  }
  return found;
}

export function planAdvice(input: PlanAdviceInput): string[] {
  const advice: string[] = [], said = new Set<string>();
  const device = input.device.map((line) => ({ line, words: commandWords(line), addresses: new Set(addressesOf(line)) }));
  // The switch of everything of a kind, or the one of this object, which names it behind the member: "slb virtual enable vs1".
  const isSet = (prefix: readonly string[], pair: readonly [string, string], configured: readonly string[]) => device.some((row) => row.words.length > prefix.length && prefix.every((word, index) => row.words[index] === word) && pair.includes(row.words[prefix.length]) && row.words.slice(prefix.length + 1).every((word) => configured.includes(word)));
  const say = (key: string, text: string) => { if (!said.has(key)) { said.add(key); advice.push(text); } };
  for (const entry of input.other) for (const address of addressesOf(typeof entry === 'string' ? entry : entry.text)) {
    if (OWN_HOST.test(address) || typeof entry !== 'string' && entry.own.includes(address)) continue;
    const configured = device.filter((row) => row.addresses.has(address));
    if (configured.length === 0) {
      const elsewhere = (input.siblings ?? []).filter((sibling) => sibling.device.some((line) => addressesOf(line).includes(address))).slice(0, 2);
      say('address ' + address, `Host command accesses ${address}, which does not appear in any device command of this plan; devices are reset before each case${elsewhere.length ? `. Ready plans in this compile containing ${address}: ${elsewhere.map((sibling) => sibling.path).join(', ')}` : ''}.`);
      continue;
    }
    for (const row of configured) for (const { prefix, pair } of switchesOf(row.words, input)) {
      if (isSet(prefix, pair, row.words)) continue;
      const name = prefix.join(' ');
      say('switch ' + name, `Host command accesses ${address} (configured by "${row.words.join(' ')}"); this plan runs neither "${name} ${pair[0]}" nor "${name} ${pair[1]}" (toggle pair for "${name}" in the command tree). Devices are reset before each case.`);
    }
  }
  return advice;
}

export interface PlanString { pointer: string; text: string }

/** Every string a plan sends in a call, the positional and the keyword values of its steps and blocks, with the place it has in the plan file. */
export function callStrings(slots: PlanSlots, record: Record<string, unknown>): PlanString[] {
  const planned = isRecord(record.slots) ? record.slots.plan : undefined, node = Array.isArray(planned) ? planned[0] : planned;
  const base = `/slots/plan${Array.isArray(planned) ? '/0' : ''}${isRecord(node) && isRecord(node.data) ? '/data' : ''}`;
  const found: PlanString[] = [];
  for (const [index, step] of slots.steps.entries()) {
    if (step.block_kind === 'SELECT_CELL') continue;
    for (const [at, value] of step.args.entries()) if (typeof value === 'string') found.push({ pointer: base + blockPointer(slots, `/steps/${index}/args/${at}`), text: value });
    for (const [key, value] of Object.entries(step.keywords)) if (typeof value === 'string') found.push({ pointer: base + blockPointer(slots, `/steps/${index}/keywords/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`), text: value });
  }
  return found;
}

const PLACES_SHOWN = 6;
const placesOf = (places: readonly string[]): string => (places.length > PLACES_SHOWN ? `${places.slice(0, PLACES_SHOWN).join(', ')} (${places.length} total)` : places.join(', '));

/**
 * One line for every group of long names that share their fixed parts and differ in length: two names that were meant to be
 * the same one are told apart only by a length that was typed wrong. Names meant to differ are legitimate, so this is a fact
 * for the writer, not a refusal. The names are found as collapseText finds them in the strings of the whole plan taken
 * together, so a name inside a longer token ("x1." and the name) counts for the fixed parts it shares with a name found elsewhere.
 */
export function lengthAdvice(strings: readonly PlanString[]): string[] {
  const starts: number[] = [];
  let text = '';
  for (const { text: one } of strings) { starts.push(text.length); text += `${one}\n`; }
  const groups = new Map<string, Map<number, { placeholder: string; places: string[] }>>();
  for (const { at, name } of namesIn(text)) {
    let index = starts.length - 1;
    while (starts[index]! > at) index--;
    const key = JSON.stringify([name.kind, name.prefix, name.suffix]), pointer = strings[index]!.pointer;
    const lengths = groups.get(key) ?? new Map<number, { placeholder: string; places: string[] }>();
    groups.set(key, lengths);
    const row = lengths.get(name.length) ?? { placeholder: name.placeholder, places: [] };
    lengths.set(name.length, row);
    if (!row.places.includes(pointer)) row.places.push(pointer);
  }
  return [...groups.values()].filter((lengths) => lengths.size > 1).map((lengths) => {
    const rows = [...lengths.entries()].sort((a, b) => a[0] - b[0]);
    return `Fixed-length names with identical fixed parts appear in ${rows.length} lengths: ${rows.map(([length, row]) => `${length} chars (${row.placeholder}) at ${placesOf(row.places)}`).join('; ')}. Use one placeholder if they name the same object, or keep them distinct if intentional.`;
  });
}
