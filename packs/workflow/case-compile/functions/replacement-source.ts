import { addressKey, addressValue } from './manifest.ts';
import { compileGrammar, commandIdentity } from './generated/skills/command-tools/command-check/grammar.ts';
import { readCommandPolicy } from './generated/skills/command-tools/command-check/command-policy.ts';
import { commandDefinitions } from './command-obligations.ts';
import { identityOf } from './typed-contract.ts';
import { isRecord } from './text.ts';
import { refusalEnglish, PLAN_DATA, refusalText, shownValue } from './refusal-form.ts';
import type { Refusal } from './generated/skills/command-tools/command-check/grammar.ts';

export function isDocumentationAddress(text: string): boolean {
  const v4 = addressValue('ipv4', text);
  if (v4 !== null) return [0xc0000200n, 0xc6336400n, 0xcb007100n].some((base) => v4 >> 8n === base >> 8n);
  const v6 = addressValue('ipv6', text);
  return v6 !== null && v6 >> 96n === 0x20010db8n;
}

/** The author's addresses the recomposition licensed for rebinding (decision 228, SyntheticReference's rebindable literal): the
 * original_literal of a seat_address binding that reads as an IP address and stands, whole, in the author's text of this case. */
export function licensedAddressTexts(record: unknown, caseTexts: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  const actions = isRecord(record) && isRecord(record.test_inputs) && Array.isArray(record.test_inputs.actions) ? record.test_inputs.actions : [];
  for (const action of actions) for (const binding of isRecord(action) && Array.isArray(action.parameter_bindings) ? action.parameter_bindings : []) {
    if (!isRecord(binding) || binding.kind !== 'seat_address' || typeof binding.original_literal !== 'string') continue;
    const literal = binding.original_literal.trim(), key = addressKey(literal);
    if (!key || out.has(key)) continue;
    const escaped = literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Whole: not part of a longer address. An IPv4 address may be followed by a port or end a sentence; an IPv6 one is bounded by non-hex.
    const whole = new RegExp(key.startsWith('ipv6') ? `(?<![0-9A-Fa-f:])${escaped}(?![0-9A-Fa-f:])` : `(?<![0-9.])${escaped}(?!\\.?[0-9])`);
    if (caseTexts.some((text) => whole.test(text))) out.set(key, literal);
  }
  return out;
}

export interface RecordPlace {
  how: 'command' | 'sentence';
  at: string;
  atom?: string;
  label?: string;
  text: string;
  fixed?: string;
}

function token(address: string): RegExp {
  const v6 = address.includes(':'), escaped = address.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return v6 ? new RegExp(`(?<![0-9A-Fa-f:])${escaped}(?![0-9A-Fa-f:])`, 'gi') : new RegExp(`(?<![0-9A-Za-z.])${escaped}(?![0-9A-Za-z]|\\.[0-9])`, 'g');
}
const AROUND = 40;
function excerpt(text: string, index: number, length: number): string {
  const start = Math.max(0, index - AROUND), end = Math.min(text.length, index + length + AROUND);
  return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
}

export function recordPlaces(record: unknown, catalog: unknown, source: string, bed: string): RecordPlace[] {
  const key = addressKey(source);
  if (key === null || !isRecord(record)) return [];
  const actions = isRecord(record.test_inputs) && Array.isArray(record.test_inputs.actions) ? record.test_inputs.actions : [];
  const places: RecordPlace[] = [];
  let grammar: ReturnType<typeof compileGrammar> | undefined;
  const lexer = readCommandPolicy(isRecord(catalog) ? catalog.policy : undefined)?.lexer;
  const grammarOptions = lexer ? { lexer } : undefined;
  for (const [i, action] of actions.entries()) {
    const row = isRecord(action) && isRecord(action.adaptation) ? action.adaptation : null;
    if (!row || !Array.isArray(row.commands)) continue;
    for (const [j, line] of row.commands.entries()) {
      if (typeof line !== 'string') continue;
      grammar ??= compileGrammar(commandDefinitions(catalog));
      const identity = identityOf(commandIdentity(grammar, line, grammarOptions), lexer);
      const hit = identity?.parameters.find((p) => p.parsed.kind === 'address' && (p.parsed.value.kind === 'ipv4' || p.parsed.value.kind === 'ipv6') && addressKey(String(p.parsed.value.value)) === key);
      if (!hit) continue;
      const fixed = addressKey(bed) === null ? line : line.replace(token(hit.raw), bed);
      const atom = typeof action.atom_id === 'string' ? action.atom_id : undefined;
      places.push({ how: 'command', at: `/test_inputs/actions/${i}/adaptation/commands/${j}`, ...(atom ? { atom } : {}), text: line, ...(fixed !== line ? { fixed } : {}) });
    }
  }
  const sentences: Array<{ at: string; label: string; text: string }> = [];
  for (const [k, row] of (Array.isArray(record.open_issues) ? record.open_issues : []).entries())
    if (isRecord(row)) for (const field of ['missing', 'next_action']) if (typeof row[field] === 'string') sentences.push({ at: `/open_issues/${k}/${field}`, label: `open_issues 第 ${k + 1} 条`, text: row[field] });
  for (const [i, action] of actions.entries()) {
    if (!isRecord(action) || !Array.isArray(action.parameter_bindings)) continue;
    for (const [k, row] of action.parameter_bindings.entries())
      if (isRecord(row) && typeof row.value === 'string') sentences.push({ at: `/test_inputs/actions/${i}/parameter_bindings/${k}/value`, label: `参数绑定第 ${k + 1} 条${typeof row.slot === 'string' ? `（${row.slot}）` : ''}`, text: row.value });
  }
  const states = Array.isArray(record.preconditions) ? record.preconditions : [];
  for (const [k, row] of states.entries()) {
    if (!isRecord(row)) continue;
    const parts = Array.isArray(row.parts) ? row.parts.map((part, index) => ({ row: part, path: `/preconditions/${k}/parts/${index}` })) : [{ row, path: `/preconditions/${k}` }];
    for (const part of parts) if (isRecord(part.row) && Array.isArray(part.row.source_refs)) {
      for (const [m, text] of part.row.source_refs.entries()) if (typeof text === 'string') sentences.push({ at: `${part.path}/source_refs/${m}`, label: `${typeof part.row.atom_id === 'string' ? part.row.atom_id : `第 ${k + 1} 条`} 的预置条件`, text });
    }
  }
  const written = token(source.trim());
  for (const sentence of sentences) {
    written.lastIndex = 0;
    const found = written.exec(sentence.text);
    if (found) places.push({ how: 'sentence', at: sentence.at, label: sentence.label, text: excerpt(sentence.text, found.index, found[0].length) });
  }
  return places;
}

