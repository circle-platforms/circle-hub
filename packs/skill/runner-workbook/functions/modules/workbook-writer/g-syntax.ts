// Encodes and decodes the runner's G column arguments the way the runner reads them; nothing is evaluated or executed.
export interface GArguments { args: string[]; keywords: Record<string, string | number> }
export interface GOptions { keywordNames?: readonly string[]; foldNewlines?: boolean; literalAssertion?: boolean; wait?: boolean }
/** message is for people, english the same for the model that wrote the call. */
export class GSyntaxError extends Error {
  readonly rule: string;
  readonly english: string;
  constructor(rule: string, message: string, english: string) { super(`G 写法 ${rule}：${message}`); this.name = 'GSyntaxError'; this.rule = rule; this.english = english; }
}
const fail = (rule: string, text: string, english: string): never => { throw new GSyntaxError(rule, text, english); };
const PY_SPACE = /^[\p{White_Space}\u001c-\u001f]+|[\p{White_Space}\u001c-\u001f]+$/gu;
export const pythonTrim = (text: string): string => text.replace(PY_SPACE, '');
function decimal(text: string): number {
  let ascii = '';
  for (const char of text) {
    let start = char.codePointAt(0)!;
    while (start > 0 && /\p{Decimal_Number}/u.test(String.fromCodePoint(start - 1))) start--;
    ascii += String((char.codePointAt(0)! - start) % 10);
  }
  const value = Number(ascii);
  if (!Number.isSafeInteger(value)) fail('integer_range', '整数超出本包可精确表示的范围', 'the integer is outside the range that this pack can hold exactly');
  return value;
}
// How the runner splits a cell (its _split_parameter_parts, _keyword_split and _unquote_parameter): a quote opens anywhere in an argument, a backslash
// takes the next character as it is and stays in the text, and a comma or an equals sign inside quotes is text.
function parts(text: string): string[] | null {
  const out: string[] = []; let current = '', quote: string | null = null, escaped = false;
  const close = (): void => { const part = pythonTrim(current); if (part) out.push(part); current = ''; };
  for (const char of text) {
    if (!escaped && quote === null && char === ',') { close(); continue; }
    current += char;
    if (escaped) escaped = false;
    else if (char === '\\') escaped = true;
    else if (quote !== null) { if (char === quote) quote = null; }
    else if (char === '"' || char === "'") quote = char;
  }
  if (quote !== null) return null;
  close(); return out;
}
function named(part: string): [string, string] | null {
  let quote: string | null = null, escaped = false;
  for (let at = 0; at < part.length; at++) {
    const char = part[at]!;
    if (escaped) escaped = false;
    else if (char === '\\') escaped = true;
    else if (quote !== null) { if (char === quote) quote = null; }
    else if (char === '"' || char === "'") quote = char;
    else if (char === '=') { const key = pythonTrim(part.slice(0, at)); return /^[A-Za-z_][\p{L}\p{N}_]*$/u.test(key) ? [key, part.slice(at + 1)] : null; }
  }
  return null;
}
const unquoted = (value: string): string => { const text = pythonTrim(value); return text.length >= 2 && /["']/.test(text[0]!) && text.at(-1) === text[0] ? pythonTrim(text.slice(1, -1)) : text; };
/** The arguments the runner reads in a cell of one line, or null where it finds a quote that is not closed and refuses the whole workbook. */
export function readArguments(text: string): GArguments | null {
  const read = parts(text);
  if (read === null) return null;
  const args: string[] = [], keywords = Object.create(null) as Record<string, string | number>;
  for (const part of read) {
    const keyword = named(part);
    if (keyword === null) { args.push(unquoted(part)); continue; }
    const [key, value] = [keyword[0], unquoted(keyword[1])];
    if (Object.hasOwn(keywords, key)) fail('repeated_keyword', `关键字 ${key} 写了两次，执行器会拒绝整份 Excel`, `the keyword ${key} is written twice, and the executor refuses the whole workbook for it`);
    if (/^\p{Decimal_Number}+$/u.test(value)) keywords[key] = decimal(value);
    else if (/^\p{Number}+$/u.test(value)) fail('unicode_numeric', '非十进制的非 ASCII 数字关键字不属于可核验的写入子集', 'a keyword value of non-ASCII digits that are no decimal digits is not in the subset that can be written and checked');
    else keywords[key] = value;
  }
  return { args, keywords };
}
export function decodeG(cell: string | null, options: GOptions = {}): GArguments {
  let text = cell === null || cell === '' ? 'None' : cell;
  if (options.literalAssertion) return { args: [text], keywords: {} };
  if (text.includes('\n')) {
    if (!options.foldNewlines) return { args: [text], keywords: {} };
    text = pythonTrim(text).replace(/[\n\r]/g, '');
  }
  const read = readArguments(text);
  if (read === null) return fail('unclosed_quote', '有引号没有闭合，执行器会拒绝整份 Excel', 'a quote is not closed, and the executor refuses the whole workbook for it');
  const { args, keywords } = read;
  if (options.wait && (args.length !== 1 || Object.keys(keywords).length || !/^[0-9]+$/.test(args[0]) || !Number.isSafeInteger(Number(args[0])))) fail('wait_ascii', '等待只能有一个 ASCII 数字时长，不能有关键字', 'a wait takes one duration in ASCII digits and no keyword');
  return { args, keywords };
}
/** An argument as the runner reads it back: plain where that works, else in quotes; a text with a comma or a leading quote is put in quotes first. A backslash at its end takes a comma behind it along, so it matters whether it is the last one. */
function written(value: string, last: boolean, key?: string): string {
  const before = key === undefined ? '' : `${key}=`;
  const ways = [value, `"${value}"`, `'${value}'`].map((text) => before + text), ordered = /,|^["']/.test(value) ? [...ways.slice(1), ways[0]!] : ways;
  const right = ordered.find((text) => {
    let read: GArguments | null; try { read = readArguments(last ? text : `${text},x`); } catch { read = null; }
    const others = last ? 0 : 1;
    return read !== null && (key === undefined ? read.args.length === 1 + others && read.args[0] === value && Object.keys(read.keywords).length === 0
      : read.args.length === others && Object.keys(read.keywords).length === 1 && String(read.keywords[key]) === value);
  });
  if (right !== undefined) return right;
  if (value.includes('"') && value.includes("'")) fail('mixed_quotes', '值里同时有两种引号，执行器没有写法能原样读回；换一种引号，或把文字放进脚本', 'the value has both kinds of quotes, and there is no way to write it that the executor reads back as it is: use one kind of quote, or put the text into a script');
  return fail('quoted_backslash', '值里的引号或反斜杠让执行器读不回原样；换一种写法，或把文字放进脚本', 'a quote or a backslash in the value keeps the executor from reading it back as it is: write it another way, or put the text into a script');
}
const equalArguments = (a: GArguments, b: GArguments): boolean => JSON.stringify(a.args) === JSON.stringify(b.args) && JSON.stringify(Object.entries(a.keywords).sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0)) === JSON.stringify(Object.entries(b.keywords).sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0));
export function encodeG(input: GArguments, options: GOptions = {}): string {
  if (options.literalAssertion) {
    if (input.args.length !== 1 || Object.keys(input.keywords).length || !input.args[0]) fail('assertion_literal', '字面断言只收一个非空原样预期结果', 'a literal assertion takes one expected text as it stands, and it may not be empty');
    return input.args[0];
  }
  if (!input.args.length && !Object.keys(input.keywords).length) fail('empty_cell', '空 G 会传入文字 None，不能表示零个参数', 'an empty column G passes the text None, so it cannot stand for no argument');
  for (const value of input.args) {
    if (typeof value !== 'string' || !value || pythonTrim(value) !== value || value.includes('\r')) fail('positional_text', '位置参数不能为空、首尾不能有 Python 空白、不能含 CR', 'a positional argument may not be empty, may not have Python white space at its ends and may not have a CR');
  }
  let text: string;
  if (input.args.some((v) => v.includes('\n'))) {
    if (input.args.length !== 1 || Object.keys(input.keywords).length || options.foldNewlines || options.wait) fail('newline_single', '换行值只能是唯一参数，且方法不能折叠换行或等待', 'a value with a line break has to be the only argument, and the method may not fold line breaks or be a wait');
    text = input.args[0]!;
    if (parts(text) === null) fail('unclosed_quote', '有引号没有闭合，执行器会拒绝整份 Excel', 'a quote is not closed, and the executor refuses the whole workbook for it');
  } else {
    const cells: string[] = [], count = input.args.length + Object.keys(input.keywords).length, last = (): boolean => cells.length === count - 1;
    for (const value of input.args) cells.push(written(value, last()));
    for (const [key, value] of Object.entries(input.keywords).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
      if (!(options.keywordNames ?? []).includes(key) || !key || key.includes(' ') || pythonTrim(key) !== key || /[\r\n=,"']/.test(key)) fail('keyword_name', '关键字名不是签名允许的非仅位置参数名，或含不可编码的字符', 'the name of the keyword is no parameter that the signature takes by its name, or it has a character that cannot be written');
      if (typeof value === 'number') { if (!Number.isSafeInteger(value) || value < 0) fail('keyword_integer', '整数关键字必须是安全非负整数', 'the integer of a keyword has to be a safe integer from 0'); }
      else if (typeof value !== 'string' || pythonTrim(value) !== value || /[\r\n]/.test(value)) fail('keyword_text', '文字关键字不能有首尾空白或换行', 'the text of a keyword may not have blanks at its ends or a line break');
      else if (/^\p{Number}+$/u.test(value)) fail('keyword_numeric_text', '全数字文字会被转成整数，非 ASCII 数字文字也不能写', 'a text of digits only is turned into an integer, and a text of non-ASCII digits cannot be written either');
      cells.push(typeof value === 'number' ? `${key}=${value}` : written(value, last(), key));
    }
    text = cells.join(',');
  }
  const back = decodeG(text, options);
  if (!equalArguments(input, back)) fail('roundtrip', '编码后按运行器读法不能逐值原样回来', 'the written cell, read the way the executor reads it, does not give every value back as it is');
  return text;
}
