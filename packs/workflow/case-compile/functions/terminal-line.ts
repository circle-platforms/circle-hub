// Lines as a terminal leaves them in a session. A command that is longer than the terminal is wide is echoed piece by piece, with backspaces between the pieces:
// read as text it looks as if another command had been sent.
import { LEADING_PROMPT } from './generated/skills/failure-attribution/attribution/core.ts';

/** Whether a line holds a prompt and nothing after it. */
export const promptAlone = (line: string): boolean => LEADING_PROMPT.exec(line.trimEnd())?.[1]?.trimEnd() === line.trimEnd();

export const ANSI_ESCAPE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

export function lastCrSegment(rawNoAnsi: string): string {
  const parts = rawNoAnsi.split('\r');
  if (parts[parts.length - 1]) return parts[parts.length - 1]!;
  for (let idx = parts.length - 1; idx >= 0; idx--) if (parts[idx]) return parts[idx]!;
  return '';
}

export const collapseAnsiCrLine = (rawLine: string): string => lastCrSegment(rawLine.replace(ANSI_ESCAPE, ''));

/** The command, behind its prompt, that a line shows which the terminal scrolled sideways while it was typed; null for any other line. */
export function decodeHorizontalScrollRedraw(rawLine: string): string | null {
  const lastCr = collapseAnsiCrLine(rawLine);
  if (!lastCr.includes('\x08')) return null;
  const prompted = LEADING_PROMPT.exec(lastCr), tsPrefixed = !prompted ? /^(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+Z?)?\s+)/.exec(lastCr) : null;
  const prompt = prompted ? prompted[1] : tsPrefixed ? tsPrefixed[1] : '', rest = lastCr.slice(prompt.length);
  const tokens: Array<{ bs: number } | { text: string }> = [];
  for (let i = 0; i < rest.length;) {
    let j = i;
    if (rest[i] === '\x08') { while (j < rest.length && rest[j] === '\x08') j++; tokens.push({ bs: j - i }); }
    else { while (j < rest.length && rest[j] !== '\x08') j++; tokens.push({ text: rest.slice(i, j) }); }
    i = j;
  }
  if (tokens.length < 3 || !('text' in tokens[0]) || !('bs' in tokens[1]) || tokens[0].text.length < 20) return null;
  const width = tokens[0].text.length;
  let out = tokens[0].text, scrolled = false, k = 1;
  const isEnterResetFrame = (txt: string) => txt.length >= Math.min(20, width - 2) && txt.length <= width && txt.endsWith('$') && out.startsWith(txt.slice(0, -1));
  while (k < tokens.length) {
    const t = tokens[k], nxt = tokens[k + 1];
    if (!('bs' in t)) return null;
    if (!nxt) { k++; break; }
    if (!('text' in nxt)) return null;
    if (scrolled && isEnterResetFrame(nxt.text)) { k += k + 2 === tokens.length - 1 && 'bs' in tokens[k + 2] ? 3 : 2; break; }
    if (t.bs === width && nxt.text.startsWith('$') && nxt.text.length === width) {
      scrolled = true;
      const after = tokens[k + 2], nextChunk = tokens[k + 3];
      if (after && 'bs' in after && after.bs < width && nextChunk && 'text' in nextChunk && !isEnterResetFrame(nextChunk.text)) {
        const vis = nxt.text.slice(1, width - after.bs);
        if (!vis) return null;
        out += vis.slice(-1) + nextChunk.text; k += 4; continue;
      }
      const nextIsScroll = Boolean(after && 'bs' in after && after.bs === width && nextChunk && 'text' in nextChunk && nextChunk.text.startsWith('$') && !isEnterResetFrame(nextChunk.text));
      const visTrimmed = nextIsScroll ? nxt.text.slice(1) : nxt.text.slice(1).replace(/ +$/, '');
      if (!visTrimmed) return null;
      out += visTrimmed.slice(-1); k += 2; continue;
    }
    return null;
  }
  return scrolled && k === tokens.length ? prompt + out : null;
}
