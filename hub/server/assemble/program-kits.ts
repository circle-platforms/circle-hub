// Installable verification programs (D06 R[9]): what an administrator placed under <data root>/program-kits/<id>/ so that a
// member can put the verification program of his own environment on its jump host. A kit is a manifest (kit.json), the files the
// jump host fetches, the script among them that installs the program, and the definition every program installed from it is
// registered with. The Hub knows nothing of what a kit installs: it hands the jump host the files, a few facts of the environment
// (its name, the address of its jump host, its devices, the digest of the key the Hub will call the program with) and runs the
// kit's own script. The files are fetched without a token, by a code the Hub made for one environment and forgets after a while:
// a jump host holds no credential of the Hub, and nothing in a kit is a secret of a member.
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, readdir } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';

/** Where the kits are, under the data root of the Hub: one directory a kit, placed by an administrator. */
export const PROGRAM_KITS_DIRECTORY = 'program-kits';

const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const KIT_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
const MAX_FILE_BYTES = 1024 ** 3;

/** What a definition proves, as it names it (its workflow and that workflow's requirement), or '' when it names none: one address holds one program for each. */
export const proofKey = (definition: { proof?: unknown }): string => {
  const proof = definition.proof as { package?: unknown; requirement?: unknown } | null | undefined;
  return proof !== null && typeof proof === 'object' && typeof proof.package === 'string' && typeof proof.requirement === 'string' ? proof.package + '\u0000' + proof.requirement : '';
};

export const ProgramKitManifest = z.strictObject({
  schema: z.literal('program-kit@1'),
  /** The name of its directory. */
  id: z.string().regex(KIT_ID),
  /** What it installs, in a few words for people. */
  title: z.string().min(1).max(120),
  /** The file the jump host runs as "bash <script> install", with the facts of the environment in its environment. */
  script: z.string().regex(FILE_NAME),
  files: z.array(z.strictObject({ name: z.string().regex(FILE_NAME), sha256: z.string().regex(/^[0-9a-f]{64}$/), size: z.number().int().positive().max(MAX_FILE_BYTES) })).min(1).max(32),
  /** The definition a program installed from this kit is registered with, without what each program has of its own (its address, certificate, key, environment and devices). */
  executor: z.record(z.string(), z.unknown()),
  /**
   * Further definitions the same installed program is registered with, each a verification program of its own at the same address
   * (decision 223): what the program does for another workflow, installing a build for one. An environment is bound to all of them.
   * A definition says what it proves in proof.package and proof.requirement, and no two of a kit prove the same thing.
   */
  also: z.array(z.record(z.string(), z.unknown())).max(8).optional(),
}).superRefine((kit, context) => {
  const proved = [kit.executor, ...(kit.also ?? [])].map(proofKey);
  if (kit.also !== undefined && (proved.includes('') || new Set(proved).size !== proved.length)) context.addIssue({ code: 'custom', path: ['also'], message: 'two definitions prove the same thing, or one names no proof.package and proof.requirement' });
  const names = kit.files.map((file) => file.name);
  if (new Set(names).size !== names.length) context.addIssue({ code: 'custom', path: ['files'], message: 'a file name is written twice' });
  if (!names.includes(kit.script)) context.addIssue({ code: 'custom', path: ['script'], message: 'the script is not among the files' });
});

export interface ProgramKit extends z.infer<typeof ProgramKitManifest> {
  /** Where its files are. */
  directory: string;
  /**
   * The SHA-256 over what a jump host is handed: the name of the script and every file by name, digest and size. It tells one content
   * of a kit from another under the same id; the title and the definitions are not part of it.
   */
  content: string;
}

const causeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.name : 'Error');

/**
 * The kits under a directory, and what is wrong with the ones that are not usable (one line each, for the operator: no file
 * content). It never throws: a directory that cannot be read is a problem line and no kit.
 */
