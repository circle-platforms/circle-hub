// A file a plan puts on a test host. The author writes the path and the text; the program writes the commands that carry it, so that no
// quoting is done by hand. In the 137 plans of one compile 2,606 of 3,985 host commands only spelled out scripts, line by line inside
// quotes, and a script that did not survive that failed on the device. Base64 has no character a shell or a workbook cell reads.
// Pure: the Hub reads the same commands back in its sandbox (hostFileTexts), so what an audit is shown is what the host is sent.

/** The longest host command a plan has been seen to pass with has 2,580 characters. */
export const HOST_FILE_LINE_CHARS = 2400;
/** The scripts a pack carries for test hosts, by name, each gzipped and in base64: a plan names one in file.tool and the program sends it. */
export type HostTools = Readonly<Record<string, string>>;
/**
 * What the program sends a test host ahead of the first command a case has for it. The executor takes the first prompt it sees for the end of a
 * command, and on a terminal of 80 columns bash draws the prompt line once more when a command fills the line to its last column (14 of 17 such
 * commands lost their reply, and every reading after them on that host was one command late, in the following cases too). On a line this wide no
 * command wraps or scrolls, and the session shows every command whole. Without a terminal it does nothing.
 */
export const HOST_WIDTH_LINE = 'stty cols 4000 2>/dev/null || true';
export const HOST_WIDTH_TEXT = '程序加的一步：把测试主机的终端设宽，长命令不折行，后面的步骤不会读错位';

const PART_CHARS = 2100, PATH = /^\/tmp\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,80}$/;
const PART = /^printf %s ([A-Za-z0-9+/=]+) (>>?)(\/tmp\/[A-Za-z0-9_.-]+)\.b64( && base64 -d <\3\.b64 (\| gzip -d )?>\3 && rm -f \3\.b64(?: && .*)?)?$/;

export const hostFilePathProblem = (path: unknown): string | null => typeof path === 'string' && PATH.test(path) && !path.endsWith('.b64') ? null
  : 'file.path is a name directly under /tmp made of letters, digits, "_", "-" and "."';

const partsOf = (text: string): string[] => { const parts: string[] = []; for (let at = 0; at < text.length; at += PART_CHARS) parts.push(text.slice(at, at + PART_CHARS)); return parts; };
const carried = (path: string, text: string, unpack: string): string[] => partsOf(text).map((part, n, parts) => `printf %s ${part} ${n ? '>>' : '>'}${path}.b64` + (n < parts.length - 1 ? '' : ` && base64 -d <${path}.b64 ${unpack}>${path} && rm -f ${path}.b64${path.endsWith('.py') ? ` && python3 -m py_compile ${path}` : ''} && printf 'FILE_%s\\n' OK`));

/** The commands that write the text to the path, in order. The last one also compiles a Python file and prints FILE_OK when all of it worked. */
export function hostFileLines(path: string, content: string): string[] {
  const bytes = new TextEncoder().encode(content.endsWith('\n') ? content : content + '\n');
  let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte);
  return carried(path, btoa(binary), '');
}
/** The same for a tool of the pack, which comes compressed. */
export const hostToolLines = (path: string, packed: string): string[] => carried(path, packed, '| gzip -d ');

/**
 * What each command shows a reader: a command that writes a file by hostFileLines reads as the file it completes, or as the part of it
 * that it carries; any other command reads as it is.
 */
export function hostFileTexts(commands: ReadonlyArray<{ object: string; line: string }>): string[] {
  const open = new Map<string, string>();
  return commands.map(({ object, line }) => {
    const found = PART.exec(line);
    if (!found) return line;
    const [, part, how, path, last, zipped] = found, key = object + ' ' + path, held = (how === '>' ? '' : open.get(key) ?? '') + part;
    if (last === undefined) { open.set(key, held); return `write ${path} (a part; the whole text is with the step that completes it)`; }
    open.delete(key);
    if (zipped) return `write ${path}, a tool of the pack sent compressed, compile it and print FILE_OK`;
    try {
      const binary = atob(held), text = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
      return `write ${path}${path!.endsWith('.py') ? ', compile it' : ''} and print FILE_OK. Its text:\n${text}`;
    } catch { return line; }
  });
}
