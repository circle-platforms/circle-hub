// A writer keeps each program, and each long text it puts on a test host, in a file of its own beside its plan, as Python or the host reads it. In one compile 42 drafts
// that went back to a writer held up to 120,000 characters of such text, every program as one JSON string, one of 48,391 characters, often the same text twice.
// Only a writer sees the files: gather makes of them the one plan that the checks, the audit and the later rounds read, and spread takes a plan apart for its next writer.
import { constants } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import { basename, join, parse } from 'node:path';
import { canonicalJson } from './canonical-json.ts';
import { MAX_BYTES, sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { isPlanIr } from './plan-ir.ts';
import { isRecord } from './text.ts';

/** The text of a host file stays in the plan up to this length: a string of the plan is one line, and read_file shows the first 2,000 characters of a line. */
const LINE_CHARS = 2_000;
/** A .json file beside a plan is taken for another plan and removed, so no text stands in one. */
const isPlain = (name: unknown): name is string => typeof name === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/.test(name) && !/\.json$/i.test(name);
/** Whether a name is among others: two that differ only in their case are one file on the disk of a Mac. */
export const isAmong = (name: string, others: Iterable<string>): boolean => [...others].some((other) => other.toLowerCase() === name.toLowerCase());

/** The bytes of a plain file that only the current user writes; null where there is none, and for any other the words that say what is wrong with it. */
export async function ownFile(path: string): Promise<Buffer | string | null> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch((error: NodeJS.ErrnoException) => error);
  if (file instanceof Error) return file.code === 'ENOENT' ? null : file.code === 'ELOOP' ? 'is a symbolic link' : `cannot be read (${file.code})`;
  try {
    const info = await file.stat();
    if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid!() || (info.mode & 0o022)) return 'is not a plain file with one link that only you can write';
    return info.size > MAX_BYTES ? `has ${info.size} bytes, and at most ${MAX_BYTES} are read` : await file.readFile();
  } finally { await file.close(); }
}
async function textIn(folder: string, name: unknown): Promise<{ text: string } | { why: string }> {
  if (!isPlain(name)) return { why: `${JSON.stringify(name)} is no name for a file in ${folder}: up to 100 letters, digits, "_", "-" and ".", not beginning with "-" or ".", not ending in .json` };
  const path = join(folder, name), found = await ownFile(path);
  if (found === null) return { why: `there is no file ${path}` };
  if (typeof found === 'string') return { why: `${path} ${found}` };
  try { return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(found) }; } catch { return { why: `${path} is not UTF-8 text` }; }
}

const PLAN_LINE_CHARS = 140;
const isTree = (value: unknown): value is Record<string, unknown> | unknown[] => typeof value === 'object' && value !== null;
const onOneLine = (value: unknown): string => (Array.isArray(value) ? `[${value.map(onOneLine).join(', ')}]` : isTree(value) ? `{${Object.entries(value).map(([key, one]) => `${JSON.stringify(key)}: ${onOneLine(one)}`).join(', ')}}` : JSON.stringify(value));
function inLines(value: unknown, blanks: string): string {
  const flat = onOneLine(value), inner = `${blanks}  `;
  if (!isTree(value) || flat.length + blanks.length <= PLAN_LINE_CHARS) return flat;
  const [open, rows, close] = Array.isArray(value) ? ['[', value.map((one) => inLines(one, inner)), ']'] as const : ['{', Object.entries(value).map(([key, one]) => `${JSON.stringify(key)}: ${inLines(one, inner)}`), '}'] as const;
  return `${open}\n${rows.map((row) => inner + row).join(',\n')}\n${blanks}${close}`;
}
/**
 * A plan as the program writes one: what fits on a line stands on one, such as a call or a locator, and a level is two blanks. With one blank a level, 48 of 203 edits of one
 * night were refused for their blanks, none of 317 in the files the writers had made; and a draft in which every value had a line of its own was half blanks.
 */
export const planText = (plan: unknown): string => inLines(plan, '') + '\n';
/** The bytes of a writer's plan as one plan, which the digests of the pipeline and of the self-check are taken of: its own where everything stood in it, as in 3.39.0. */
export const wholeBytes = (found: Buffer, written: unknown, whole: unknown): Buffer => (whole === written ? found : Buffer.from(planText(whole)));
/**
 * The digest that tells whether a writer has left another plan: of what stands in the file, whatever its order and its blanks, without `unsettled`, which is a word to the next writer and is not sent. By its bytes a plan
 * with that field alone added was a new one: what an audit had sent back was audited once more, and what had failed on the device went there again. A file that is no JSON has the digest of its bytes.
 */
export function planDigest(bytes: Uint8Array): string {
  try { const { unsettled: _said, ...plan } = JSON.parse(Buffer.from(bytes).toString('utf8')) as Record<string, unknown>; return sha256(canonicalJson(plan)); } catch { return sha256(bytes); }
}
/** Whether a digest in the state of a compile is that of this plan. A pack before 3.43 took them of the bytes. */
export const isPlan = (digest: string | undefined, bytes: Uint8Array): boolean => digest !== undefined && (digest === planDigest(bytes) || digest === sha256(bytes));

