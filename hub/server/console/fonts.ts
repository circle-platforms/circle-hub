// The design library's fonts (IBM Plex Sans, Sans SC and Mono, SIL Open Font License 1.1), served as console assets.
// The set is the package's index: a request names a file by its SHA-256, never by a path, and the bytes read from the
// package are checked against that hash before they are served. Each file is read on its first request and kept.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { faces, fontFaceCss } from 'circle-design/fonts-index';

const require = createRequire(import.meta.url);
export const FONTS = faces.map((face) => ({ ...face, path: `/console/assets/${Buffer.from(face.sha256, 'base64').toString('hex')}.woff2` }));
const byPath = new Map(FONTS.map((font) => [font.path, font]));
const byFile = new Map(FONTS.map((font) => [font.file, font]));
const read = new Map<string, Promise<Buffer>>();

/** The @font-face rules of the console's style sheet, as the library writes them, each file at its asset path. */
export const FONT_CSS = fontFaceCss((face) => byFile.get(face.file)!.path);

/** The font served at `path` with its bytes (read once, checked against the index), or null when no font has that path. */
export function fontAt(path: string): { sha256: string; bytes: Promise<Buffer> } | null {
  const font = byPath.get(path);
  if (!font) return null;
  let bytes = read.get(path);
  if (!bytes) {
    bytes = readFile(require.resolve(`circle-design/fonts/${font.file}`)).then((data) => {
      if (createHash('sha256').update(data).digest('base64') !== font.sha256) throw new Error(`the design library's font ${font.file} differs from its index`);
      return data;
    });
    read.set(path, bytes);
    bytes.catch(() => read.delete(path));
  }
  return { sha256: font.sha256, bytes };
}
