export const SCOPE_RULINGS_ORIGIN = 'scope.md';

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function detectCaseHeadingMarkers(headingText: string): string[] {
  const markers: string[] = [];
  const autoidMatches = headingText.match(/(?:^|[^\d])(\d{10,})(?=[^\d]|$)/g) ?? [];
  for (const m of autoidMatches) {
    const digits = /\d{10,}/.exec(m);
    if (digits) markers.push(digits[0]);
  }
  const docMatches = headingText.match(/\bdoc-\d+:c-\d+\b/g) ?? [];
  markers.push(...docMatches);
  const itemMatches = headingText.match(/\bitem_[A-Za-z0-9_-]+\b/g) ?? [];
  markers.push(...itemMatches);
  const casePrefix = /\bcase[:_-]([A-Za-z0-9_-]+)\b/i.exec(headingText);
  if (casePrefix) markers.push(casePrefix[1]);
  const explicitZh = /^(?:用例|条目)\s+([A-Za-z0-9_-]{2,})\b/.exec(headingText.trim());
  if (explicitZh) markers.push(explicitZh[1]);
  const explicitEn = /^case\s+([A-Za-z0-9_:-]*[\d_:-][A-Za-z0-9_:-]*)\b/i.exec(headingText.trim());
  if (explicitEn) markers.push(explicitEn[1]);
  const bareIdx = /^(\d{1,3})(?=$|[\s（(\[：:、-])/.exec(headingText.trim());
  if (bareIdx) markers.push(bareIdx[1]);
  return [...new Set(markers)];
}

/** The lines of scope.md that belong to one of these cases, or to all of them (`fallbackTarget`). What stands under any other heading or in a fence belongs to nobody. */
function* linesOfCases(scopeText: string, caseIds: ReadonlySet<string>, fallbackTarget: string): Generator<{target: string; line: string}> {
  let target: string | null = null;
  let fence: string | null = null;
  for (const line of scopeText.replace(/\r\n/g, '\n').split('\n')) {
    const delimiter = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (delimiter) { if (fence === null) fence = delimiter; else if (delimiter[0] === fence[0] && delimiter.length >= fence.length) fence = null; continue; }
    if (fence !== null) continue;
    const heading = /^#{1,6} +(.+?)\s*$/.exec(line);
    if (heading) {
      const text = heading[1];
      target = text === '全局' || text === 'Global' ? fallbackTarget : null;
      const declared = text.startsWith('用例 ') ? text.slice(3) : text.startsWith('Case ') ? text.slice(5) : text;
      for (const id of caseIds) {
        if (
          declared === id ||
          declared.startsWith(id + ' ') ||
          (declared.startsWith(id + '（') && declared.endsWith('）')) ||
          (declared.startsWith(id + '(') && declared.endsWith(')'))
        ) {
          target = id;
          break;
        }
      }
      continue;
    }
    if (target !== null) yield {target, line};
  }
}

export function extractScopeUserRulings(scopeText: string, caseIds: ReadonlySet<string>, fallbackTarget: string): Array<{target: string; ruling: string}> {
  const result: Array<{target: string; ruling: string}> = [];
  const seen = new Set<string>();
  for (const {target, line} of linesOfCases(scopeText, caseIds, fallbackTarget)) {
    const marked = /^ {0,3}(?:[-*+] +)?((?:User decision: |(?:用户决定|使用者决定)[：:]).+)$/.exec(line);
    if (!marked) continue;
    // The colon of either width is the user's: a line with the narrow one was no decision, and the launch asked for it again.
    const ruling = marked[1]!.replace(/^(用户决定|使用者决定):/, '$1：'), key = JSON.stringify([target, ruling]);
    if (!seen.has(key)) { seen.add(key); result.push({target, ruling}); }
  }
  return result;
}

/** A user decision with the registered word of what it says: the failure of the case is a defect of the device. The words after it are the user's, for people to read. */
const DEVICE_DEFECT = /^ {0,3}(?:[-*+] +)?(?:User decision \(device defect\):|(?:用户决定|使用者决定)[（(]设备缺陷[）)][：:])\s*(\S.*?)\s*$/;
/**
 * The user's own words by which the failure of a case is a defect of the device, from the lines of scope.md with the registered one. Only the case's own section holds such a line: what is said of the whole mind map is no word
 * on the failure of a case. The ruling lasts as long as its line stands there.
 */
export function deviceDefectRulings(scopeText: string, caseIds: ReadonlySet<string>): string[] {
  return [...new Set([...linesOfCases(scopeText, caseIds, '')].flatMap(({target, line}) => (target === '' ? [] : DEVICE_DEFECT.exec(line)?.[1] ?? [])))];
}
