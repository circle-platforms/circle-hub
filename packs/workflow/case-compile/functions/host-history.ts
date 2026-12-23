// What an interactive bash does to a line before it reads it: outside single quotes it takes an exclamation mark for a reference to an earlier command. When it finds no such command it
// prints "event not found" and runs nothing of the line. The sessions of the test hosts are interactive, and the checks of the syntax read a line as a script, where the mark means
// nothing. A plan that counted with awk "END{exit !(NR>1000)}" was handed in for the device like this.
import { hostLine } from './host-time.ts';

/** What follows the mark where bash leaves it alone: a blank, the end of the line, or an equals sign. */
const LEFT_ALONE = /^(?:$|[ \t\n=])/;
/** The word after <<, with its quotes taken off: the line that ends the text. */
const endOf = (text: string): string => (/^[ \t]*((?:'[^'\n]*'|"[^"\n]*"|\\.|[^\s;&|<>()'"\\])+)/.exec(text)?.[1] ?? '').replace(/['"\\]/g, '');

/** The part of a line that bash takes for such a reference, up to the end of the line. Null where there is none. The text of a here-document is read as it is, so it holds none. */
export function historyReference(line: string): string | null {
  let quote: "'" | '"' | "$'" | null = null, texts: string[] = [];
  for (let at = 0; at < line.length; at++) {
    const char = line[at]!;
    if (quote === "'" || quote === "$'") { if (char === '\\' && quote === "$'") at++; else if (char === "'") quote = null; continue; }
    if (char === '\\') { at++; continue; }
    if (char === '"') { quote = quote === '"' ? null : '"'; continue; }
    if (char === "'" && quote === null) { quote = line[at - 1] === '$' ? "$'" : "'"; continue; }
    if (char === '<' && quote === null && line[at + 1] === '<') {
      if (line[at + 2] === '<') { at += 2; continue; }
      const dash = line[at + 2] === '-' ? 1 : 0, end = endOf(line.slice(at + 2 + dash));
      if (end) texts.push(end);
      at += 1 + dash; continue;
    }
    if (char === '\n' && quote === null && texts.length) {
      for (const end of texts) while (at < line.length) { const next = line.indexOf('\n', at + 1), row = line.slice(at + 1, next < 0 ? undefined : next); at = next < 0 ? line.length : next; if (row.replace(/^\t+/, '') === end) break; }
      texts = []; continue;
    }
    if (char !== '!') continue;
    const rest = line.slice(at + 1), before = line.slice(0, at);
    if (LEFT_ALONE.test(rest) || /(?:\$|\$\{)$/.test(before) || (before.endsWith('[') && /^[^\n]*\]/.test(rest)) || (quote === '"' && rest.startsWith('"'))) continue;
    return line.slice(at).split('\n', 1)[0]!;
  }
  return null;
}

/** The commands for test hosts that hold one. */
export function historyReferences(steps: readonly unknown[], isHostShell: (object: string, method: string) => boolean): Array<{ step: number; message: string }> {
  return steps.flatMap((step, i) => {
    const typed = hostLine(step, isHostShell), found = typed && historyReference(typed.line);
    return found ? [{ step: i, message: `the shell of the host does not run this line: outside single quotes an interactive bash takes an exclamation mark for a reference to an earlier command, here ${JSON.stringify(found.length > 60 ? `${found.slice(0, 60)}…` : found)}. Next: put that text in single quotes` }] : [];
  });
}
