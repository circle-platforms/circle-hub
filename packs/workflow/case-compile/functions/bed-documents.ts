// The documents that an administrator registers for the devices of a test environment: the rules of the executor (contract) and the configuration of the environment (profile). Every release of an executor registers them anew, also
// where only its numbers have changed: of the last four revisions of the rules of one executor two said nothing new (2026-12-18 to 25), and the last had three more facts for those who write test cases.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import FORMAT from '../tables/runtime-contract-format.json' with { type: 'json' };
import { isRecord } from './text.ts';

/** The slots of a plan run that hold them. The device list is the booking's: it is frozen when the environment is booked. */
export const DOCUMENT_SLOTS = ['contract', 'profile'] as const;
export type DocumentSlot = (typeof DOCUMENT_SLOTS)[number];

/** What certifies an executor says something: which methods and parameters it takes. Only the numbers in it are left out. */
const LEFT_OUT: ReadonlySet<string> = new Set([...FORMAT.interface.omitted.filter((name) => name !== 'certification'), 'original']);
const RUNTIME_LEFT_OUT: ReadonlySet<string> = new Set(FORMAT.interface.runtime_omitted);
const RELEASE = /^\d{8}-\d+$/, DIGEST = /[0-9a-f]{64}/g;
const wordsOf = (text: string): string => (RELEASE.test(text) ? '#' : text.replace(DIGEST, '#'));
/** A value without the digests and the release numbers in it. Entries that such a number alone tells apart are one. */
function said(value: unknown): unknown {
  if (typeof value === 'string') return wordsOf(value);
  if (Array.isArray(value)) return value.map(said);
  return isRecord(value) ? Object.fromEntries(Object.keys(value).sort().map((key) => [wordsOf(key), said(value[key])])) : value;
}
const without = (value: Record<string, unknown>, left: ReadonlySet<string>): Record<string, unknown> => Object.fromEntries(Object.entries(value).filter(([key]) => !left.has(key)));
/** What a document says, without the numbers that each release of the executor gives anew. */
export function wordsOfDocument(document: unknown): string {
  if (!isRecord(document)) return JSON.stringify(said(document));
  return JSON.stringify(said({ ...without(document, LEFT_OUT), ...(isRecord(document.runtime) ? { runtime: without(document.runtime, RUNTIME_LEFT_OUT) } : {}) }));
}
/** Whether the documents that a plan run is bound to can be read from its folder. */
export const documentsRead = async (dir: string): Promise<boolean> => (await Promise.all(DOCUMENT_SLOTS.map((slot) => readFile(join(dir, 'sources', `${slot}.json`), 'utf8').then((text) => { JSON.parse(text); return true; }).catch(() => false)))).every(Boolean);
/** Whether the documents that two plan runs are bound to say the same. One that cannot be read says nothing, and is not the same. */
export async function sameDocuments(before: string, now: string): Promise<boolean> {
  for (const slot of DOCUMENT_SLOTS) {
    const [old, fresh] = await Promise.all([before, now].map((dir) => readFile(join(dir, 'sources', `${slot}.json`)).catch(() => null)));
    if (!old || !fresh) return false;
    if (old.equals(fresh)) continue;
    try { if (wordsOfDocument(JSON.parse(old.toString('utf8'))) !== wordsOfDocument(JSON.parse(fresh.toString('utf8')))) return false; } catch { return false; }
  }
  return true;
}
