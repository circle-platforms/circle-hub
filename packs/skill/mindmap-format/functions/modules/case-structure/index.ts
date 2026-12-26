import { createHash } from 'node:crypto';
import POLICY from './policy.json' with { type: 'json' };

const isRecord = (v: unknown): v is { [k: string]: unknown } => typeof v === 'object' && v !== null && !Array.isArray(v);
const sha256Hex = (v: Uint8Array | string) => createHash('sha256').update(v).digest('hex');

export type CaseRule = 'tagged' | 'marked';
export interface AuthorAtom { id: string; kind: (typeof POLICY.atom_kinds)[number]; text: string; content: string; reference: string; selector: string; node_id: string | null; start: number; end: number; labels: string[]; explicit_labels: string[]; number_label: string | null; after: string[] }
export interface StructureCase { id: string; autoid: string | null; selector: string; depth: number; layout: string | null; eligible: boolean; atoms: AuthorAtom[]; missing: string[]; excluded: string[]; node: number }
export interface StructureReport { schema: string; cases: StructureCase[]; unclassified: Array<{ selector: string; missing: string; next_action: string }> }
/** What the author wrote once for every case below a node of the map: a leaf beside them that he marked as a precondition, or declared a note. `depth`: the level of the path of such a case that it stands under, the root at 0. */
export interface BranchNote { text: string; reference: string; node_id: string | null; depth: number }
export interface ReadMindmapCase extends StructureCase {
  case_id: string; duplicate_node_id: boolean; title: string; path: string[]; tags: string[]; priority: string | null; auto: string | null; negative: boolean;
  steps: Array<{ text: string; expected: string[] }>; expected: string[]; expected_nodes: Array<{ text: string; selector: string | null; declaration?: unknown }>;
  authored_autoid: unknown; unnumbered: boolean; malformed_autoid: boolean; in_rule: boolean;
  /** Absent where nothing is written for a branch the case is in. */
  branch_notes?: BranchNote[];
}
export interface ReadMindmapModule { selector: string; id: string | null; title: string; depth: number; priority: string | null; cases: number; automated: number; unnumbered: number; excluded: number }
export interface ReadMindmapProblem { code: string; selector: string; node_id: string | null; message: string; next_action: string }
export interface ReadMindmapReport {
  schema: 'mindmap-read@1'; document_id: string; source_sha256: string; rule: CaseRule; rule_summary: string; marked_only: number; candidates: number;
  modules: ReadMindmapModule[]; cases: ReadMindmapCase[]; unclassified: StructureReport['unclassified']; problems: ReadMindmapProblem[];
  imprecise_autoids: Array<{ node: string; selector: string | null; pointer: string }>; unnumbered_autoids: Array<{ selector: string; node_id: string }>; malformed_autoids: Array<{ selector: string; value: unknown }>; duplicate_autoids: string[]; structure: StructureReport;
}