interface ReplacementInput { replacement: { case: string; bed: string }; index: number; allowed: readonly string[]; record: unknown; catalog: unknown; place?: string }
export const replacementSourceText = (input: ReplacementInput): string => replacementSourceRefusal(input).message;
/** message is for the people who read the Hub, english for the model that writes the plan. */
export function replacementSourceRefusal(input: ReplacementInput): Refusal {
  const { replacement, index, allowed } = input, source = replacement.case, bed = replacement.bed;
  const places = recordPlaces(input.record, input.catalog, source, bed);
  const commands = places.filter((place) => place.how === 'command'), sentences = places.filter((place) => place.how === 'sentence');
  const documentation = isDocumentationAddress(source);
  const also = [`替换表由程序按地址绑定的 author_case_literal 写，只收锁定命令树从作者原文命令里解析出的地址参数（这里解析出 ${allowed.length} 个），不按外形从散文里找地址`];
  const more = [`The program writes the replacements from author_case_literal of the address bindings, and takes only the address parameters that the locked command tree reads in the author's own commands (${allowed.length} here); it looks for no address in prose by its form`];
  if (commands.length) {
    const shown = commands.slice(0, 2).map((place) => `作者动作 ${place.atom ?? '（记录没标）'} 的改写命令“${place.text}”（${place.at}）`);
    also.push(`${source} 出自重组记录：${shown.join('；')}${commands.length > 2 ? `；另有 ${commands.length - 2} 处` : ''}${documentation ? '；重组按规则在命令语法必填 IP 而原句没定值时写文档保留地址占位，待脚本编写按测试环境替换' : ''}`);
    more.push(`${source} comes from the recomposition record: ${commands.slice(0, 2).map((place) => `the rewritten command "${place.text}" (${place.at}) of ${place.atom ? `the author's action ${place.atom}` : 'an action that the record does not name'}`).join('; ')}${commands.length > 2 ? `; and ${commands.length - 2} more` : ''}${documentation ? '. By rule the recomposition writes an address reserved for documentation where the syntax needs an IP address and the sentence gives none, and leaves it to the writing of the script to replace it by one of the test environment' : ''}`);
  }
  if (sentences.length) {
    const place = sentences[0]!;
    also.push(commands.length ? `重组记录的文字里也写了它：${place.label}（${place.at}）写着“${place.text}”` : `${source} 出自重组记录：${place.label}（${place.at}）写着“${place.text}”，只在文字里，不在任何改写命令里`);
    more.push(commands.length ? `The text of the recomposition record has it too: ${place.at} says "${place.text}"` : `${source} comes from the recomposition record: ${place.at} says "${place.text}"; it stands only in this text and in no rewritten command`);
  }
  // The way out of a draft: the address itself never goes into a command there, that is refused (forbidden_bed_literal).
  const shown = commands[0]?.fixed;
  const next = `从写着 ${source} 的那条地址绑定里去掉 author_case_literal；命令照旧写 \${addr:<key>}，程序把它换成 ${addressKey(bed) === null ? '测试环境的地址' : bed}${shown === undefined ? '' : `（该改写命令在计划里就是“${shown}”）`}；author_case_literal 只写作者原文命令里的地址（上面“允许”里的），没有就不写`;
  const same = { place: input.place ?? `${PLAN_DATA}/replacements/${index}`, seen: shownValue({ case: source, bed }), allowed };
  return {
    message: refusalText({ ...same, also, next,
      what: `替换的来源 ${source} 不是作者命令里的地址${places.length ? `，是重组记录里${documentation ? '暂用的文档保留地址' : '写到的地址'}` : ''}`,
    }),
    english: refusalEnglish({ ...same, also: more,
      what: `the source ${source} of a replacement is not an address in a command of the author${places.length ? `; it is an address ${documentation ? 'reserved for documentation that the recomposition record uses for the time being' : 'that the recomposition record writes'}` : ''}`,
      next: `take author_case_literal out of the address binding that has ${source}; the command keeps \${addr:<key>}, and the program puts ${addressKey(bed) === null ? 'an address of the test environment' : bed} there${shown === undefined ? '' : ` (in the plan this rewritten command is then "${shown}")`}; author_case_literal holds only an address of the author's own commands (one of the allowed above) and is left out where there is none`,
    }),
  };
}
