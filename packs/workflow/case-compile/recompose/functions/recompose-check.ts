// Structural obligations and declaration equality only. Core quote@1 separately verifies every original fragment.
import T from '../tables/recompose-format.json' with { type: 'json' };
import { canonicalJson } from './canonical-json.ts';
import { authorityOf, reviewedAtom, acceptedPair, object } from './recompose-evidence.ts';
import { compileGrammar, commandIdentity, commandTokens, parseCommandState, type CommandDefinition, type CommandGrammar, type CommandGrammarOptions, type CommandLexer } from './generated/skills/command-tools/command-check/grammar.ts';
import type { AuthorAtom } from './generated/skills/mindmap-format/case-structure/index.ts';
import SHAPE from '../tables/recompose-record.schema.json' with { type: 'json' };
import { authorTexts, branchLinesOf, branchNotesOf, conditionsOf, type BranchCondition } from './branch-notes.ts';
import { citesContext, claimFault, unnamedSegment, validContext, validParts } from './execution-context.ts';
import { readCommandPolicy } from './generated/skills/command-tools/command-check/command-policy.ts';
import { schema } from './schema.ts';
import { quotedIn, sameWords } from './specification-quote.ts';
import { opened, type BothTexts } from './text.ts';
import CODES from '../tables/recompose-codes.json' with { type: 'json' };
const text = (v: any) => typeof v === 'string' && v.length > 0;
const exitOk = (v: any) => object(v) && ['action', 'object', 'owner', 'due'].every(k => text(v[k]));
const issueOk = (v: any) => object(v) && ['missing', 'next_action', 'audience', 'due'].every(k => text(v[k]));
const isRfc3849 = (v: unknown): boolean => typeof v === 'string' && /(?:^|[\s"'\[])2001:0{0,3}db8(?::|\/|\]|\s|$)/i.test(v.trim());
/** A documentation address that stands in none of the texts of the author: one of his own stays in his command as he wrote it. */
const placeholderAddress = (line: string, written: readonly string[]): boolean => isRfc3849(line) &&
    (line.match(/2001:0{0,3}db8[0-9a-f:]*/gi) ?? []).some(address => !written.some(text => text.toLowerCase().includes(address.toLowerCase())));
type CommandToken = { value: string; quoted: boolean; raw: string };
type AdaptedCommandDiagnosis =
    | { kind: 'ok' }
    | { kind: 'unknown'; missing: string; english: string; owner: string }
    | {
        kind: 'syntax';
        reasonKind: 'lexical_error' | 'template_placeholder' | 'signature_mismatch' | 'unknown_command_head';
        matchedPath: string | null;
        placeholder?: string;
        failedTokenIndex?: number;
        failedToken?: string;
        expectedTypes?: string[];
        why: string;
        english: string;
    };
function templatePlaceholderToken(tokens: readonly CommandToken[]): { index: number; raw: string } | undefined {
    for (let i = 0; i < tokens.length; i++) {
        const { value, quoted, raw } = tokens[i];
        const trimmed = value.trim();
        if (quoted) {
            if (/^<(?:arg\d+:[^>\s/]+|[\u4e00-\u9fffA-Za-z_][\u4e00-\u9fffA-Za-z0-9_.:|-]*)>$/.test(trimmed))
                return { index: i, raw };
            continue;
        }
        if (/^<[^>]+>$/.test(value) || /<arg\d+:/i.test(value))
            return { index: i, raw };
        const strippedIpv6 = value.replace(/\[[0-9a-fA-F:]+\]/g, '');
        if (value === '[' || value === ']' || value === '...' || strippedIpv6.startsWith('[') || strippedIpv6.endsWith(']'))
            return { index: i, raw };
    }
    return undefined;
}
function describeParamType(param: any): BothTexts {
    const t = typeof param?.type === 'string' && param.type ? param.type : null;
    if (t === null)
        return { message: '签名声明的类型', english: 'the type the signature declares' };
    if (t === 'keyword') {
        const kw = param.keyword ?? param.name;
        return kw ? { message: `关键字“${kw}”`, english: `the keyword ${JSON.stringify(kw)}` } : { message: '关键字', english: 'a keyword' };
    }
    if (t === 'enum' && Array.isArray(param.values) && param.values.length > 0)
        return { message: `枚举值（${param.values.join('|')}）`, english: `one of ${param.values.join('|')}` };
    if ((t === 'int' || t === 'port') && (param.minimum !== undefined || param.maximum !== undefined)) {
        const min = param.minimum !== undefined ? String(param.minimum) : '-∞';
        const max = param.maximum !== undefined ? String(param.maximum) : '+∞';
        return { message: `${t}（范围 ${min}..${max}）`, english: `${t} from ${min} to ${max}` };
    }
    if (t === 'string' && (param.minLength !== undefined || param.maxLength !== undefined)) {
        const min = param.minLength !== undefined ? String(param.minLength) : '0';
        const max = param.maxLength !== undefined ? String(param.maxLength) : '+∞';
        return { message: `string（长度 ${min}..${max}）`, english: `string of ${min} to ${max} characters` };
    }
    return { message: t, english: t };
}
function argParamMatch(param: any, value: string): boolean {
    if (param?.unchecked_constraints?.length)
        return false;
    const len = [...value].length;
    if (param?.minLength !== undefined && len < param.minLength || param?.maxLength !== undefined && len > param.maxLength)
        return false;
    switch (param?.type) {
        case 'string':
            return true;
        case 'keyword':
            return value === (param.keyword ?? param.name);
        case 'enum':
            return Array.isArray(param.values) && param.values.includes(value);
        case 'int':
        case 'port': {
            if (!/^-?\d+$/.test(value))
                return false;
            const n = Number(value);
            return Number.isSafeInteger(n) && (param.minimum === undefined || n >= param.minimum) && (param.maximum === undefined || n <= param.maximum) && (param.type !== 'port' || n >= 0 && n <= 65535);
        }
        case 'ipv4': {
            const parts = value.split('.');
            return parts.length === 4 && parts.every(p => /^\d{1,3}$/.test(p) && (p === '0' || !p.startsWith('0')) && Number(p) <= 255);
        }
        case 'mask': {
            const parts = value.split('.');
            if (!(parts.length === 4 && parts.every(p => /^\d{1,3}$/.test(p) && (p === '0' || !p.startsWith('0')) && Number(p) <= 255)))
                return false;
            const bits = parts.map(p => Number(p).toString(2).padStart(8, '0')).join('');
            let zero = false;
            for (const bit of bits) {
                if (bit === '0')
                    zero = true;
                else if (zero)
                    return false;
            }
            return true;
        }
        case 'ipv6': {
            if (!value.includes(':') || value.includes('%') || value.includes(':::'))
                return false;
            const split = value.split('::');
            if (split.length > 2)
                return false;
            const parts = value.split(':');
            let count = 0;
            for (let i = 0; i < parts.length; i++) {
                const part = parts[i];
                if (!part)
                    continue;
                if (part.includes('.')) {
                    const v4 = part.split('.');
                    if (i !== parts.length - 1 || !(v4.length === 4 && v4.every(p => /^\d{1,3}$/.test(p) && (p === '0' || !p.startsWith('0')) && Number(p) <= 255)))
                        return false;
                    count += 2;
                }
                else {
                    if (part.length > 4 || !/^[0-9a-fA-F]+$/.test(part))
                        return false;
                    count++;
                }
            }
            return split.length === 2 ? count < 8 : count === 8 && !value.startsWith(':') && !value.endsWith(':');
        }
        case 'hostname':
        case 'ip_or_hostname':
            return value.length > 0 && value.length <= 253;
        default:
            return true;
    }
}
function diagnoseSignatureMismatch(
    atomId: string,
    cmdIdx: number,
    line: string,
    matchedPath: string,
    signatures: readonly any[] | undefined,
    tokens: readonly CommandToken[],
    matchedWordCount: number,
): Extract<AdaptedCommandDiagnosis, { kind: 'syntax' }> {
    const args = tokens.slice(matchedWordCount);
    let bestT = 0;
    // What a position takes, by its Chinese words, with the English of each.
    const expectedAtT = new Map<number, Map<string, string>>();
    const requiredAfterT = new Map<string, string>();
    const addRequired = (param: any) => { const told = describeParamType(param); requiredAfterT.set(told.message, told.english); };
    const addExpected = (t: number, told: BothTexts) => {
        const known = expectedAtT.get(t) ?? new Map<string, string>();
        expectedAtT.set(t, known.set(told.message, told.english));
    };
    for (const sig of signatures ?? []) {
        const params: any[] = Array.isArray(sig?.params) ? sig.params : [];
        const visited = new Set<string>();
        const walk = (p: number, t: number): void => {
            const key = `${p}:${t}`;
            if (visited.has(key))
                return;
            visited.add(key);
            if (t > bestT)
                bestT = t;
            if (t === args.length) {
                for (let k = p; k < params.length; k++) {
                    addRequired(params[k]);
                    if (params[k]?.optional !== true)
                        break;
                }
                return;
            }
            if (p < params.length) {
                if (argParamMatch(params[p], args[t].value))
                    walk(p + 1, t + 1);
                else
                    addExpected(t, describeParamType(params[p]));
                if (params[p]?.optional === true)
                    walk(p + 1, t);
            }
        };
        walk(0, 0);
    }
    const command = `the command ${cmdIdx + 1} of the adaptation of ${atomId}, ${JSON.stringify(line)},`;
    if (bestT >= args.length) {
        const failIdx = tokens.length - 1;
        const failTok = tokens[failIdx]?.raw ?? line;
        const expectedTypes = [...requiredAfterT.keys()];
        const expectedClause = expectedTypes.length ? `，该位置要求 ${expectedTypes.join(' / ')}` : '';
        return {
            kind: 'syntax',
            reasonKind: 'signature_mismatch',
            matchedPath,
            failedTokenIndex: failIdx,
            failedToken: failTok,
            ...(expectedTypes.length ? { expectedTypes } : {}),
            why: `改写 ${atomId} 的第 ${cmdIdx + 1} 条命令“${line}”在已匹配命令 ${matchedPath} 后缺少必需参数（止于“${failTok}”）${expectedClause}（见已匹配命令 ${matchedPath} 的签名）`,
            english: `${command} is ${matchedPath} without an argument that its signature requires: it ends at ${JSON.stringify(failTok)}${requiredAfterT.size ? `, and the next position takes ${[...requiredAfterT.values()].join(' or ')}` : ''}`,
        };
    }
    const failIdx = matchedWordCount + bestT;
    const failTok = tokens[failIdx]?.raw ?? line;
    const taken = expectedAtT.get(bestT) ?? new Map<string, string>();
    const expectedTypes = [...taken.keys()];
    const requirementText = expectedTypes.length ? `该位置要求 ${expectedTypes.join(' / ')}` : '该位置不接受多余参数';
    return {
        kind: 'syntax',
        reasonKind: 'signature_mismatch',
        matchedPath,
        failedTokenIndex: failIdx,
        failedToken: failTok,
        ...(expectedTypes.length ? { expectedTypes } : {}),
        why: `改写 ${atomId} 的第 ${cmdIdx + 1} 条命令“${line}”在已匹配命令 ${matchedPath} 后参数或数量不合法（词元 #${failIdx}：“${failTok}”），${requirementText}（见已匹配命令 ${matchedPath} 的签名）`,
        english: `${command} is ${matchedPath} with an argument that its signature does not take: the token ${failIdx} (from 0) is ${JSON.stringify(failTok)}, and ${taken.size ? `that position takes ${[...taken.values()].join(' or ')}` : 'nothing more is taken there'}`,
    };
}
const RECORD_FIX: BothTexts = { message: '由模型改正重组记录后重新提交', english: 'Correct the record' };
const NO_IDENTITY: BothTexts = { message: '改写后的命令没有锁定目录的完整语法身份', english: 'the locked command tree does not say which command the adapted line is' };
const NOT_READ: BothTexts = { message: '锁定目录范围未完整', english: 'the locked command tree was not read completely for the commands of this record' };
function diagnoseAdaptedCommand(grammar: CommandGrammar, entriesCount: number, catalogComplete: boolean, atomId: string, cmdIdx: number, line: string, options?: CommandGrammarOptions): AdaptedCommandDiagnosis {
    if (entriesCount === 0)
        return { kind: 'unknown', missing: NO_IDENTITY.message, english: catalogComplete ? 'the record names no command that the locked command tree has' : NOT_READ.english, owner: '产品包作者' };
    const tokens = commandTokens(line, options?.lexer);
    const state = parseCommandState(grammar, line, options);
    const where = `the command ${cmdIdx + 1} of the adaptation of ${atomId}, ${JSON.stringify(line)}`;
    if (!tokens?.length)
        return { kind: 'syntax', reasonKind: 'lexical_error', matchedPath: null, failedTokenIndex: 0, failedToken: line, why: `改写 ${atomId} 的第 ${cmdIdx + 1} 条命令“${line}”${state.lexer_refusal ? '：' + state.lexer_refusal : `词法不完整或含非法字符（词元 #0：“${line}”）`}`, english: `${where}: ${state.lexer_refusal ? state.english ?? state.lexer_refusal : 'the line cannot be split into tokens: a quote is left open, or a character is not allowed'}` };
    let node = grammar.root, matchedPath: string | null = null, matchedNode: typeof node | null = null, matchedWordCount = 0, walkAt = 0;
    while (walkAt < tokens.length && !tokens[walkAt].quoted) {
        const next = node.children.get(tokens[walkAt].value);
        if (!next)
            break;
        node = next;
        walkAt++;
        if (node.path !== null) {
            matchedPath = node.path;
            matchedNode = node;
            matchedWordCount = walkAt;
        }
    }
    const placeholder = templatePlaceholderToken(tokens);
    if (placeholder)
        return { kind: 'syntax', reasonKind: 'template_placeholder', matchedPath, placeholder: placeholder.raw, failedTokenIndex: placeholder.index, failedToken: placeholder.raw, why: `改写 ${atomId} 的第 ${cmdIdx + 1} 条命令“${line}”含未替换占位符 ${placeholder.raw}${matchedPath ? `（已匹配命令前缀 ${matchedPath}）` : ''}`, english: `${where}, still has the placeholder ${placeholder.raw} of the manual${matchedPath ? `; the words before it are ${matchedPath}` : ''}` };
    if (state.lexer_refusal)
        return { kind: 'syntax', reasonKind: 'lexical_error', matchedPath, why: `改写 ${atomId} 的第 ${cmdIdx + 1} 条命令“${line}”：${state.lexer_refusal}`, english: `${where}: ${state.english ?? state.lexer_refusal}` };
    if (state.status === 'parameters_unchecked')
        return { kind: 'unknown', missing: state.missing ?? NO_IDENTITY.message, english: state.english ?? NO_IDENTITY.english, owner: '产品包作者' };
    if (state.status === 'not_command') {
        if (matchedPath !== null)
            return diagnoseSignatureMismatch(atomId, cmdIdx, line, matchedPath, matchedNode?.signatures, tokens, matchedWordCount);
        if (!catalogComplete)
            return { kind: 'unknown', missing: NO_IDENTITY.message, english: NO_IDENTITY.english, owner: '产品包作者' };
        const failIdx = walkAt < tokens.length ? walkAt : 0;
        const failTok = tokens[failIdx]?.raw ?? line;
        return { kind: 'syntax', reasonKind: 'unknown_command_head', matchedPath: null, failedTokenIndex: failIdx, failedToken: failTok, why: `改写 ${atomId} 的第 ${cmdIdx + 1} 条命令“${line}”未命中锁定目录的已知命令前缀（词元 #${failIdx}：“${failTok}”）`, english: `${where}, begins with no command of the locked command tree: the token ${failIdx} (from 0) is ${JSON.stringify(failTok)}` };
    }
    return { kind: 'ok' };
}
// The author declaration wins. A model's context only contributes when its path
// quote and atom binding have the same evidence required by the record check.
function segmentScopeOf(fields: any, record: any, atomId: string): boolean | undefined {
    let contexts: Array<{ segment: unknown }>;
    if (fields.execution_context !== undefined) {
        const declared = fields.execution_context;
        if (validContext(declared)) contexts = [declared];
        else if (validParts(declared)) contexts = declared.filter(part => part.atom_id === atomId);
        else return undefined;
    } else if (record.execution_parts !== undefined) {
        const parts = record.execution_parts.filter((part: any) => part.atom_id === atomId);
        if (record.execution_context !== undefined || parts.some((part: any) => part.identity === undefined || !citesContext(fields.path, part)))
            return undefined;
        contexts = parts;
    } else if (record.execution_context !== undefined) {
        const claim = record.execution_context;
        if (claim.identity === undefined || !citesContext(fields.path, claim)) return undefined;
        contexts = [claim];
    } else return undefined;
    const scopes = new Set(contexts.map(({ segment }) => segment === null ? false : typeof segment === 'string' || unnamedSegment(segment) ? true : undefined));
    return scopes.size === 1 ? [...scopes][0] : undefined;
}

function readScopedCommand(grammar: CommandGrammar, line: string, lexer: CommandLexer | undefined, segmentScope: boolean | undefined) {
    const read = (options?: CommandGrammarOptions) => ({
        options,
        state: parseCommandState(grammar, line, options),
        identity: commandIdentity(grammar, line, options),
    });
    if (!lexer) return read();
    if (segmentScope !== undefined) return read({ lexer, segmentScope });
    // An undeclared execution scope is harmless only if both product lexical
    // scopes give precisely the same command conclusion and typed identity.
    const global = read({ lexer, segmentScope: false }), segment = read({ lexer, segmentScope: true });
    return global.state.status === segment.state.status && global.state.path === segment.state.path &&
        Boolean(global.state.lexer_refusal) === Boolean(segment.state.lexer_refusal) &&
        canonicalJson(global.identity) === canonicalJson(segment.identity) ? global : undefined;
}

/** What to do about each code, for the recomposer; people read it in tables/recompose-codes.json. */
const FIX_IN_ENGLISH: Readonly<Record<string, string>> = {
    quote_not_verbatim: 'Quote the original as it stands, with its reference; the text of the author is not changed',
    missing_without_exit: 'Say in a row of open_issues which fact is missing',
    candidate_signed: 'Name a normative source that the product pack declares, or record the point as underdetermined',
    prerequisite_as_conflict: 'Record it as missing_prerequisite; the writer of the plan supplies it',
    unmarked_load_bearing: 'Mark it as load_bearing and give the condition under which it is equivalent; an adaptation that is not marked has no effect',
    bound_to_bed: 'What belongs to a test environment comes in when the plan is written',
    atom_dropped: 'Put back what is missing',
    command_syntax: 'Write a complete command of the locked command tree',
};
/** A value of the record, and a list of names, as a refusal shows them. */
const shown = (value: unknown): string => JSON.stringify(value) ?? 'missing';
const listed = (names: readonly unknown[]): string => names.length ? names.join(', ') : 'none';
export function recomposeOut(verdict: string, statement: string, extra: any = {}) { return { verdict, statement, grounds: [], tier: 'blocking', ...extra }; }
// Validate the flattened views independently of the submitter. A grouped record
// must carry the strictest prerequisite intact, and every part is checked below.
function matchesPrerequisite(row: any): boolean {
    const { parts, ...header } = row;
    if (!row.atom_id || parts.some((p: any) => p.atom_id !== row.atom_id || !p.adjudication_state)) return false;
    const rank = (p: any) => {
        const position = ['settled', 'missing_prerequisite', 'underdetermined', 'conflict'].indexOf(p.adjudication_state);
        return position * 2 + Number(p.status !== 'declared');
    };
    const strongest = parts.reduce((best: any, p: any) => rank(p) > rank(best) ? p : best);
    return canonicalJson(header) === canonicalJson(strongest);
}

/** The kinds of an adaptation, the one that changes the least of what the author wrote first. The adaptation of a step has the greatest of its parts, which keep their own. */
const ACTION_WEIGHT = ['equivalent_form', 'structural_completion', 'parameter_change'];
export const heaviestAction = (parts: readonly { action?: unknown }[]): unknown => parts.map(part => part.action).reduce((most, one) => ACTION_WEIGHT.indexOf(String(one)) > ACTION_WEIGHT.indexOf(String(most)) ? one : most);
// Compare each projection with the actual part boundaries, including repeats.
// A command validated in another part cannot replace an earlier command.
function matchesAdaptation(ad: any): boolean {
    const { parts } = ad;
    if (ad.action !== heaviestAction(parts) || parts.some((part: any) => part.source_of_value !== ad.source_of_value || part.authority !== ad.authority)) return false;
    if (ad.load_bearing !== parts.some((p: any) => p.load_bearing)) return false;
    for (const key of ['commands', 'command_refs', 'equivalence_refs', 'changes', 'conditions']) {
        if (parts.some((p: any) => key in p) !== (key in ad)) return false;
        if (!(key in ad)) continue;
        let i = 0;
        for (const part of parts) for (const value of part[key] ?? []) {
            if (i === ad[key].length || canonicalJson(ad[key][i++]) !== canonicalJson(value)) return false;
        }
        if (i !== ad[key].length) return false;
    }
    for (const key of ['adapted_text', 'equivalence_reason']) {
        const values = parts.filter((p: any) => key in p).map((p: any) => p[key]);
        if (ad[key] !== (values.length ? values.join('\n') : undefined)) return false;
    }
    return true;
}

/** Whether words stand in a text, by the rule that every quote of a source goes by in this pack: how a line is broken and the marks of the markup are left out. */
const standsIn = (whole: string, words: string): boolean => quotedIn(whole, words) !== null;
/** The specifications of a run are the documents bound to its slot evidence. A mind map is the text of the author wherever it is bound. */
const specificationsOf = (ctx: any): string[] => (Array.isArray(ctx.groups) ? ctx.groups : []).flatMap((group: any) => group?.kind === 'recompose-scope@1' && Array.isArray(group.inputs) ? group.inputs : [])
    .filter((bound: any) => bound?.slot === 'evidence' && bound.parser !== 'kityminder@1' && typeof bound.sha256 === 'string').map((bound: any) => 'src:' + bound.sha256);

export function checkRecomposition(input: any): any[] {
    const s = input.subject ?? {}, fields = s.fields ?? {}, record = s.data, ctx = s.context ?? {}, atoms: AuthorAtom[] = fields.atoms ?? [], out: any[] = [];
    // Each statement has two readers: the Hub shows the Chinese one to people, and data.english says the same to the recomposer, whose self-check runs this too.
    const inconc = (missing: string, english: string, owner = '重组模型与产品包作者', at = '/record', next?: BothTexts) => { const full = missing + '；等待' + owner + '在重新提交之前补事实并重产' + (next ? '。下一步' + next.message : ''); out.push(recomposeOut('inconc', full, { reason: 'missing_input', missing: full, pointer: at, data: { missing_fact: missing, next_action: next?.message ?? '补事实并重产', owner, due: '重新提交之前', english: english + (next ? '. ' + next.english : '') } })); };
    const bad = (key: string, why: string, english: string, at: any = '/record', data: any = {}, next: string = FIX_IN_ENGLISH[key] ?? 'Correct the record to the shape its schema declares') => { if (typeof at !== 'string') {
        data = { ...at, ...data };
        at = '/record';
    } const row = CODES.violations.find(r => r.code === 'recompose.' + key); out.push(recomposeOut('fail', why + '；' + (row?.fix ?? '重组者按声明形状修正后重新提交'), { ...(row ? { code: row.code } : {}), pointer: at, ...(data.conditional_on_judgment ? { judgment_sources: ['/record/0'] } : {}), data: { ...data, missing_fact: why, next_action: row?.fix ?? '重组者修正后重新提交', owner: data.owner ?? '重组者/产品包作者', due: '重新提交之前', english: next ? english + '. ' + next : english } })); };
    if (!object(record)) {
        inconc('缺独立 recompose-record@2 产物', 'there is no recompose-record@2 of this case', '重组模型');
        return out;
    }
    const physical = (v: any, inBinding = false): boolean => Array.isArray(v) ? v.some(x => physical(x, inBinding)) : object(v) ? Object.entries(v).some(([k, x]) => {
        if (k === 'parameter_bindings') return Array.isArray(x) && x.some(row => physical(row, true));
        if (inBinding && k === 'seat' && v.kind === 'seat_address') return false;
        return T.bed_fields.includes(k) || physical(x, false);
    }) : false;
    if (physical(record))
        bad('bound_to_bed', '重组产物出现物理目标字段或具体测试环境的事实', `the record names a physical target or a fact of one test bed (${T.bed_fields.join(', ')})`);
    const trace = record.traceability ?? {}, gov = Array.isArray(trace.governing_sources) ? trace.governing_sources : [], candidates = Array.isArray(trace.candidates) ? trace.candidates : [];
    for (const c of candidates)
        if (c.signing_authority !== false)
            bad('candidate_signed', '候选没有签发权，必须显式 false', `signing_authority of the candidate ${shown(c.ref)} is ${shown(c.signing_authority)}; allowed: false`);
    if (!schema(SHAPE).safeParse(record).success) {
        bad('', '重组产物不符合声明的完整形状', 'the record does not have the shape of recompose-record@2');
        return out;
    }
    const specifications = specificationsOf(ctx), written = authorTexts(fields);
    for (const [i, u] of (record.open_issues ?? []).entries()) {
        const row = `未决项第 ${i + 1} 行`, at = (key: string) => `/record/open_issues/${i}/${key}`, is = (key: string, value: unknown = u[key]) => `open_issues[${i}].${key} is ${JSON.stringify(value) ?? 'absent'}`;
        for (const key of ['missing', 'next_action', 'audience', 'due'])
            if (!text(u[key])) bad('missing_without_exit', `${row}没有写 ${key}`, `${is(key)}; it takes a text`, at(key), {}, '');
        if (u.source_ref !== undefined || u.quote !== undefined) {
            const source = (s.evidence ?? []).find((e: any) => e.reference === u.source_ref && e.resolved === true && e.role === 'expected' && typeof e.text === 'string');
            const absent = ['source_ref', 'quote'].find(key => !text(u[key]));
            if (absent)
                bad('quote_not_verbatim', `${row}引用规格书时缺 ${absent}`, `${is(absent)}; source_ref and quote stand together: the reference of a specification and a sentence of it`, at(absent));
            else if (!specifications.includes(u.source_ref))
                bad('quote_not_verbatim', `${row}的 source_ref 不是绑定到本次运行的规格书`, `${is('source_ref')}; allowed: ${specifications.length ? specifications.join(', ') : 'a specification that is bound to this run, and it has none: leave out source_ref, quote and specification_unsupported'}. The mind map, its title included, is the text of the author and no specification`, at('source_ref'));
            else if (!source)
                inconc(`没有读到${row}引用的规格书`, `the text of ${u.source_ref} could not be read, so open_issues[${i}].quote is not compared with it`, '来源维护者', at('source_ref'));
            else if (!standsIn(source.text, u.quote))
                bad('quote_not_verbatim', `${row}的 quote 不在它引用的规格书里`, `${is('quote')}, and these words do not stand in ${u.source_ref}`, at('quote'));
        }
        for (const [k, words] of (u.contradicting_sentences ?? []).entries())
            if (!written.some(sentence => standsIn(sentence, words)) || u.contradicting_sentences.indexOf(words) !== k)
                bad('quote_not_verbatim', `${row}的 contradicting_sentences 要写作者的两句原话`, `${is(`contradicting_sentences[${k}]`, words)}; allowed: two different sentences of the author, each word for word as fields.atoms[].text, fields.branch_notes[].text or a level of fields.path has it`, at(`contradicting_sentences/${k}`));
    }
    const caseId = record.test_case_identifier;
    if (record.schema !== T.record || caseId?.source_ref !== fields.source_ref || caseId?.node !== fields.node || caseId?.id !== fields.case_id)
        bad('quote_not_verbatim', '产物没有绑定实际作者用例身份', 'test_case_identifier is not the identity of this case (source_ref, node, id)');
    if (fields.path_nodes !== undefined && canonicalJson(record.path ?? null) !== canonicalJson(fields.path_nodes))
        bad('quote_not_verbatim', '重组记录的节点路径与原件不一致', 'the node path of the record is not the one of the original', '/record/0/data/path');
    if (fields.execution_context === null) inconc('原件的执行身份互相冲突或没有写', 'the execution identity of the original is in conflict or missing');
    // A claim of the record does not stand beside a declaration of the author.
    const declaredScope = fields.execution_context === undefined ? null
        : `stands beside ${fields.execution_context === null ? 'declarations of the test case that conflict or cannot be read' : `the declaration of the test case, ${shown(fields.execution_context)}`}, and cannot replace what the author declared`;
    if (record.execution_context !== undefined) {
        const claim = record.execution_context;
        if (claim.identity === undefined) inconc('执行范围有原句，没有执行身份', 'execution_context.identity is absent; allowed: the word for the identity as a level of the path has it, or {"from_plan":true} where no level names one', undefined, '/record/execution_context/identity');
        const claimed = claimFault(fields.path, claim);
        const fault = declaredScope !== null ? `execution_context ${declaredScope}`
            : record.execution_parts !== undefined ? 'execution_context and execution_parts are both given; a record has at most one of them'
            : claimed === null ? null : `execution_context: ${claimed}`;
        if (fault !== null)
            bad('quote_not_verbatim', '执行范围和身份须逐字引用对应层级的路径原文；作者写明的声明不能改写', fault, '/record/0/data/execution_context');
    }
    if (record.execution_parts !== undefined) {
        const seen = new Set<string>(), own = atoms.filter(a => a.kind === 'action').map(a => a.id);
        for (const [index, part] of record.execution_parts.entries()) {
            const key = JSON.stringify([part.atom_id, part.segment, part.identity]), at = `execution_parts[${index}]`;
            const claimed = claimFault(fields.path, part);
            const fault = declaredScope !== null ? `${at} ${declaredScope}`
                : seen.has(key) ? `${at} repeats the atom, the segment and the identity of an entry before it`
                : !own.includes(part.atom_id) ? `atom_id of ${at} is ${shown(part.atom_id)}, which is no action of this case; its actions: ${listed(own)}`
                : claimed === null ? null : `${at}: ${claimed}`;
            if (fault !== null)
                bad('quote_not_verbatim', '每个执行分项须对应本用例的一个动作，并引用它自己的路径原文', fault, '/record/0/data/execution_parts');
            seen.add(key);
        }
    }
    if (fields.missing?.length)
        inconc(fields.missing.join('；'), `the test case as the author wrote it lacks something: ${fields.missing.map((said: string) => JSON.stringify(said)).join(', ')}`, '作者');
    if (!atoms.length)
        inconc('缺由结构投影计算的用例原句全集', 'the test case has no atoms (the sentences of the author)', '作者');
    const ids = atoms.map(a => a.id), declared: any[] = Array.isArray(trace.source_atoms) ? trace.source_atoms : [];
    const key = (values: any) => Array.isArray(values) ? [...values].sort() : [];
    if (canonicalJson(key(declared.map((a: any) => a.id))) !== canonicalJson(key(ids)))
        bad('atom_dropped', '用例原句全集不等于结构投影', `traceability.source_atoms does not list the atoms of this case, each once: ${ids.join(', ')}`, {}, { expected: ids });
    for (const atom of atoms) {
        const row = declared.find((a: any) => a.id === atom.id);
        if (!row || row.kind !== atom.kind || row.text !== atom.text || row.quote_ref !== atom.reference || canonicalJson(row.span) !== canonicalJson([atom.start, atom.end]))
            bad('quote_not_verbatim', '溯源原句的类型、原文和位置须与投影一致', `the kind, the text, the reference and the span of the source atom ${atom.id} are not those of the test case`);
    }
    const obj = record.test_objective, expStmt = record.expected_results?.statement;
    if (!object(obj) || obj.verbatim !== true || !atoms.some(a => (a.kind === 'action' || a.kind === 'intent') && a.text === obj.text && a.reference === obj.quote_ref))
        bad('quote_not_verbatim', 'test_objective 不等于原件中声明位置的用例原句', 'test_objective is not the text of an action or intent atom of this case with its reference');
    if (!object(expStmt) || expStmt.verbatim !== true || !atoms.some(a => a.kind === 'expectation' && a.text === expStmt.text && a.reference === expStmt.quote_ref))
        bad('quote_not_verbatim', 'expected_results.statement 不等于原件中声明位置的用例原句', 'expected_results.statement is not the text of an expectation atom of this case with its reference');
    const method = record.expected_results?.method;
    if (method.kind === 'missing') {
        if (!record.open_issues?.some(issueOk))
            bad('missing_without_exit', '方法真实欠缺而没有具名出口', 'method.kind is "missing", and open_issues has no row that says what is missing', '/record/expected_results/method/kind', {}, '');
    }
    else for (const [field, given, takes, name] of [['text', text(method.text), 'a text', '怎么看预期结果'], ['sources', Array.isArray(method.sources) && method.sources.length > 0, 'at least one reference', '依据的引用'], ['basis', text(method.basis), 'a text', '为什么这样看']] as const)
        if (!given) inconc(`验证方法没有写${name}（${field}）`, `method.${field} is ${shown(method[field])}; it takes ${takes}`, '重组模型', `/record/expected_results/method/${field}`);
    const actions: any[] = Array.isArray(record.test_inputs?.actions) ? record.test_inputs.actions : [];
    const actionAtoms = atoms.filter(a => a.kind === 'action');
    const actionByAtom = new Map(actions.map(a => [a.atom_id, a]));
    const actionFaults = actionAtoms.flatMap(src => {
        const action = actionByAtom.get(src.id);
        return !action ? [`${src.id} has no entry`] : action.text !== src.text || action.quote_ref !== src.reference ? [`the entry of ${src.id} has another text or reference`] : [];
    });
    if (actions.length !== actionAtoms.length) actionFaults.push(`the entries are for ${listed(actions.map(a => a.atom_id))}, and the actions are ${listed(actionAtoms.map(a => a.id))}`);
    if (actionFaults.length)
        bad('quote_not_verbatim', 'test_inputs.actions 必须逐条对应作者动作原句，不能增删或改写原句', `test_inputs.actions does not repeat the actions of the author one by one: ${actionFaults.join('; ')}`);
    const coverage = trace.coverage ?? {}, mapped = object(coverage.mapped) ? coverage.mapped : {}, unmapped = Array.isArray(coverage.unmapped) ? coverage.unmapped : [], slots: any[] = Array.isArray(record.expected_results?.slots) ? record.expected_results.slots : [];
    if (canonicalJson(key(coverage.author_atoms)) !== canonicalJson(key(ids)) || canonicalJson(key([...Object.keys(mapped), ...unmapped])) !== canonicalJson(key(ids)) || new Set([...Object.keys(mapped), ...unmapped]).size !== ids.length)
        bad('atom_dropped', '覆盖分母和分子必须逐项对应实际的用例原句，不能自报覆盖率', `traceability.coverage does not account for each atom of this case once: the atoms are ${ids.join(', ')}; author_atoms has ${listed(coverage.author_atoms ?? [])}, mapped ${listed(Object.keys(mapped))}, unmapped ${listed(unmapped)}`);
    const slotIds = slots.map((v: any) => v.slot_id);
    if (new Set(slotIds).size !== slotIds.length)
        bad('atom_dropped', '预期结果的判断依据有重复的编号', 'two entries of expected_results.slots have the same slot_id');
    for (const [id, targets] of Object.entries(mapped))
        if (!Array.isArray(targets) || !targets.length || new Set(targets).size !== targets.length || targets.some(t => !slotIds.includes(t)))
            bad('atom_dropped', '用例原句 ' + id + ' 没有对应的预期结果判断依据', `the atom ${JSON.stringify(id)} is mapped to no slot of expected_results, to an unknown one, or to one twice`);
    for (const id of unmapped)
        if (atoms.find(a => a.id === id)?.kind === 'expectation')
            bad('atom_dropped', '作者预期结果 ' + id + ' 没有对应的判断依据', `the expectation ${JSON.stringify(id)} of the author is among the unmapped atoms`);
    for (const atom of atoms.filter(a => a.kind === 'expectation'))
        if (!slots.some((v: any) => v.atom_id === atom.id))
            bad('atom_dropped', '作者预期结果 ' + atom.id + ' 没有对应的判断依据', `no slot of expected_results is for the expectation ${atom.id} of the author`);
    for (const slot of slots) {
        if (slot.knowledge_location === 'recomposable_from_elsewhere' && !slot.evidence_refs?.length)
            bad('missing_without_exit', '预期结果的判断依据 ' + slot.slot_id + ' 说可以从别处找到，却没有写来源', `the slot ${JSON.stringify(slot.slot_id)} says that its fact can be found elsewhere, and names no source in evidence_refs`);
        if (slot.knowledge_location === 'genuinely_missing' && !slot.proposal && !record.open_issues?.some(issueOk))
            bad('missing_without_exit', '真实欠缺没有提议或出口', `the slot ${JSON.stringify(slot.slot_id)} is genuinely_missing, and has neither a proposal nor a complete entry in open_issues`);
    }
    if (ctx.predecessor === undefined)
        inconc('缺 Hub 实际前驱上下文，不能补造历史前驱', 'the Hub did not say which run this one follows', '平台维护者');
    else if (ctx.predecessor !== null) {
        const prior = acceptedPair(s.previous_run, s.previous_result, T.packs.stage);
        if (record.predecessor !== ctx.predecessor || !prior || prior.run.run !== ctx.predecessor || !prior.run.items?.some((i: any) => i.fields?.case_id === fields.case_id && i.fields?.source_ref === fields.source_ref))
            bad('atom_dropped', '后一版必须以同一来源用例的实际重组运行为前驱，不能改旧记录或冒接别案', record.predecessor !== ctx.predecessor ? `predecessor is ${shown(record.predecessor)}, and the run that this one follows is ${ctx.predecessor}`
                : `the run that this one follows, ${ctx.predecessor}, has no accepted recomposition of this case`);
    }
    else if (record.predecessor !== undefined)
        bad('atom_dropped', '新系列没有实际前驱，不能自填旧记录', `predecessor is ${shown(record.predecessor)}, and this run follows no other`);
    const authority = authorityOf(s.authority_run, s.authority_result, ctx);
    if (!authority && gov.length)
        bad('candidate_signed', '没有绑定来源凭证，不能声称有签发权的规范来源；放进 candidates', `governing_sources names ${listed(gov.map((g: any) => shown(g.ref)))}, and no declaration of normative sources is bound to this run; such a source goes into candidates`);
    if (authority)
        for (const g of gov)
            if (!authority.governing.some((d: any) => d.ref === g.ref && d.version === g.version && d.kind === g.kind))
                bad('candidate_signed', '签发来源不在产品包本版本声明中', `the governing source ${JSON.stringify(g.ref)} is not one that this version of the product pack declares`);
    const govRefs = gov.map((g: any) => g.ref), candidateRefs = candidates.map((c: any) => c.ref);
    // Resolving a different case's sentence only proves it exists in the same document. The source atoms of this case stand for its author, and so does what he wrote for the branches it is in.
    const notes = branchNotesOf(fields), authorRefs = new Set([...atoms.map(a => a.reference), ...notes.map(n => n.reference)]);
    for (const used of [...method?.sources ?? [], ...slots.flatMap((v: any) => v.evidence_refs ?? [])])
        if (!govRefs.includes(used) && !authorRefs.has(used) && !(authority?.declarations.some((d: any) => d.role === 'verification_method' && d.ref === used))) {
            if (candidateRefs.includes(used) || authority)
                bad('candidate_signed', '候选或未声明来源被当作方法/预期结果的签发依据', `the method or an expected result rests on ${JSON.stringify(used)}, which is a candidate or is not declared`);
        }
    const usedAt: Array<{ ref: string; at: string; place: string; field: string }> = [];
    const lean = (refs: any, at: string, place: string, field: string) => (Array.isArray(refs) ? refs : []).forEach((ref: any, i: number) => usedAt.push({ ref, at: `${at}/${i}`, place: `${place} 第 ${i + 1} 项`, field: `${field}[${i}]` }));
    lean(method?.sources, '/record/expected_results/method/sources', 'method.sources', 'method.sources');
    slots.forEach((v: any, i: number) => lean(v.evidence_refs, `/record/expected_results/slots/${i}/evidence_refs`, `slots（atom=${v.atom_id}）的 evidence_refs`, `slots (atom ${v.atom_id}) evidence_refs`));
    govRefs.forEach((ref: any, i: number) => usedAt.push({ ref, at: `/record/traceability/governing_sources/${i}/ref`, place: `traceability.governing_sources 第 ${i + 1} 项的 ref`, field: `traceability.governing_sources[${i}].ref` }));
    candidateRefs.forEach((ref: any, i: number) => usedAt.push({ ref, at: `/record/traceability/candidates/${i}/ref`, place: `candidates 第 ${i + 1} 项的 ref`, field: `candidates[${i}].ref` }));
    actions.forEach((a: any, i: number) => {
        if (a.adaptation) lean(a.adaptation.equivalence_refs, `/record/test_inputs/actions/${i}/adaptation/equivalence_refs`, `adapted（atom=${a.atom_id}）的 equivalence_refs`, `adapted (atom ${a.atom_id}) equivalence_refs`);
        (a.parameter_bindings ?? []).forEach((pb: any, j: number) => {
            for (const f of ['value_ref', 'authority'] as const) if (pb[f]) usedAt.push({ ref: pb[f], at: `/record/test_inputs/actions/${i}/parameter_bindings/${j}/${f}`, place: `parameter_bindings（slot=${pb.slot}）的 ${f}`, field: `parameter_bindings (slot ${JSON.stringify(pb.slot)}) ${f}` });
        });
    });
    const resolved = new Set((s.evidence ?? []).filter((e: any) =>
        e.resolved === true && e.role !== 'subject' && typeof e.text === 'string'
    ).map((e: any) => e.reference));
    const readable = (ref: string) => {
        if (authorRefs.has(ref)) return true;
        if (typeof ctx.root === 'string' && ref.startsWith('tree:' + ctx.root + '/')) return true;
        if (fields.source_ref && (ref === fields.source_ref || ref.startsWith(fields.source_ref + '/'))) return false;
        return resolved.has(ref);
    };
    for (const ref of new Set(usedAt.map(u => u.ref)))
        if (!readable(ref)) {
            const places = usedAt.filter(u => u.ref === ref);
            const full = `${places.map(u => u.place).join('、')} 的值“${ref}”不是本轮可读的引用；这里只能写本用例原句的引用（测试用例条目 fields.atoms[].reference，形如 src:<摘要>/…）、${notes.length ? '作者为它所在分支写的话的引用（fields.branch_notes[].reference）、' : ''}锁定知识树 tree:${typeof ctx.root === 'string' ? ctx.root : '<锁定根>'}/… 下的引用，或绑定到本次运行的整份规格书的引用（src:<摘要>）；整份脑图的引用、别的用例的引用和原句文字都不收；把它改成其中一种后重新提交`;
            out.push(recomposeOut('inconc', full, { reason: 'missing_input', missing: full, pointer: places[0].at, data: { missing_fact: full, next_action: '把这里的值改成原句、锁定知识树或已绑定规格书的引用后重新提交', owner: '重组模型', due: '重新提交之前', value: ref, places: places.map(u => u.at),
                english: `${JSON.stringify(ref)} in ${places.map(u => u.field).join(', ')} is no reference that can be read here. Allowed: the reference of an atom of this case (fields.atoms[].reference of the downloaded item, src:<digest>/...), ${notes.length ? 'one of what the author wrote for its branches (fields.branch_notes[].reference), ' : ''}a node of the locked knowledge tree (tree:${typeof ctx.root === 'string' ? ctx.root : '<locked root>'}/...), or a whole specification that is bound to this run (src:<digest>). The reference of the whole mind map, one of another case, and the text of a sentence are not among them` } }));
        }
    const preconditions: any[] = Array.isArray(record.preconditions) ? record.preconditions : [];
    const atomRows = preconditions.filter((p: any) => typeof p.atom_id === 'string');
    if (atomRows.length !== ids.length || preconditions.some((p: any) => p.atom_id !== undefined && !ids.includes(p.atom_id)))
        bad('atom_dropped', '预置条件与复核状态必须与用例原句全集一一对应', `preconditions does not have one row for each atom of this case: its rows are for ${listed(atomRows.map((p: any) => p.atom_id))}, and the atoms are ${ids.join(', ')}`);
    for (const row of preconditions) {
        if (row.parts && !matchesPrerequisite(row))
            bad('atom_dropped', '预置条件的原句编号或汇总状态与明细不一致', `the row of preconditions for the atom ${row.atom_id} does not agree with its parts`);
    }
    // Each line that the author wrote for a branch has a row that says what becomes of it in the case. A record without the list was accepted before there was one and is handed in again: nothing is asked of it. A new
    // record that leaves the list out looks the same here. Its self-check, which is told that it is new, puts an empty list in the place of none (check-record.ts, --new).
    const conditions: BranchCondition[] = record.branch_conditions ?? [], lines = [...new Set(branchLinesOf(fields).map(one => one.line))];
    const dropped = record.branch_conditions === undefined ? [] : lines.filter(line => !conditionsOf(record, line).length);
    if (dropped.length)
        bad('atom_dropped', `重组记录没有说明作者写给整个分支的条件：${dropped.map(line => `“${line}”`).join('、')}`, `branch_conditions has no row for ${dropped.map(shown).join(', ')}, which the author wrote for the branch; it takes at least one row for each line of fields.branch_notes`, '/record/branch_conditions', {}, '');
    for (const [i, row] of conditions.entries()) {
        const at = `/record/branch_conditions/${i}`;
        if (!lines.some(line => sameWords(line, row.line)))
            bad('quote_not_verbatim', `branch_conditions 第 ${i + 1} 行的 line 不是作者写给整个分支的原话`, `line is ${shown(row.line)}, which is no line of fields.branch_notes. Allowed: ${lines.length ? `one of ${lines.map(shown).join(', ')}` : 'no row, because this case has no fields.branch_notes'}`, `${at}/line`, {}, '');
        if (row.replaced_by !== undefined && !ids.includes(row.replaced_by))
            bad('quote_not_verbatim', `branch_conditions 第 ${i + 1} 行的 replaced_by 不是本用例的原句编号`, `replaced_by is ${shown(row.replaced_by)}, which is no sentence of this case. Allowed: ${listed(ids)}`, `${at}/replaced_by`, {}, '');
        // An auditor gets the sentence of a source and never the summary. All three records that a model wrote on such a line on 2026-12-24 named places for it without a sentence: he would have been told nothing.
        if (row.quote === undefined && row.source_refs?.length)
            bad('quote_not_verbatim', `branch_conditions 第 ${i + 1} 行写了出处，没有写那里的原句`, 'quote is missing; beside source_refs it takes a sentence of one of these places, word for word', `${at}/quote`, {}, '');
    }
    // A row keeps the words of a source (quote) apart from the recomposer's own (summary): the quote stands in one of the texts that the row cites.
    const textsOf = (ref: string): string[] => [...(s.evidence ?? []).filter((e: any) => e.reference === ref && e.resolved === true), ...atoms.filter(a => a.reference === ref), ...notes.filter(n => n.reference === ref)].flatMap((one: any) => typeof one.text === 'string' ? [one.text] : []);
    // The self-check says of a place that the locked tree does not have it (resolved false). The Hub refuses the whole hand-in for one, also where the quote stands in another place of the row: 21 of 2,868 such
    // references in 190 real records were copied wrong.
    const isAbsent = (ref: string): boolean => typeof ctx.root === 'string' && ref.startsWith('tree:' + ctx.root + '/') && (s.evidence ?? []).some((e: any) => e.reference === ref && e.resolved === false);
    const quoting: Array<{ row: any; at: string; name: string }> = [
        ...preconditions.flatMap((whole: any, i: number) => (whole.parts ?? [whole]).map((row: any, k: number) => ({ row, at: `/record/preconditions/${i}${whole.parts ? `/parts/${k}` : ''}`, name: `预置条件 ${row.id} ` }))),
        ...conditions.map((row, i) => ({ row, at: `/record/branch_conditions/${i}`, name: `作者写给整个分支的条件“${row.line}”` })),
    ];
    for (const { row, at, name } of quoting) {
        if (row.quote === undefined) continue;
        const refs: string[] = row.source_refs ?? [], texts = refs.map(textsOf), unread = texts.findIndex(found => !found.length);
        for (const [n, ref] of refs.entries()) if (isAbsent(ref)) bad('quote_not_verbatim', `${name}引用的位置，本次运行锁定的手册和命令树里没有`, `source_refs[${n}] is ${shown(ref)}, and the locked tree of this run has no such place. Allowed: the reference of an entry of the manual or the command tree as its line \`· Ref\` has it`, `${at}/source_refs/${n}`, {}, '');
        if (refs.some(isAbsent) || texts.flat().some(text => standsIn(text, row.quote))) continue;
        if (!refs.length) bad('quote_not_verbatim', `${name}的引文没有写出处`, `source_refs is ${shown(row.source_refs)}; a quote stands beside the reference of the text that it is from`, `${at}/source_refs`, {}, '');
        else if (unread >= 0) inconc(`没有读到${name}引用的原文`, `source_refs[${unread}] is ${shown(refs[unread])}, whose text could not be read, so the quote of the row is not compared with it. Allowed: the reference of a sentence of the author, of an entry of the manual or the command tree as its line \`· Ref\` has it, or of a specification that is bound to this run`, '重组模型', `${at}/source_refs/${unread}`);
        else bad('quote_not_verbatim', `${name}的引文不在它引用的原文里`, `quote is ${shown(row.quote)}, and these words stand in none of the source_refs of the row`, `${at}/quote`, {}, 'Quote the source as it stands there; your own words go into summary');
    }
    const reviews: any[] = [], sourceRun = ctx.predecessor ?? ctx.run ?? null;
    for (const atom of atoms) {
        const rows = atomRows.filter((v: any) => v.atom_id === atom.id);
        if (rows.length !== 1) {
            bad('atom_dropped', '每条用例原句必须有唯一预置条件/来源状态', `the atom ${atom.id} has ${rows.length} rows in preconditions, and needs one`);
            continue;
        }
        for (const [k, row] of (rows[0].parts ?? rows).entries()) {
            const at = `/record/preconditions/${preconditions.indexOf(rows[0])}${rows[0].parts ? `/parts/${k}` : ''}`;
            const adjState: string = row.adjudication_state ?? (row.status === 'declared' ? 'settled' : row.status === 'missing' ? 'missing_prerequisite' : 'conflict');
            const review = reviewedAtom(record, atom.id, s.review_run, s.review_result, sourceRun, ctx);
            if (adjState === 'conflict' && (row.source_refs?.length || review?.state === 'missing_prerequisite'))
                bad('prerequisite_as_conflict', '缺预置条件不能记成冲突', `the atom ${atom.id} is recorded as a conflict, and what it has is a missing prerequisite`, `${at}/adjudication_state`);
            if (!exitOk(row.exit))
                bad('missing_without_exit', '预置条件/来源状态缺完整 action/object/owner/due 出口', `the row of preconditions for the atom ${atom.id} has no complete exit (action, object, owner, due)`, `${at}/exit`);
            if (adjState === 'settled') {
                if (row.adjudicated_by !== undefined && row.adjudicated_by !== null) {
                    if (!review || review.state !== 'settled' || row.adjudicated_by !== review.reference)
                        inconc('用例原句 ' + atom.id + ' 引用的独立复核不适用于本提案', `the independent adjudication that the atom ${atom.id} cites is not about this record`, '独立复核模型', `${at}/adjudicated_by`);
                    else if (!reviews.some(r => r.atom === review.atom && r.reference === review.reference))
                        reviews.push(review);
                }
            }
            else if (adjState === 'conflict') {
                const refs: string[] = row.conflicts ?? [], sides = new Set(refs), unsigned = [...sides].filter(ref => !govRefs.includes(ref));
                if (sides.size < 2 || unsigned.length)
                    bad('candidate_signed', '冲突双方必须都有本版本签发权，不能用候选制造冲突', unsigned.length ? `a side of the conflict of the atom ${atom.id} is no governing source of this version: ${listed(unsigned.map(shown))}; a candidate makes no conflict`
                        : `the conflict of the atom ${atom.id} names ${sides.size ? `one source, ${shown(refs[0])}` : 'no source'}, and a conflict has two sides`, `${at}/conflicts`);
                else if (authority) {
                    const declarations = refs.map((ref: string) => authority.governing.find((g: any) => g.ref === ref)?.constraints?.find((d: any) => d.field === row.conflict_field));
                    if (!review || review.state !== 'conflict' || declarations.some((d: any) => !d))
                        inconc('缺冲突适用性的独立复核或具名闭集声明', `the conflict of the atom ${atom.id} has no independent adjudication, or a source does not declare the field in question`, '独立复核模型与产品包作者', at);
                    else if (canonicalJson(declarations[0]) === canonicalJson(declarations[1]))
                        bad('', '声称冲突的两个闭集声明完全相等，不能制造冲突', `the two declarations that the atom ${atom.id} calls a conflict are equal`, at);
                    else
                        bad('', '两份规范来源的适用性冲突，不能由本模型择一', `two normative sources of the atom ${atom.id} are in conflict, and it is not for the recomposer to choose one`, at, { status: 'fail', exit: row.exit, conditional_on_judgment: true, adjudication: review.reference, reviewer: review.reviewer, model: review.model });
                }
                else
                    inconc('冲突来源的实际签发权尚未检查', `the signing authority of the sources in the conflict of the atom ${atom.id} is not checked`, '产品包作者', at);
            }
        }
    }
    const fromBed = (ref: any) => typeof ref === 'string' && (s.bed_sources ?? []).some((base: string) => ref === base || ref.startsWith(base + '/'));
    for (const a of actions) {
        const ad = a.adaptation;
        if (ad && [ad.source_of_value, ad.authority].some(fromBed))
            bad('bound_to_bed', '重组改写引用了本轮已解析的物理测试环境来源', `the adaptation of ${a.atom_id} takes its value or its authority from a document of the test bed`);
        for (const pb of a.parameter_bindings ?? []) {
            if ([pb.source_of_value, pb.authority, pb.value_ref].some(fromBed))
                bad('bound_to_bed', '重组参数绑定引用了本轮已解析的物理测试环境来源', `the parameter binding ${JSON.stringify(pb.slot)} takes its value or its authority from a document of the test bed`);
            if (pb.kind !== 'seat_address' && pb.value !== undefined && isRfc3849(String(pb.value)))
                bad('bound_to_bed', '重组参数绑定禁止注入 RFC 3849 占位地址，请使用 kind="seat_address" 声明座位与地址族', `the parameter binding ${JSON.stringify(pb.slot)} has the documentation address ${JSON.stringify(pb.value)} (RFC 3849); an address of the test bed is a binding with kind "seat_address", a seat and an address_family`);
        }
    }
    const raw: any = opened(s.catalog) ?? {}, entries = Array.isArray(raw.entries) ? raw.entries : [], definitions: CommandDefinition[] = entries.filter((e: any) => Array.isArray(e.words) && Array.isArray(e.signatures)).map((e: any) => ({ path: '/commands/' + e.words.map(encodeURIComponent).join('/'), words: e.words, signatures: e.signatures })), grammar = compileGrammar(definitions);
    const policy = readCommandPolicy(ctx.command_policy);
    const invalidPolicy = ctx.command_policy !== undefined && policy === null;
    if (invalidPolicy)
        inconc('冻结运行的 command_policy 不符合产品声明形状', 'the command_policy of the run does not have its declared shape', '产品包作者');
    const readCommand = (line: string, atomId: string) =>
        readScopedCommand(grammar, line, policy?.lexer, segmentScopeOf(fields, record, atomId));
    const sourceCommands: Array<{ atom: string; identity: NonNullable<ReturnType<typeof commandIdentity>> }> = [];
    // An author also writes a command and a remark on one line. What runs for a step that is adapted are the commands of
    // its adaptation, each checked below; its own line is only read there for a command that may not be left out.
    const adapted = new Set(actions.filter(a => Array.isArray(a.adaptation?.commands) && a.adaptation.commands.length).map(a => a.atom_id));
    for (const atom of atoms) {
        if (invalidPolicy) break;
        const parsed = readCommand(atom.content, atom.id), runs = !adapted.has(atom.id);
        if (!parsed) {
            if (runs) inconc('作者命令 ' + atom.id + ' 的全局和分区词法结论不同，缺执行范围依据', `the command of the author in ${atom.id} reads differently in the global scope and in a partition, and nothing says in which it runs`, '重组模型与产品包作者');
            continue;
        }
        if (runs && parsed.state.status === 'parameters_unchecked')
            inconc(parsed.state.missing ?? '作者命令的类型未检查', parsed.state.english ?? `the argument types of the command of the author in ${atom.id} are not checked`, '命令树维护者');
        if (atom.kind !== 'intent') {
            // Natural-language atoms remain author prose. A command recognized
            // by the locked grammar may not disappear when it lacks an identity.
            if (runs && policy?.lexer && !parsed.identity && (parsed.state.status === 'parsed' ||
                parsed.state.lexer_refusal && parseCommandState(grammar, atom.content).status !== 'not_command'))
                inconc(parsed.state.lexer_refusal ?? '作者命令 ' + atom.id + ' 缺锁定目录的唯一完整语法身份', (parsed.state.lexer_refusal ? parsed.state.english : undefined) ?? `the locked command tree does not say which command the line of the author in ${atom.id} is`, '重组模型与产品包作者');
            if (parsed.identity)
                sourceCommands.push({ atom: atom.id, identity: parsed.identity });
        }
    }
    // The reason is in the language of the selection that gave it: missing from the Hub for people, missing_english from the self-check for the recomposer.
    if (raw.complete === false || raw.missing)
        inconc(raw.missing ?? NOT_READ.message, raw.missing_english ?? NOT_READ.english, '产品包作者');
    const adaptedActions = actions.filter(a => a.adaptation !== undefined);
    const actualCommands: any[] = sourceCommands.filter(c => !adaptedActions.some(a => a.atom_id === c.atom));
    const catalogComplete = raw.complete !== false;
    for (let actionIdx = 0; actionIdx < actions.length; actionIdx++) {
        const action = actions[actionIdx];
        const ad = action.adaptation, adAt = `/record/test_inputs/actions/${actionIdx}/adaptation`;
        const noConditions = (at: string) => bad('unmarked_load_bearing', '承载语义的改写缺等价条件', 'load_bearing is true and conditions is empty; it takes a text for each condition under which the change is equivalent', `${at}/conditions`, {}, '');
        if (ad) {
            if (ad.parts) {
                if (!matchesAdaptation(ad)) bad('atom_dropped', '改写命令、顺序或依据与逐项改写记录不一致', `the adaptation of ${action.atom_id} does not agree with its parts in its commands, their order or their grounds`);
                for (const [k, part] of ad.parts.entries()) {
                    if (authority && !part.equivalence_refs.length)
                        inconc('改写 ' + action.atom_id + ' 缺产品声明位置的等价依据', `a part of the adaptation of ${action.atom_id} has no equivalence_refs to a declaration of the product`, '产品包作者', `${adAt}/parts/${k}/equivalence_refs`);
                    if (part.changes?.some((c: any) => T.critical_roles.includes(c.role)) && !part.load_bearing)
                        bad('unmarked_load_bearing', '产品声明或独立复核认定承载语义，但改写未标注', `a part of the adaptation of ${action.atom_id} changes something that carries meaning, and load_bearing is not true`, `${adAt}/parts/${k}/load_bearing`);
                    if (part.load_bearing && !part.conditions.length) noConditions(`${adAt}/parts/${k}`);
                }
            }
            if (!text(ad.source_of_value))
                inconc('改写 ' + action.atom_id + ' 缺 source_of_value', `the adaptation of ${action.atom_id} has no source_of_value`, '重组模型', `${adAt}/source_of_value`);
            else if (authority) {
                if (!govRefs.includes(ad.authority) && !authority.declarations.some((d: any) => d.ref === ad.authority))
                    inconc('改写 ' + action.atom_id + ' 缺产品授予的 authority', `the authority of the adaptation of ${action.atom_id} is not a source that the product grants`, '产品包作者');
                if (!atoms.some(a => a.reference === ad.source_of_value) && !govRefs.includes(ad.source_of_value) && !authority.declarations.some((d: any) => d.ref === ad.source_of_value))
                    inconc('改写 ' + action.atom_id + ' 缺合法 source_of_value', `source_of_value of the adaptation of ${action.atom_id} is neither an atom of this case nor a declared source`, '产品包作者');
            }
            if (authority && !ad.equivalence_refs?.length || authority && !ad.equivalence_refs.every((ref: string) => authority.declarations.some((d: any) => d.ref === ref)))
                inconc('改写 ' + action.atom_id + ' 缺产品声明位置的等价依据', `the adaptation of ${action.atom_id} has no equivalence_refs, or one that the product does not declare`, '产品包作者');
            let critical = ad.changes?.some((c: any) => T.critical_roles.includes(c.role)) === true;
            const before = sourceCommands.find(c => c.atom === action.atom_id)?.identity;
            const adaptedCommands = Array.isArray(ad.commands) ? ad.commands : [];
            const segmentFor = ad.parts?.flatMap((p: any) => p.commands.map(() => p));
            const bindings = Array.isArray(action.parameter_bindings) ? action.parameter_bindings : [];
            for (let cmdIdx = 0; cmdIdx < adaptedCommands.length; cmdIdx++) {
                const line = adaptedCommands[cmdIdx];
                const cmdPointer = `/record/test_inputs/actions/${actionIdx}/adaptation/commands/${cmdIdx}`;
                if (typeof line !== 'string') {
                    bad('command_syntax', `改写 ${action.atom_id} 的第 ${cmdIdx + 1} 条命令项不是字符串`, `the command ${cmdIdx + 1} of the adaptation of ${action.atom_id} is no string`, cmdPointer, { owner: '重组模型', determination: 'error', atom: action.atom_id, adapted_index: actionIdx, command_index: cmdIdx, command: line, reason_kind: 'lexical_error', matched_path: null });
                    continue;
                }
                if (placeholderAddress(line, written)) {
                    bad('bound_to_bed', `改写 ${action.atom_id} 的第 ${cmdIdx + 1} 条命令禁止填写 RFC 3849 占位地址 ${line}`, `the command ${cmdIdx + 1} of the adaptation of ${action.atom_id} has a documentation address (RFC 3849): ${JSON.stringify(line)}`, cmdPointer);
                    continue;
                }
                if (invalidPolicy) continue;
                const parsed = readCommand(line, action.atom_id);
                if (!parsed) {
                    inconc('改写命令的全局和分区词法结论不同，缺执行范围依据', `the command ${cmdIdx + 1} of the adaptation of ${action.atom_id} reads differently in the global scope and in a partition, and nothing says in which it runs: ${JSON.stringify(line)}`, '重组模型与产品包作者', cmdPointer, RECORD_FIX);
                    continue;
                }
                const diagnosis = diagnoseAdaptedCommand(grammar, definitions.length, catalogComplete, action.atom_id, cmdIdx, line, parsed.options);
                if (diagnosis.kind === 'syntax') {
                    bad('command_syntax', diagnosis.why, diagnosis.english, cmdPointer, {
                        owner: '重组模型',
                        determination: 'error',
                        atom: action.atom_id,
                        adapted_index: actionIdx,
                        command_index: cmdIdx,
                        command: line,
                        reason_kind: diagnosis.reasonKind,
                        matched_path: diagnosis.matchedPath,
                        ...(diagnosis.placeholder !== undefined ? { placeholder: diagnosis.placeholder } : {}),
                        ...(diagnosis.failedTokenIndex !== undefined ? { failed_token_index: diagnosis.failedTokenIndex } : {}),
                        ...(diagnosis.failedToken !== undefined ? { failed_token: diagnosis.failedToken } : {}),
                        ...(diagnosis.expectedTypes?.length ? { expected_types: diagnosis.expectedTypes } : {}),
                    });
                    continue;
                }
                if (diagnosis.kind === 'unknown') {
                    inconc(diagnosis.missing, `the command ${cmdIdx + 1} of the adaptation of ${action.atom_id}, ${JSON.stringify(line)}, is not settled: ${diagnosis.english}`, diagnosis.owner, cmdPointer, RECORD_FIX);
                    continue;
                }
                const id = parsed.identity;
                if (!id) {
                    inconc(NO_IDENTITY.message, `the command ${cmdIdx + 1} of the adaptation of ${action.atom_id}, ${JSON.stringify(line)}, is not settled: ${NO_IDENTITY.english}`, '产品包作者', cmdPointer, RECORD_FIX);
                    continue;
                }
                actualCommands.push({ atom: action.atom_id, identity: id });
                if (before && authority) {
                    for (const p of id.parameters) {
                        const old = before.parameters.find((v: any) => v.position === p.position);
                        if (old && canonicalJson(old.parsed) !== canonicalJson(p.parsed) && authority.parameters.some((d: any) => d.path === id.path && d.position === p.position && d.load_bearing === true)) {
                            critical = true;
                            if (segmentFor && !segmentFor[cmdIdx]?.load_bearing)
                                bad('unmarked_load_bearing', '改写关键参数的命令所在分项没有标注承载语义', `the command ${cmdIdx + 1} of the adaptation of ${action.atom_id} changes an argument that carries meaning, and load_bearing of its part is not true`, cmdPointer);
                        }
                        if (old && canonicalJson(old.parsed) !== canonicalJson(p.parsed) && !bindings.some((c: any) => c.kind !== 'seat_address' && canonicalJson(c.value) === canonicalJson((p.parsed as any).value)))
                            inconc('改写 ' + action.atom_id + ' 的新参数值缺参数绑定账与来源', `the command ${cmdIdx + 1} of the adaptation of ${action.atom_id} has another value for the argument ${p.position}, and no entry of parameter_bindings has that value with its source`, '重组模型与产品包作者');
                    }
                }
            }
            const review = reviews.find(r => r.atom === action.atom_id);
            if (review?.load_bearing === true)
                critical = true;
            if (critical && ad.load_bearing !== true)
                bad('unmarked_load_bearing', '产品声明或独立复核认定承载语义，但改写未标注', `the adaptation of ${action.atom_id} changes something that carries meaning, and load_bearing is not true`, `${adAt}/load_bearing`);
            if (!ad.parts && ad.load_bearing === true && (!Array.isArray(ad.conditions) || !ad.conditions.length || ad.conditions.some((v: any) => !text(v)))) noConditions(adAt);
            if (review?.bed_independent === false)
                bad('bound_to_bed', '独立复核认定本改写依赖具体的测试环境', `the independent adjudication finds that the adaptation of ${action.atom_id} depends on one test bed`, '/record', { conditional_on_judgment: true, adjudication: review.reference, reviewer: review.reviewer, model: review.model });
        }
        for (const pb of action.parameter_bindings ?? []) {
            if (pb.kind === 'seat_address') {
                if (!text(pb.seat) || (pb.address_family !== 'ipv4' && pb.address_family !== 'ipv6'))
                    bad('bound_to_bed', '座位地址绑定 ' + pb.slot + ' 必须声明 seat 与 address_family', `the binding ${JSON.stringify(pb.slot)} with kind seat_address needs a seat, and address_family ipv4 or ipv6`);
                if (pb.value !== undefined)
                    bad('bound_to_bed', '座位地址绑定 ' + pb.slot + ' 不能提前填具体 IP', `the binding ${JSON.stringify(pb.slot)} with kind seat_address has a value; the address is filled in when the plan is written`);
                continue;
            }
            if (!text(pb.source_of_value)) {
                inconc('参数绑定 ' + pb.slot + ' 缺 source_of_value', `the parameter binding ${JSON.stringify(pb.slot)} has no source_of_value`, '重组模型');
                continue;
            }
            if (!authority) continue;
            const declaration = authority.values.find((d: any) => d.slot === pb.slot && d.ref === pb.authority);
            if (!declaration) {
                inconc('参数绑定 ' + pb.slot + ' 超出产品取值用途声明', `the product declares no value for the slot ${JSON.stringify(pb.slot)} under the authority that the binding names`, '产品包作者');
                continue;
            }
            if (!T.value_origins.includes(pb.source_kind) || !atoms.some(a => a.reference === pb.source_of_value) && !govRefs.includes(pb.source_of_value) && !authority.declarations.some((d: any) => d.ref === pb.source_of_value) && !authority.values.some((d: any) => d.ref === pb.source_of_value)) {
                inconc('参数绑定 ' + pb.slot + ' 缺合法取值来源', `source_kind or source_of_value of the parameter binding ${JSON.stringify(pb.slot)} is not one that is allowed: source_kind is one of ${T.value_origins.join(', ')}, and the source is an atom of this case or a declared source`, '产品包作者');
                continue;
            }
            const valueEvidence = (s.evidence ?? []).find((e: any) => e.reference === pb.value_ref && e.resolved === true), author = sourceCommands.find(c => atoms.some(a => a.id === c.atom && a.reference === pb.source_of_value));
            const fromAuthor = author && pb.value_ref === pb.source_of_value && declaration.path === author.identity.path && author.identity.parameters.some((p: any) => p.position === declaration.position && canonicalJson((p.parsed as any).value) === canonicalJson(pb.value));
            const literal = valueEvidence && valueEvidence.text === String(pb.value) && (pb.value_ref === pb.source_of_value || pb.value_ref?.startsWith(pb.source_of_value + '/'));
            if (!fromAuthor && !literal) {
                inconc('参数绑定 ' + pb.slot + ' 缺与实际来源相等的值或原生参数绑定', `the value of the parameter binding ${JSON.stringify(pb.slot)} is not the text its value_ref resolves to, nor an argument of the command of the author`, '产品包作者');
                continue;
            }
            if (!Array.isArray(declaration.values)) {
                inconc('参数绑定 ' + pb.slot + ' 缺可核的取值闭集或原生参数绑定', `the product declares no list of values for the slot ${JSON.stringify(pb.slot)}`, '产品包作者');
                continue;
            }
            if (!declaration.values.some((v: any) => canonicalJson(v) === canonicalJson(pb.value)))
                inconc('参数绑定 ' + pb.slot + ' 的值不在声明闭集中', `the value of the parameter binding ${JSON.stringify(pb.slot)} is not among the values the product declares: ${declaration.values.map((v: any) => canonicalJson(v)).join(', ')}`, '产品包作者');
        }
    }
    if (!raw.root)
        inconc('缺锁定命令目录', 'the run has no locked command tree', '产品包作者');
    const counts = new Map<string, { count: number; planned: number }>();
    for (const { identity: id } of sourceCommands) {
        const k = canonicalJson([id.tree_root, id.path, id.signature]), row = counts.get(k) ?? { count: 0, planned: 0 };
        row.count++;
        counts.set(k, row);
    }
    for (const { identity: id } of actualCommands) {
        const row = counts.get(canonicalJson([id.tree_root, id.path, id.signature]));
        if (row) row.planned++;
    }
    for (const [id, row] of counts)
        if (row.planned < row.count) {
            // The step whose rows have the command no more: another step of the author can have the same one and keep it.
            const [, path] = JSON.parse(id), has = (among: typeof sourceCommands, atom: string) => among.some(c => c.atom === atom && canonicalJson([c.identity.tree_root, c.identity.path, c.identity.signature]) === id);
            const at = actions.findIndex(a => a.adaptation && has(sourceCommands, a.atom_id) && !has(actualCommands, a.atom_id)), step = actions[at]?.atom_id;
            bad('atom_dropped', '可以改参数，不可以删命令', `the command ${path} of the author${step === undefined ? '' : ` in ${step}`} is left out: it stands ${row.count} time(s) in the test case and ${row.planned} time(s) in the record. Its arguments may be adapted, the command stays`, at < 0 ? '/record' : `/record/test_inputs/actions/${at}/adaptation`, { identity: id, required_count: row.count, planned_count: row.planned, missing_count: row.count - row.planned }, '');
        }
    if (out.length) {
        const status = out.some(o => o.verdict === 'fail') ? 'fail' : 'inconc';
        for (const o of out) o.data = { ...o.data, status };
        return out;
    }
    if (record.status !== 'pass')
        return [recomposeOut('fail', '实际覆盖、来源与原文、输入改写、预期结果与后置条件均完整，状态应为 pass；重组者重新提交前修正状态', { code: 'recompose.atom_dropped', data: { status: 'pass', english: `status is ${shown(record.status)}, although coverage, sources, texts, adapted inputs, expected results and postconditions are complete; allowed for such a record: "pass"` } })];
    return [recomposeOut('pass', '重组结构、原文溯源、输入动作、预期结果判断与后置条件已检查；预置条件状态与缺口是模型判断，交给脚本编写', { data: { schema: T.record, status: 'pass', coverage: { total: ids.length, mapped: ids.length, unmapped: [] }, reviews }, judgment_sources: ['/record/0'] })];
}
