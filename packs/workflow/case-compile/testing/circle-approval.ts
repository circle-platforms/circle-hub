// How Circle (1.19.0, src/skill_tools.ts, src/approvals.ts and src/file_patterns.ts) decides that a command is approved in advance by the `commands` of a workflow's meta: the
// command is split into words (single and double quotes, backslash), the words into segments at `;`, `&&`, `||`, `|`, `&`, `|&`, `(`, `)`, `{`, `}` and at every line end (so the
// lines of a heredoc are segments of their own), and every segment, its words joined by one space, has to match one of the patterns as a whole, where `*` stands for any run of
// characters and `?` for one character. A pattern ending in `:*` also covers the command with no arguments. It is written here from that behaviour so that a declaration can be
// checked without Circle; when Circle's rule changes, this changes with it.

function words(command: string): string[] | null {
  const out: string[] = [];
  let word = '', quote = '', started = false;
  for (let i = 0; i < command.length; i++) {
    const char = command[i]!;
    if (char === '\\' && quote !== "'") { if (++i >= command.length) return null; word += command[i]; started = true; continue; }
    if (quote) { if (char === quote) quote = ''; else word += char; started = true; continue; }
    if (char === '"' || char === "'") { quote = char; started = true; continue; }
    if (/\s/.test(char) || /[;&|<>(){}]/.test(char) || char === '`') {
      if (started) { out.push(word); word = ''; started = false; }
      if (char === '\n' || char === '`') out.push(';');
      else if (!/\s/.test(char)) {
        const next = command[i + 1];
        if (next === char && ['&', '|', '<', '>'].includes(char)) { out.push(char + next); i++; } else out.push(char);
      }
    } else { word += char; started = true; }
  }
  if (quote) return null;
  if (started) out.push(word);
  return out;
}
const SEPARATORS = new Set([';', '&&', '||', '|', '&', '|&', '(', ')', '{', '}']);
function segments(tokens: readonly string[]): string[][] {
  const out: string[][] = [[]];
  for (const token of tokens) { if (SEPARATORS.has(token)) out.push([]); else out.at(-1)!.push(token); }
  return out.filter((one) => one.length > 0);
}
const matches = (pattern: string, value: string): boolean => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`).test(value);
const covering = (pattern: string): string[] => (pattern.trim().endsWith(':*') ? [pattern.trim().slice(0, -2), `${pattern.trim().slice(0, -2)} *`] : [pattern.trim()]);

export function commandSegments(command: string): string[] | null {
  const tokens = words(command);
  return tokens === null ? null : segments(tokens).map((part) => part.join(' '));
}

/** Whether a workflow whose meta.commands are `patterns` runs `command` without asking: every segment of it matches one of them. */
export function commandApproved(command: string, patterns: readonly string[]): boolean {
  const all = patterns.flatMap(covering);
  const parts = commandSegments(command);
  return parts !== null && parts.length > 0 && parts.every((part) => all.some((pattern) => matches(pattern, part)));
}