export async function loadProgramKits(root: string): Promise<{ kits: ProgramKit[]; problems: string[] }> {
  const kits: ProgramKit[] = [];
  const problems: string[] = [];
  let entries: Array<{ name: string; directory: boolean }>;
  try {
    entries = (await readdir(root, { withFileTypes: true })).map((entry) => ({ name: entry.name, directory: entry.isDirectory() })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kits, problems };
    return { kits, problems: ['the directory of the kits could not be read (' + causeOf(error) + ')'] };
  }
  for (const { name, directory: isDirectory } of entries) {
    if (!isDirectory) { problems.push(name.slice(0, 40) + ': not a directory (a link to one is not followed)'); continue; }
    if (!KIT_ID.test(name)) { problems.push(name.slice(0, 40) + ': the directory name is no kit id'); continue; }
    const directory = join(root, name);
    try {
      const manifest = join(directory, 'kit.json');
      const stat = await lstat(manifest);
      if (!stat.isFile() || stat.size > MAX_MANIFEST_BYTES) { problems.push(name + ': kit.json is no regular file of at most 2 MiB'); continue; }
      const parsed = ProgramKitManifest.safeParse(JSON.parse(await readFile(manifest, 'utf8')));
      if (!parsed.success) { problems.push(name + ': kit.json does not fit program-kit@1 at /' + (parsed.error.issues[0]?.path.join('/') ?? '')); continue; }
      if (parsed.data.id !== name) { problems.push(name + ': kit.json names another id'); continue; }
      let wrong: string | null = null;
      for (const file of parsed.data.files) {
        const found = await lstat(join(directory, file.name)).catch(() => null);
        if (found === null || !found.isFile() || found.size !== file.size) { wrong = file.name; break; }
      }
      if (wrong !== null) { problems.push(name + ': the file ' + wrong + ' is missing, is no regular file or has another size'); continue; }
      kits.push({ ...parsed.data, directory, content: contentOf(parsed.data) });
    } catch (error) {
      problems.push(name + ': ' + (error instanceof SyntaxError ? 'kit.json is no JSON' : 'could not be read (' + causeOf(error) + ')'));
    }
  }
  return { kits, problems };
}

/** What a jump host is handed of a kit, as one digest: the script's name and the files by name, in the order of their names. */
const contentOf = (kit: Pick<z.infer<typeof ProgramKitManifest>, 'script' | 'files'>): string =>
  createHash('sha256').update(JSON.stringify([kit.script, [...kit.files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).map((file) => [file.name, file.sha256, file.size])])).digest('hex');

/** Digests already computed, by path, size and modification time: a kit of tens of megabytes is not hashed again for every command. */
const digests = new Map<string, string>();

/** The SHA-256 of one file, read as a stream. */
async function digestOf(path: string): Promise<string> {
  const stat = await lstat(path);
  const key = path + '\0' + stat.size + '\0' + stat.mtimeMs;
  const known = digests.get(key);
  if (known !== undefined) return known;
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  const digest = hash.digest('hex');
  if (digests.size >= 256) digests.clear();
  digests.set(key, digest);
  return digest;
}

/** The first file of a kit whose bytes are not the ones its manifest names, or null: a jump host is handed nothing else. A file that cannot be read rejects. */
export async function alteredFile(kit: ProgramKit): Promise<string | null> {
  for (const file of kit.files) if ((await digestOf(join(kit.directory, file.name))) !== file.sha256) return file.name;
  return null;
}

/** What one environment's jump host may fetch, until it expires. */
export interface ProgramGrant {
  code: string;
  kit: ProgramKit;
  environment: string;
  owner: string;
  /** The address of the Hub the member's client used: the jump host fetches from the same one. */
  origin: string;
  /** What the kit's script reads from its environment, by name. */
  facts: Readonly<Record<string, string>>;
  expiresAt: number;
  /**
   * The addresses the script was fetched from, as the Hub saw them, in the order they first came: the machine that ran the command, and
   * any that read the script without running it. Empty until it is fetched.
   */
  fetchedFrom: string[];
}

const CODE = /^[A-Za-z0-9_-]{43}$/;
const DEFAULT_TTL_MS = 60 * 60 * 1000;
/** How many addresses a command remembers having been fetched from: the jump host and whoever read the script first; the first ones stay. */
const FETCHERS_KEPT = 16;
const MAX_GRANTS = 256;

/** The grants of this process, in memory: a restart forgets them, and the member asks for the command again. */
export class ProgramDownloads {
  readonly #grants = new Map<string, ProgramGrant>();
  readonly #now: () => Date;
  readonly #ttlMs: number;