const declared = (v: unknown) => v !== undefined && v !== null && v !== '';
const white = (c: string) => c === ' ' || c === '\t' || c === '\r';
const ident = (s: string) => s.length > 0 && [...s].every((c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '_' || c === '-');
const metaStr = (v: unknown): string | null => typeof v === 'string' ? v : typeof v === 'boolean' || (typeof v === 'number' && Number.isSafeInteger(v)) ? String(v) : null;
const tagsOf = (d: Record<string, unknown>) => Array.isArray(d.resource) ? d.resource.filter((t): t is string => typeof t === 'string' && t.trim() !== '').map((t) => t.trim()) : [];
const isLeaf = (n: unknown): boolean => !(isRecord(n) && Array.isArray(n.children) && n.children.length);
/**
 * A leaf with words that the author marked as a precondition with the priority of the template, or declared a note. The mark is what tells it from a case he left unfinished. A number, an
 * automation flag or another declared role is stronger; a tag is not, for preconditions carry the tag of a version too. A leaf without a mark cannot be told apart, and stays unclassified.
 */
function isNote(n: unknown): boolean {
  if (!isRecord(n) || !isLeaf(n) || typeof n.text !== 'string' || n.text.trim() === '') return false;
  const data = isRecord(n.data) ? n.data : {}, role = String(data.compile_role);
  return !declared(data.autoid) && !declared(data.auto) && (POLICY.node_roles.includes(role) ? role === 'note' : Number(data.priority) === POLICY.precondition_priority);
}
function lineStarts(text: string) { const out = [0]; for (let i = 0; i < text.length; i++) if (text[i] === '\n') out.push(i + 1); return out; }
/** A line that begins with an IPv4 address has no list number: 192.0.2.9 was read as item 192, and the address that was left is none the author wrote. */
const ADDRESS = /\d{1,3}(?:\.\d{1,3}){3}(?![\d.])/y;
function numberEnd(text: string, start: number) { let at = start; while (white(text[at] ?? '')) at++; ADDRESS.lastIndex = at; if (ADDRESS.test(text)) return null; const first = at; while (text[at] >= '0' && text[at] <= '9') at++; return at > first && POLICY.number_separators.includes(text[at]) ? at + 1 : null; }
function numberLabel(text: string, start: number) { const end = numberEnd(text, start); if (end === null) return null; let at = start; while (white(text[at] ?? '')) at++; return text.slice(at, end - 1); }
/**
 * A label stands in brackets, and authors write the full-width ones of a Chinese keyboard as well: with [check1] alone read, two results in one cell behind 【check1】 and 【check2】 were one, and a plan that checked the first of them passed.
 * In these a heading such as 【IPv6】 stands too. So a word in them is a label only where the case has it at both ends, behind an action and before an expected result (Counts).
 */
type Counts = (open: string, label: string) => boolean;
const CLOSES: Readonly<Record<string, string>> = { '[': ']', '【': '】' }, OPENS: Readonly<Record<string, string>> = { ']': '[', '】': '【' };
function leadingLabel(text: string, start: number, counts: Counts) { let at = start; while (white(text[at] ?? '')) at++; const close = CLOSES[text[at] ?? '']; if (close === undefined) return null; const end = text.indexOf(close, at + 1); return end >= 0 && ident(text.slice(at + 1, end)) && counts(text[at], text.slice(at + 1, end)) ? { label: text.slice(at + 1, end), end: end + 1 } : null; }
function trailingLabels(text: string, counts: Counts) { const labels: string[] = []; let end = text.length; while (end && white(text[end - 1])) end--; for (let open = OPENS[text[end - 1] ?? '']; open !== undefined; open = OPENS[text[end - 1] ?? '']) { const at = text.lastIndexOf(open, end - 1), label = text.slice(at + 1, end - 1); if (at < 0 || !ident(label) || !counts(open, label)) break; labels.unshift(label); end = at; while (end && white(text[end - 1])) end--; } return { labels, end }; }

/** Which words in brackets are labels in a case with these texts. */
function labelsIn(texts: readonly string[]): Counts {
  const lines = texts.flatMap((text) => text.split('\n')), any: Counts = () => true;
  const before = new Set(lines.map((line) => leadingLabel(line, 0, any)?.label)), behind = new Set(lines.flatMap((line) => trailingLabels(line, any).labels));
  return (open, label) => open === '[' || before.has(label) && behind.has(label);
}

export function rootDocumentId(model: unknown): string {
  const nodes = isRecord(model) && Array.isArray(model.nodes) ? model.nodes.filter(isRecord) : [];
  const root = nodes[0];
  if (root && isRecord(root.data) && typeof root.data.id === 'string' && root.data.id !== '') return root.data.id;
  if (root && typeof root.id === 'string' && root.id !== '') return root.id;
  const seen = new Set<number>();
  const encode = (index: number): string => { const n = nodes[index]; if (!n || seen.has(index)) return 'null'; seen.add(index); const ch = Array.isArray(n.children) ? n.children.filter((c): c is number => typeof c === 'number') : []; return `{"children":[${ch.map(encode).join(',')}],"text":${JSON.stringify(typeof n.text === 'string' ? n.text : '')}}`; };
  return 'tree-' + sha256Hex(nodes.length ? encode(0) : 'null');
}

export function documentIdOf(external: string | null | { external?: unknown; meta?: unknown; model?: unknown }, meta?: { [k: string]: unknown } | null, rootId?: string | null): string {
  if (isRecord(external)) return documentIdOf(typeof external.external === 'string' ? external.external : null, isRecord(external.meta) ? external.meta : null, rootDocumentId(external.model));
  const matched = typeof external === 'string' ? /^agile:mindmap:([^@]+)/.exec(external) : null;
  if (matched !== null) return matched[1]!;
  return meta && typeof meta.id === 'string' && meta.id !== '' ? meta.id : rootId ?? 'document';
}

export function readMindmapCases(input: { model: unknown; sha256?: string; external?: string | null; rule?: CaseRule; depths?: number[]; autoid_pattern?: string; autoid?: string }): ReadMindmapReport {
  const rule: CaseRule = input.rule === 'tagged' ? 'tagged' : 'marked', sha = typeof input.sha256 === 'string' ? input.sha256 : '', model = input.model;
  let autoidRegex: RegExp | null = null;
  if (input.autoid_pattern !== undefined) try { autoidRegex = new RegExp(input.autoid_pattern, 'u'); } catch { throw new Error(`autoid_pattern 不是有效正则表达式：${input.autoid_pattern}；请传入合法的有锚点正则表达式后重试`); }
  const structure: StructureReport = { schema: POLICY.schema, cases: [], unclassified: [] };
  const docId = documentIdOf(input.external ?? null, isRecord(model) && isRecord(model.meta) ? model.meta : null, rootDocumentId(model));
  if (!isRecord(model) || !Array.isArray(model.nodes)) {
    structure.unclassified.push({ selector: '', missing: '缺完整脑图结构模型', next_action: '作者按已声明格式重新导出完整脑图' });
    return { schema: 'mindmap-read@1', document_id: docId, source_sha256: sha, rule, rule_summary: `用例规则：${rule === 'marked' ? '标签或标记' : '只认标签'}；其中 0 个只靠标记识别（没有标签）`, marked_only: 0, candidates: 0, modules: [], cases: [], unclassified: structure.unclassified, problems: [{ code: 'invalid_model', selector: '', node_id: null, message: '缺完整脑图结构模型', next_action: '作者按已声明格式重新导出完整脑图' }], imprecise_autoids: [], unnumbered_autoids: [], malformed_autoids: [], duplicate_autoids: [], structure };
  }
  const nodes = model.nodes as any[], seen = new Set<number>(), active = new Set<number>(), parents = new Map<number, number>(), nodeIdCounts = new Map<string, number>();
  const candidates: Array<{ index: number; depth: number; parentCase: number | null }> = [], marked: Array<{ index: number; depth: number }> = [], notes = new Map<number, BranchNote[]>();
  for (const n of nodes) if (isRecord(n) && isRecord(n.data) && typeof n.data.id === 'string' && n.data.id !== '') nodeIdCounts.set(n.data.id, (nodeIdCounts.get(n.data.id) ?? 0) + 1);
  const undetermined = (n: any, depth: number) => { if ((!input.depths || input.depths.includes(depth)) && !POLICY.node_roles.includes(String(isRecord(n.data) ? n.data.compile_role : undefined))) structure.unclassified.push({ selector: typeof n.selector === 'string' ? n.selector : '', missing: '叶节点缺用例身份或角色声明，不能把它静默当注记', next_action: '作者明确 compile_role 或自动化编号后重读' }); };
  const walk = (index: number, depth: number, parentCase: number | null) => {
    const n = nodes[index];
    if (!isRecord(n) || active.has(index) || seen.has(index) || depth > POLICY.maximum_depth) { structure.unclassified.push({ selector: typeof n?.selector === 'string' ? n.selector : '', missing: '节点重复访问、循环或超出声明深度', next_action: '作者修正节点结构后重读' }); return; }
    seen.add(index); active.add(index);
    const data = isRecord(n.data) ? n.data : {};
    const note = isNote(n), candidate = !note && (data.compile_role === 'case' || declared(data.autoid) || declared(data.auto) || (Array.isArray(data.resource) && data.resource.length > 0) || data.priority === 2 || data.priority === '2');
    if (candidate) candidates.push({ index, depth, parentCase });
    // A marked leaf below a case is a precondition of that case, and an action atom of it.
    else if (note) { if (parentCase === null) marked.push({ index, depth }); }
    else if (isLeaf(n) && parentCase === null) undetermined(n, depth);
    for (const child of Array.isArray(n.children) ? n.children : []) if (Number.isSafeInteger(child)) { if (!parents.has(child)) parents.set(child, index); walk(child, depth + 1, candidate ? index : parentCase); }
    active.delete(index);
  };
  if (nodes.length) walk(0, 0, null);
  // A note is written for the cases below its parent. Where there are none it would reach nobody, so the leaf is reported like any other that is undetermined.
  const above = new Set<number>();
  for (const { index } of candidates) for (let at = parents.get(index); at !== undefined && !above.has(at); at = parents.get(at)) above.add(at);
  for (const { index, depth } of marked) {
    const n = nodes[index], under = parents.get(index);
    if (under === undefined || !above.has(under)) { undetermined(n, depth); continue; }
    const beside = notes.get(under) ?? [];
    beside.push({ text: n.text, reference: `src:${sha}/kityminder@1/${typeof n.selector === 'string' ? n.selector : ''}`, node_id: isRecord(n.data) && typeof n.data.id === 'string' && n.data.id !== '' ? n.data.id : null, depth: depth - 1 });
    notes.set(under, beside);
  }
  const candidateSet = new Set(candidates.map((c) => c.index)), impreciseAutoids: ReadMindmapReport['imprecise_autoids'] = [], allCases: ReadMindmapCase[] = [];
  for (const c of candidates) {
    const node = nodes[c.index], data = isRecord(node.data) ? node.data : {}, missing: string[] = [], excluded: string[] = [], selector = typeof node.selector === 'string' ? node.selector : '';
    const autoid = typeof data.autoid === 'string' && data.autoid.length ? data.autoid : typeof data.autoid === 'number' && Number.isSafeInteger(data.autoid) ? String(data.autoid) : null;
    const nodeId = typeof data.id === 'string' && data.id !== '' ? data.id : null, caseId = nodeId ?? `n${c.index}`;
    if (typeof data.autoid === 'number' && !Number.isSafeInteger(data.autoid)) impreciseAutoids.push({ pointer: `/nodes/${c.index}/data/autoid`, node: caseId, selector: typeof node.selector === 'string' ? node.selector : null });
    if (!autoid) missing.push('缺原始自动化编号；作者补文字 autoid 后重读');
    if (!selector) missing.push('缺稳定节点选择器；作者重新导出完整脑图');
    if (Object.hasOwn(data, 'auto') && data.auto !== null && data.auto !== '') { if ((POLICY.auto_excluded as unknown[]).includes(data.auto)) excluded.push('作者显式声明不自动化'); else if (!(POLICY.auto_allowed as unknown[]).includes(data.auto)) missing.push('auto 不在声明闭集；作者明确自动化标记后重读'); }
    if (input.depths && !input.depths.includes(c.depth)) excluded.push('不在本轮声明的用例深度');
    if (c.parentCase !== null || candidates.some((o) => o.parentCase === c.index)) missing.push('嵌套用例的独立边界未声明；作者拆开或明确独立用例边界');
    const leaf = (n: any) => Array.isArray(n?.children) && n.children.length === 0;
    const children = (node.children ?? []).map((i: number) => nodes[i]).filter(isRecord);
    const preconditions = children.filter((n: any) => leaf(n) && Number(n?.data?.priority) === POLICY.precondition_priority), body = children.filter((n: any) => !preconditions.includes(n));
    const allLeaves = body.length > 0 && body.every(leaf), allSteps = body.length > 0 && body.every((n: any) => Array.isArray(n?.children) && n.children.length > 0 && n.children.every((i: number) => nodes[i]?.children?.length === 0)), anyStep = body.some((n: any) => !leaf(n));
    let layout = typeof data.compile_layout === 'string' ? data.compile_layout : allLeaves ? POLICY.layouts[0] : allSteps ? POLICY.layouts[1] : anyStep ? POLICY.layouts[2] : null;
    if (!layout || !POLICY.layouts.includes(layout) || (layout === POLICY.layouts[0] && !allLeaves) || (layout === POLICY.layouts[1] && !allSteps) || (layout === POLICY.layouts[2] && !anyStep)) { missing.push(body.length ? '声明的布局与节点结构不符；作者改 compile_layout 或节点后重读' : '用例节点下没有动作或预期结果；作者在脑图里补节点后重读'); layout = null; }
    const atoms: AuthorAtom[] = [], expectedAtomNodes = new Map<string, { text: string; selector: string | null; declaration?: unknown }>(), sourceRef = (sel: string) => `src:${sha}/kityminder@1/${sel}`;
    let blank = false;
    const textsOf = (n: any): string[] => [typeof n?.text === 'string' ? n.text : '', ...(Array.isArray(n?.children) ? n.children : []).flatMap((i: number) => textsOf(nodes[i]))], counts = labelsIn(textsOf(node));
    const take = (n: any, kind: AuthorAtom['kind'], after: AuthorAtom[]) => {
      const text = typeof n.text === 'string' ? n.text : '', sel = typeof n.selector === 'string' ? n.selector : '';
      // A node with blanks alone says nothing, and no plan could quote it: where the case has another expected result it asks for none.
      if (kind === 'expectation' && text.length && !/[^ \t\r\n]/.test(text)) { blank = true; return []; }
      if (kind === 'expectation' && !expectedAtomNodes.has(sel)) expectedAtomNodes.set(sel, { text, selector: sel || null, ...(isRecord(n.data) && Object.hasOwn(n.data, 'assertion') ? { declaration: n.data.assertion } : {}) });
      if (!text.length) { missing.push('存在空的用例原句；作者补完整原文'); return []; }
      const starts = lineStarts(text), cuts = kind === 'intent' ? [0] : kind === 'action' ? ((s) => s.length ? [...new Set([0, ...s])] : starts)(starts.filter((at) => numberEnd(text, at) !== null)) : ((s) => s.length ? [...new Set([0, ...s])] : [0])(starts.filter((at) => leadingLabel(text, at, counts) !== null || numberEnd(text, at) !== null));
      const out: AuthorAtom[] = [];
      for (let k = 0; k < cuts.length; k++) {
        const start = cuts[k], end = k + 1 < cuts.length ? cuts[k + 1] : text.length, raw = text.slice(start, end);
        if (!raw.split('').some((ch: string) => !white(ch) && ch !== '\n')) continue;
        let contentStart = start, contentEnd = end;
        const lead = kind === 'action' ? numberEnd(text, start) : kind === 'expectation' ? (leadingLabel(text, start, counts)?.end ?? numberEnd(text, start)) : null;
        if (lead !== null && lead !== undefined) contentStart = lead;
        while (contentStart < contentEnd && white(text[contentStart])) contentStart++;
        while (contentEnd > contentStart && (white(text[contentEnd - 1]) || text[contentEnd - 1] === '\n')) contentEnd--;
        const tail = kind === 'action' ? trailingLabels(text.slice(contentStart, contentEnd), counts) : null;
        if (tail) contentEnd = contentStart + tail.end;
        const number = numberLabel(text, start), labels = kind === 'intent' ? [] : kind === 'action' ? [...new Set([...(number ? [number] : []), ...(tail?.labels ?? [])])] : leadingLabel(text, start, counts)?.label ? [leadingLabel(text, start, counts)!.label] : number ? [number] : [];
        const a: AuthorAtom = { id: 'a' + (atoms.length + 1), kind, text: raw, content: text.slice(contentStart, contentEnd), selector: sel, reference: sourceRef(sel), node_id: typeof n.data?.id === 'string' ? n.data.id : null, start, end, labels, explicit_labels: tail?.labels ?? [], number_label: number, after: [] };
        if (kind === 'expectation') {
          const explicit = typeof n.data?.step_ref === 'string' ? n.data.step_ref : null;
          let matches = explicit ? after.filter((x) => x.labels.includes(explicit) || x.node_id === explicit) : labels.length ? after.filter((x) => x.labels.some((l) => labels.includes(l))) : after.length === 1 ? after : [];
          if (!explicit && !matches.length && after.length === 1 && !after[0].explicit_labels.length && (!number || after[0].number_label === number || after[0].number_label === null)) matches = after;
          const wholeStep = !explicit && !(n.data && Object.hasOwn(n.data, 'step_ref')) && !labels.length && !number && !matches.length && after.length > 1;
          if (wholeStep) matches = after;
          if (n.data && Object.hasOwn(n.data, 'step_ref') && typeof n.data.step_ref !== 'string') { matches = []; missing.push('step_ref 必须是声明的文字标识符；作者修正结构字段'); }
          a.after = matches.map((x) => x.id);
          if (matches.length !== 1 && !wholeStep) missing.push('预期结果 ' + a.id + ' 缺作者动作定位；作者补 step_ref 或方括号定位后重读');
        }
        atoms.push(a); out.push(a);
      }
      return out;
    };
    const step = (n: any) => { const acts = take(n, 'action', []); for (const i of Array.isArray(n.children) ? n.children : []) if (isRecord(nodes[i])) leaf(nodes[i]) ? take(nodes[i], 'expectation', acts) : step(nodes[i]); };
    if (layout === POLICY.layouts[0]) { for (const ch of preconditions) take(ch, 'action', []); const acts = take(node, 'action', []); for (const ch of body) take(ch, 'expectation', acts); }
    else if (layout !== null) { take(node, 'intent', []); for (const ch of children) leaf(ch) ? take(ch, 'action', []) : step(ch); }
    if (blank && !atoms.some((a) => a.kind === 'expectation')) missing.push('存在空的用例原句；作者补完整原文');
    const steps: Array<{ text: string; expected: string[] }> = [], expected: string[] = [], expectedNodes: ReadMindmapCase['expected_nodes'] = [];
    for (const ch of children) {
      const chChildren = Array.isArray(ch.children) ? ch.children.filter((i: unknown): i is number => typeof i === 'number' && isRecord(nodes[i])) : [];
      if (chChildren.length === 0) { const line = typeof ch.text === 'string' ? ch.text : ''; if (line !== '') { expected.push(line); expectedNodes.push({ text: line, selector: typeof ch.selector === 'string' ? ch.selector : null, ...(isRecord(ch.data) && Object.hasOwn(ch.data, 'assertion') ? { declaration: ch.data.assertion } : {}) }); } }
      else { const stepExp: string[] = []; for (const li of chChildren) { const lf = nodes[li], line = typeof lf?.text === 'string' ? lf.text : ''; if (line !== '') { stepExp.push(line); expectedNodes.push({ text: line, selector: typeof lf.selector === 'string' ? lf.selector : null, ...(isRecord(lf.data) && Object.hasOwn(lf.data, 'assertion') ? { declaration: lf.data.assertion } : {}) }); } } steps.push({ text: typeof ch.text === 'string' ? ch.text : '', expected: stepExp }); }
    }
    if (steps.length === 0 && expected.length === 1) { steps.push({ text: typeof node.text === 'string' ? node.text : '', expected: [...expected] }); expected.length = 0; }
    const path: string[] = [], branches: BranchNote[][] = [];
    for (let at: number | undefined = c.index, guard = 0; at !== undefined && guard <= parents.size; guard++) { const p = nodes[at]; path.unshift(isRecord(p) && typeof p.text === 'string' ? p.text : ''); const own = notes.get(at); if (own) branches.unshift(own); at = parents.get(at); }
    const tags = tagsOf(data), authored = data.autoid, unnumbered = authored === undefined || authored === null || authored === '';
    const malformed = !unnumbered && autoidRegex !== null && !(autoid !== null && autoidRegex.test(autoid));
    const sCase: StructureCase = { id: typeof data.id === 'string' ? data.id : selector, autoid, selector, depth: c.depth, layout, eligible: missing.length === 0 && excluded.length === 0, atoms, missing: [...new Set(missing)], excluded, node: c.index };
    structure.cases.push(sCase);
    allCases.push({ ...sCase, ...(branches.length ? { branch_notes: branches.flat() } : {}), case_id: caseId, duplicate_node_id: nodeId !== null && (nodeIdCounts.get(nodeId) ?? 0) > 1, title: typeof node.text === 'string' ? node.text : '', path, tags, priority: metaStr(data.priority), auto: metaStr(data.auto), negative: data.negative === true, steps, expected, expected_nodes: expectedAtomNodes.size > 0 ? [...expectedAtomNodes.values()] : expectedNodes, authored_autoid: authored, unnumbered, malformed_autoid: malformed, in_rule: rule === 'marked' || tags.length > 0 });
  }
  const dupSet = new Set(structure.cases.filter((c) => c.autoid !== null && structure.cases.filter((o) => o.autoid === c.autoid).length > 1).map((c) => c.autoid!));
  for (const s of structure.cases) {
    if (s.autoid !== null && dupSet.has(s.autoid)) { s.eligible = false; s.missing.push('自动化编号在原件里重复；作者修正编号后重读'); }
    for (const m of s.missing) structure.unclassified.push({ selector: s.selector, missing: m, next_action: '作者按节点报告补声明后重读；模型不能静默略过' });
  }
  const markedOnly = allCases.filter((c) => c.in_rule && c.tags.length === 0).length, skippedCandidates = rule === 'tagged' ? allCases.filter((c) => !c.in_rule && (c.priority === '2' || c.tags.length > 0)).length : 0;
  const inRuleAll = allCases.filter((c) => c.in_rule), filteredCases = input.autoid !== undefined ? inRuleAll.filter((c) => c.autoid === input.autoid) : inRuleAll, modMap = new Map<number, ReadMindmapModule>();
  for (const c of inRuleAll) for (let at = parents.get(c.node); at !== undefined && at !== 0; at = parents.get(at)) {
    if (candidateSet.has(at) || !isRecord(nodes[at])) continue;
    const mn = nodes[at], md = isRecord(mn.data) ? mn.data : {};
    let mod = modMap.get(at);
    if (!mod) { mod = { selector: typeof mn.selector === 'string' ? mn.selector : `i/${at}`, id: typeof md.id === 'string' ? md.id : null, title: typeof mn.text === 'string' ? mn.text : '', depth: c.depth > 0 ? Math.max(1, c.path.length - 1) : 1, priority: metaStr(md.priority), cases: 0, automated: 0, unnumbered: 0, excluded: 0 }; modMap.set(at, mod); }
    mod.cases += 1; if (c.excluded.length) mod.excluded += 1; else if (c.unnumbered) mod.unnumbered += 1; else if (!c.malformed_autoid) mod.automated += 1;
  }
  const activeCases = inRuleAll.filter((c) => !c.excluded.length), unnumberedList = activeCases.filter((c) => c.unnumbered).map((c) => ({ selector: c.selector, node_id: c.case_id })), malformedList = activeCases.filter((c) => c.malformed_autoid).map((c) => ({ selector: c.selector, value: c.authored_autoid })), dupActiveIds = [...new Set(activeCases.filter((c) => c.autoid !== null && activeCases.filter((o) => o.autoid === c.autoid).length > 1).map((c) => c.autoid!))];
  const problems: ReadMindmapProblem[] = [
    ...impreciseAutoids.map((i) => ({ code: 'autoid_imprecise', selector: i.selector ?? '', node_id: i.node, message: `${i.pointer} autoid 数值超出安全整数范围`, next_action: '从原件以文本重新导出或填写文字 autoid' })),
    ...allCases.flatMap((c) => c.missing.map((msg) => ({ code: dupSet.has(c.autoid ?? '') && msg.includes('重复') ? 'autoid_duplicate' : 'case_structure', selector: c.selector, node_id: c.case_id, message: msg, next_action: '作者按节点声明改正脑图后重读' }))),
    ...malformedList.map((m) => ({ code: 'autoid_malformed', selector: m.selector, node_id: null, message: `autoid ${JSON.stringify(m.value)} 不符合配置格式`, next_action: '按配置格式修正节点 autoid 后重读' })),
    ...structure.unclassified.filter((u) => !allCases.some((c) => c.selector === u.selector && c.missing.includes(u.missing))).map((u) => ({ code: 'leaf_unclassified', selector: u.selector, node_id: null, message: u.missing, next_action: u.next_action })),
  ];
  return { schema: 'mindmap-read@1', document_id: docId, source_sha256: sha, rule, rule_summary: `用例规则：${rule === 'marked' ? '标签或标记' : '只认标签'}；其中 ${markedOnly} 个只靠标记识别（没有标签）`, marked_only: markedOnly, candidates: skippedCandidates, modules: [...modMap.entries()].sort(([a], [b]) => a - b).map(([, m]) => m), cases: filteredCases, unclassified: structure.unclassified, problems, imprecise_autoids: impreciseAutoids, unnumbered_autoids: unnumberedList, malformed_autoids: malformedList, duplicate_autoids: dupActiveIds, structure };
}
export function analyzeStructure(model: unknown, sha: string, depths?: number[]): StructureReport { return readMindmapCases({ model, sha256: sha, rule: 'marked', depths }).structure; }
