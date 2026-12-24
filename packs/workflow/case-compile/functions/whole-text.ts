// The files that the commands of a plan as it was sent carry in parts, put together again for a reader. A writer who was pointed to the plan of another case that had passed found
// "2100 characters of a packed file" where its script was, and got the script out of a log after 41 minutes.
import { gunzipSync } from 'node:zlib';

/** The one form in which the program writes a long file into a plan (command-tools, host-file.ts), and the compressed one of the packs up to 3.40. */
const PART = /^printf %s ([A-Za-z0-9+/=]+) (>>?)(\/tmp\/[A-Za-z0-9_.-]+)\.b64( && base64 -d <\3\.b64 (\| gzip -d )?>\3 && rm -f \3\.b64(?: && .*)?)?$/;

/** For the commands of a plan in their order: the file that a command completes, its text null where a later command does that; null for a command that carries no file, or one that cannot be read. */
export function carriedFiles(): (host: string, args: unknown) => { path: string; text: string | null } | null {
  const open = new Map<string, string>();
  return (host, args) => {
    const found = Array.isArray(args) && args.length === 1 && typeof args[0] === 'string' ? PART.exec(args[0]) : null;
    if (!found) return null;
    const [, part, how, path, last, zipped] = found, key = `${host} ${path}`, held = (how === '>' ? '' : open.get(key) ?? '') + part;
    if (last === undefined) { open.set(key, held); return { path: path!, text: null }; }
    open.delete(key);
    try { const bytes = Buffer.from(held, 'base64'); return { path: path!, text: new TextDecoder('utf-8', { fatal: true }).decode(zipped ? gunzipSync(bytes) : bytes) }; } catch { return null; }
  };
}
