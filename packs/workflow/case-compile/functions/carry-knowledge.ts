// What a compile keeps of its recomposed cases and its plans when the manuals or the recomposition pack are published again under it: a reference to a text that
// still stands at its place, word for word, is written under the tree the compile reads now.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalJson } from './canonical-json.ts';
import { isRecord } from './text.ts';

/** The texts of one knowledge tree. A key is a reference without its root: the path of the node, @, and the digest of the entry. */
export interface TreeTexts { root: string; texts: ReadonlyMap<string, string>; places: ReadonlyMap<string, string> }

/** A draft may cite a reference with its hashes cut to their beginning. */
const REFERENCE = /tree:([0-9a-f]{8,64})\/([^\s"\\]+?@[0-9a-f]{8,64})(?![0-9a-f])/g;
/** A reference to a whole node: the field holds nothing else, as such a reference has no end of its own in a text. */
const NODE = /^tree:([0-9a-f]{8,64})\/([^\s"\\@]+)$/;
const placeOf = (key: string): string => key.slice(0, key.lastIndexOf('@'));
/** All that a tree says at one node, or null where it has no such node. */
const nodeText = (tree: TreeTexts, path: string): string | null => { const found = [...tree.texts].filter(([key]) => placeOf(key) === path).map(([, text]) => text).sort(); return found.length ? found.join('\n') : null; };
/** The path of a node as a person reads it; a reference a model wrote wrong may hold a sign that is no part of an encoded path. */
const readable = (path: string): string => { try { return decodeURI(path); } catch { return path; } };

/**
 * What an entry says without the places it was read at. A command names the file of the command tree, by its digest, and the number of its item there: both
 * change with any other command of that file. On 2026-12-23 that alone made 75 of 75 records and 50 of 75 plans of a compile look changed.
 * `next_action` is a note of the Hub to whoever maintains the manuals, also inside the data of an entry: one word of it, put another way, was all that differed in 60 of the 62 entries
 * that two trees did not share.
 */
const PLACE = /^src:[0-9a-f]{64}(?:\/|$)/;
const withoutPlaces = (value: unknown): unknown =>
  typeof value === 'string' ? (PLACE.test(value) ? 'src:' : value)
  : Array.isArray(value) ? value.map(withoutPlaces)
  : isRecord(value) ? Object.fromEntries(Object.entries(value).filter(([name]) => name !== 'next_action').map(([name, one]) => [name, withoutPlaces(one)]))
  : value;

/**
 * The entries of `knowledge/nodes.jsonl` of a downloaded run. What an entry is missing, beside its text, is a note to whoever maintains the manuals too. `also_describes` names the commands that a passage is shown for, of which the manual says nothing: declared
 * in a new product pack, it would send back every case that cites the passage.
 */
export function treeTexts(nodes: string): TreeTexts | null {
  let root = '';
  const texts = new Map<string, string>(), places = new Map<string, string>();
  for (const line of nodes.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!line) continue;
    const node: unknown = JSON.parse(line);
    if (!isRecord(node)) continue;
    if (typeof node.root === 'string') root = node.root;
    for (const entry of Array.isArray(node.entries) ? node.entries : []) {
      if (!isRecord(entry) || typeof entry.reference !== 'string') continue;
      const key = entry.reference.replace(/^tree:[0-9a-f]{64}\//, ''), { missing: _missing, also_describes: _shown, ...data } = isRecord(entry.data) ? entry.data : {};
      const text = canonicalJson({ kind: entry.kind ?? null, statement: entry.statement ?? null, data: withoutPlaces(data) });
      texts.set(key, text);
      const place = `${placeOf(key)}\n${text}`;
      if (!places.has(place)) places.set(place, key);
    }
  }
  return root ? { root, texts, places } : null;
}
export const readTreeTexts = async (runDirectory: string): Promise<TreeTexts | null> => {
  try { return treeTexts(await readFile(join(runDirectory, 'knowledge', 'nodes.jsonl'), 'utf8')); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
};

const KEYS_AT = new WeakMap<TreeTexts, Map<string, string[]>>();
function keysAt(tree: TreeTexts, place: string): readonly string[] {
  let index = KEYS_AT.get(tree);
  if (!index) { index = new Map(); for (const key of tree.texts.keys()) { const at = placeOf(key), keys = index.get(at); if (keys) keys.push(key); else index.set(at, [key]); } KEYS_AT.set(tree, index); }
  return index.get(place) ?? [];
}
/** The key a cut one is the beginning of, where it is that of one entry alone. */
function wholeKey(key: string, trees: readonly TreeTexts[]): string {
  if (/@[0-9a-f]{64}$/.test(key)) return key;
  const alike = new Set(trees.flatMap((tree) => keysAt(tree, placeOf(key)).filter((one) => one.startsWith(key))));
  return alike.size === 1 ? [...alike][0]! : key;
}

/**
 * A record or a plan with its references written under the tree `now`. `changed` names the references whose text is no longer there as it was, by the path of
 * their node: they stay as they are, and what rests on them has to be looked at again. A reference to nothing in a tree that was read is one a model copied wrong, which no check of a
 * record looks for. It quotes no text, so none changed: it goes along, by the name the entry has where its digest is that of one.
 */
export function underTree(value: unknown, before: readonly TreeTexts[], now: TreeTexts): { value: unknown; changed: string[] } {
  const changed = new Set<string>(), roots = [now.root, ...before.map((tree) => tree.root)], digestOf = (key: string): string => key.slice(key.lastIndexOf('@') + 1);
  // A root may be cut to its beginning as well.
  const read = (root: string): boolean => roots.some((one) => one.startsWith(root));
  let byDigest: Map<string, string> | undefined;
  const written = (reference: string, root: string, named: string): string => {
    const key = wholeKey(named, [...before, now]);
    if (now.texts.has(key)) return `tree:${now.root}/${key}`;
    const text = before.map((tree) => tree.texts.get(key)).find((one) => one !== undefined);
    const same = text === undefined ? undefined : now.places.get(`${placeOf(key)}\n${text}`);
    if (same !== undefined) return `tree:${now.root}/${same}`;
    if (text === undefined && read(root)) return `tree:${now.root}/${(byDigest ??= new Map([...now.texts.keys()].map((one) => [digestOf(one), one]))).get(digestOf(key)) ?? key}`;
    changed.add(readable(placeOf(key)));
    return reference;
  };
  const whole = (reference: string, root: string, path: string): string => {
    const text = nodeText(now, path), was = before.map((tree) => nodeText(tree, path)).find((one) => one !== null);
    if (text !== null && text === was || was === undefined && read(root)) return `tree:${now.root}/${path}`;
    changed.add(readable(path));
    return reference;
  };
  // A checkpoint of a plan names the tree it holds for by its root alone (criteria, scope_root).
  const replaced = new Set(before.map((tree) => tree.root));
  const walk = (part: unknown): unknown =>
    typeof part === 'string' ? replaced.has(part) ? now.root : NODE.test(part) ? whole(part, ...(NODE.exec(part)!.slice(1, 3) as [string, string])) : part.replace(REFERENCE, (reference, root: string, key: string) => written(reference, root, key))
    : Array.isArray(part) ? part.map(walk)
    : isRecord(part) ? Object.fromEntries(Object.entries(part).map(([name, one]) => [name, walk(one)]))
    : part;
  return { value: walk(value), changed: [...changed] };
}