  constructor(options: { now?: () => Date; ttlMs?: number } = {}) {
    this.#now = options.now ?? (() => new Date());
    this.#ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  }

  #expire(): void {
    const now = this.#now().getTime();
    for (const [code, grant] of this.#grants) if (grant.expiresAt <= now) this.#grants.delete(code);
  }

  /** A new grant; an earlier one of the same environment is dropped, so that one environment has one command at a time. */
  open(input: Omit<ProgramGrant, 'code' | 'expiresAt' | 'fetchedFrom'>): ProgramGrant {
    this.#expire();
    for (const [code, grant] of this.#grants) if (grant.environment === input.environment) this.#grants.delete(code);
    // Only a new grant makes room, and only when every place is taken by one that is still valid.
    while (this.#grants.size >= MAX_GRANTS) {
      const oldest = this.#grants.keys().next().value;
      if (oldest === undefined) break;
      this.#grants.delete(oldest);
    }
    const grant: ProgramGrant = { ...input, code: randomBytes(32).toString('base64url'), expiresAt: this.#now().getTime() + this.#ttlMs, fetchedFrom: [] };
    this.#grants.set(grant.code, grant);
    return grant;
  }

  /** The live grant of an environment, or null. */
  of(environment: string): ProgramGrant | null {
    this.#expire();
    for (const grant of this.#grants.values()) if (grant.environment === environment) return grant;
    return null;
  }

  find(code: string): ProgramGrant | null {
    if (!CODE.test(code)) return null;
    const grant = this.#grants.get(code);
    return grant === undefined || grant.expiresAt <= this.#now().getTime() ? null : grant;
  }
}

/** A value inside single quotes of a POSIX shell. */
const quoted = (value: string): string => "'" + value.replaceAll("'", "'\\''") + "'";

/**
 * What the jump host runs: it fetches the files of the kit into a directory of the account, checks each against the digest the
 * manifest names, and runs the kit's own script with the facts of the environment. Nothing here knows what the kit installs.
 * A Hub that serves HTTPS with its own certificate is not known to a jump host, so the transfers do not verify the server
 * (-k): what is run is decided by digests instead, the script's by the one in the command and each file's by the one in the
 * script. It ends without a newline, so that the command can compare what it received with its digest.
 */
export function bootstrapScript(grant: ProgramGrant): string {
  const base = grant.origin + '/program-kits/' + grant.code;
  const lines = [
    '# Written by the Hub for one environment; the address it fetches from stops answering at ' + new Date(grant.expiresAt).toISOString() + '.',
    'set -eu',
    'umask 077',
    'command -v sha256sum > /dev/null || { echo "STOP: the jump host has no sha256sum, so the kit cannot be verified. Install it first"; exit 3; }',
    'BASE=' + quoted(base),
    'D="$HOME/.cache/circle-hub-program-kits/"' + quoted(grant.kit.id),
    'mkdir -p "$D"',
    'fetch() {',
    '  if [ -f "$D/$1" ] && [ "$(sha256sum "$D/$1" | cut -d" " -f1)" = "$2" ]; then return 0; fi',
    '  curl -fsSk -o "$D/$1.part" "$BASE/files/$1" || { echo "STOP: the file $1 of the kit was not fetched from the Hub: the install command has expired, or the jump host cannot reach the Hub. Register the environment again for a new command"; exit 3; }',
    '  [ "$(sha256sum "$D/$1.part" | cut -d" " -f1)" = "$2" ] || { rm -f "$D/$1.part"; echo "STOP: the file $1 has another digest than the Hub gave, and was not used"; exit 3; }',
    '  mv -f "$D/$1.part" "$D/$1"',
    '}',
    ...grant.kit.files.map((file) => 'fetch ' + quoted(file.name) + ' ' + quoted(file.sha256)),
    'export PROGRAM_KIT="$D"',
    ...Object.entries(grant.facts).map(([name, value]) => 'export ' + name + '=' + quoted(value)),
    'exec bash "$D/"' + quoted(grant.kit.script) + ' install',
  ];
  return lines.join('\n');
}

/**
 * The one command a member runs on the jump host. It runs the script only when all of it arrived and is the one the Hub made
 * (its digest is in the command, which reached the member through his own authenticated connection): a transfer that failed,
 * stopped half-way or was altered runs nothing and says so.
 */
export function programCommand(grant: ProgramGrant): string {
  const digest = createHash('sha256').update(bootstrapScript(grant), 'utf8').digest('hex');
  return 'S="$(curl -fsSk ' + quoted(grant.origin + '/program-kits/' + grant.code + '/bootstrap.sh') + ')" && [ "$(printf \'%s\' "$S" | sha256sum | cut -d" " -f1)" = ' + quoted(digest)
    + ' ] || { echo ' + quoted('STOP: the install script was not fetched from the Hub, or has another digest than the Hub gave: the command has expired, or the jump host cannot reach the Hub. Nothing was installed. Register the environment again for a new command') + '; false; } && bash -c "$S"';
}

const GONE = Buffer.from('There is no such kit, or its download address has expired. Register the environment again for a new install command\n');

export function programKitTarget(pathname: string | undefined): boolean {
  return pathname !== undefined && pathname.startsWith('/program-kits/');
}

/** A request's path with the code of a grant left out: what a log line may hold. */
export function programKitLabel(pathname: string): string {
  const parts = pathname.split('/');
  return '/program-kits/…' + (parts.length > 3 ? '/' + parts.slice(3).join('/').slice(0, 160) : '');
}

/**
 * GET /program-kits/<code>/bootstrap.sh and /program-kits/<code>/files/<name>: no token, the code is what the Hub made for one
 * environment. A file that cannot be served is said to the operator (never the code), and the caller is answered as for a code
 * that is not known.
 */
export async function handleProgramKit(request: IncomingMessage, response: ServerResponse, pathname: string, downloads: ProgramDownloads | undefined, log: (line: string) => void = () => undefined): Promise<void> {
  request.resume();
  const gone = (): void => { response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'content-length': String(GONE.byteLength), 'cache-control': 'no-store' }); response.end(GONE); };
  if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405, { allow: 'GET, HEAD', 'content-length': '0' }); response.end(); return; }
  const parts = pathname.split('/');
  // ['', 'program-kits', code, 'bootstrap.sh'] or ['', 'program-kits', code, 'files', name]
  const grant = downloads?.find(parts[2] ?? '') ?? null;
  if (grant === null) return gone();
  if (parts.length === 4 && parts[3] === 'bootstrap.sh') {
    const body = Buffer.from(bootstrapScript(grant));
    if (request.method === 'GET') {
      const from = (request.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
      if (from !== '' && !grant.fetchedFrom.includes(from) && grant.fetchedFrom.length < FETCHERS_KEPT) grant.fetchedFrom.push(from);
    }
    response.writeHead(200, { 'content-type': 'text/x-shellscript; charset=utf-8', 'content-length': String(body.byteLength), 'cache-control': 'no-store' });
    response.end(request.method === 'HEAD' ? undefined : body);
    return;
  }
  const file = parts.length === 5 && parts[3] === 'files' ? grant.kit.files.find((one) => one.name === parts[4]) : undefined;
  if (file === undefined) return gone();
  const path = join(grant.kit.directory, file.name);
  let stat: Awaited<ReturnType<typeof lstat>>;
  try {
    stat = await lstat(path);
  } catch (error) {
    log('验证程序安装包 ' + grant.kit.id + ' 的文件 ' + file.name + ' 读不到（' + causeOf(error) + '），没有交给跳板机');
    return gone();
  }
  if (!stat.isFile() || stat.size !== file.size) {
    log('验证程序安装包 ' + grant.kit.id + ' 的文件 ' + file.name + ' 不是普通文件或大小变了，没有交给跳板机');
    return gone();
  }
  response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(file.size), 'cache-control': 'no-store' });
  if (request.method === 'HEAD') { response.end(); return; }
  try {
    await pipeline(createReadStream(path), response);
  } catch (error) {
    // A jump host that went away is no fault of the kit; a file that could not be read is.
    if ((error as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') log('验证程序安装包 ' + grant.kit.id + ' 的文件 ' + file.name + ' 没有传完（' + causeOf(error) + '）');
    response.destroy();
  }
}