/** The places of a plan that hold such a text, in `field`, or have it in `file`, the file beside the plan. */
function textsOf(plan: Record<string, unknown>): Array<{ at: string; row: Record<string, unknown>; field: 'program' | 'content'; file: unknown }> {
  const rows = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const calls = [...rows(plan.steps).map((step, i) => [`/steps/${i}/file`, step] as const), ...rows(plan.blocks).map((block, i) => [`/blocks/${i}/call/file`, isRecord(block) ? block.call : null] as const)];
  return [...rows(plan.scripts).flatMap((script, i) => (isRecord(script) ? [{ at: `/scripts/${i}`, row: script, field: 'program' as const, file: script.name }] : [])),
    ...calls.flatMap(([at, call]) => (isRecord(call) && isRecord(call.file) ? [{ at, row: call.file, field: 'content' as const, file: call.file.from }] : []))];
}

export interface Gathered {
  /** The plan with its texts in it, but for those that problems names; the very plan that was given where nothing had to be put in. */
  plan: unknown;
  /** The files beside the plan whose texts are in it now. */
  files: string[];
  problems: Array<{ code: string; pointer: string; message: string }>;
  /** Where a text stands in the plan and its file says something else. */
  advice: string[];
  /** Those files. */
  over: string[];
}
/** A writer's plan with the texts of the files beside it, which are read from `folder` and from nowhere else. A text that stands in the plan is taken before its file. */
export async function gather(written: unknown, folder: string): Promise<Gathered> {
  const files = new Set<unknown>(), problems: Gathered['problems'] = [], advice: string[] = [], over: string[] = [];
  if (!isPlanIr(written)) return { plan: written, files: [], problems, advice, over };
  const plan = structuredClone(written), texts = textsOf(plan);
  let changed = false;
  for (const { at, row, field, file } of texts) {
    // Where a host file has neither, the lowering says so.
    if (row[field] === undefined && file !== undefined) {
      const got = await textIn(folder, file), what = field === 'program' ? `the program of ${JSON.stringify(file)}` : 'the content of this file';
      if ('why' in got) { problems.push({ code: field === 'program' ? 'script_invalid' : 'host_file_invalid', pointer: at, message: `${what} is not in the plan, and ${got.why}` }); continue; }
      row[field] = got.text; files.add(file); changed = true;
    }
    if (field === 'content' && file !== undefined) { delete row.from; changed = true; }
  }
  for (const { at, row, field, file } of texts) {
    const name = file ?? (typeof row.path === 'string' && !files.has(basename(row.path)) ? basename(row.path) : null), text = row[field];
    if (typeof text !== 'string' || !isPlain(name)) continue;
    const beside = await ownFile(join(folder, name));
    if (Buffer.isBuffer(beside) && !beside.equals(Buffer.from(text))) { over.push(name); advice.push(`${at}: ${field} stands in the plan, and ${join(folder, name)} holds another text. The one in the plan is taken`); }
  }
  return { plan: changed ? plan : written, files: [...files].map(String), problems, advice, over };
}

/** The files beside a draft that nothing in it names, such as the program of a step that is gone: they are not sent. */
export async function unnamedBeside(written: unknown, folder: string): Promise<string[]> {
  if (!isPlanIr(written)) return [];
  const named = textsOf(written).flatMap(({ row, file }) => [file, typeof row.path === 'string' ? basename(row.path) : undefined]).filter((name): name is string => typeof name === 'string');
  return (await readdir(folder).catch(() => [] as string[])).filter((name) => isPlain(name) && !isAmong(name, named)).sort();
}

/**
 * A whole plan as its next writer gets it, and the files that go beside it: every program under the name of its script, and every content that is too long for one line,
 * equal texts once. A text that cannot be a file of its name stays in the plan. gather makes the same plan of them again.
 */
export function spread(whole: unknown): { plan: unknown; files: Map<string, string> } {
  const files = new Map<string, string>();
  if (!isPlanIr(whole)) return { plan: whole, files };
  const plan = structuredClone(whole), texts = textsOf(plan);
  const taken = texts.flatMap(({ file }) => (typeof file === 'string' ? [file] : []));
  const freeName = (path: unknown): string | undefined => {
    // The file tools of the client refuse the names of keys and settings, such as server.pem and .env, and a writer has to read and change what is put here.
    const { base, name, ext } = parse(String(path)), kept = /^\.(?:py|sh)$/i.test(ext) ? { name, ext } : { name: base, ext: '.txt' };
    let free = kept.name + kept.ext;
    for (let n = 2; isAmong(free, [...taken, ...files.keys()]); n++) free = `${kept.name}_${n}${kept.ext}`;
    return typeof path === 'string' && isPlain(free) ? free : undefined;
  };
  for (const { row, field, file } of texts) {
    const text = row[field];
    // Half of a surrogate pair has no form in UTF-8 and would come back as another sign.
    if (typeof text !== 'string' || !text || !text.isWellFormed() || field === 'content' && text.length <= LINE_CHARS) continue;
    const name = field === 'content' ? [...files].find(([, held]) => held === text)?.[0] ?? freeName(row.path)
      : isPlain(file) && (files.get(file) === text || !isAmong(file, files.keys())) ? file : undefined;
    if (name === undefined) continue;
    files.set(name, text);
    delete row[field];
    if (field === 'content') row.from = name;
  }
  return { plan: files.size ? plan : whole, files };
}
