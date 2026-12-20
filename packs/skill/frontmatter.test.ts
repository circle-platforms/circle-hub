import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const SKILLS: ReadonlyArray<[string, string]> = [
  ['skill/adoc-format/SKILL.md', 'adoc-format'],
  ['skill/case-fidelity/SKILL.md', 'case-fidelity'],
  ['skill/command-tools/SKILL.md', 'command-tools'],
  ['skill/docx-format/SKILL.md', 'docx-format'],
  ['skill/failure-attribution/SKILL.md', 'failure-attribution'],
  ['skill/html-format/SKILL.md', 'html-format'],
  ['skill/hub-doc/SKILL.md', 'hub-doc'],
  ['skill/hub-observability/SKILL.md', 'hub-observability'],
  ['skill/jev-judge/SKILL.md', 'jev-judge'],
  ['skill/judge-tools/SKILL.md', 'judge-tools'],
  ['skill/mindmap-format/SKILL.md', 'mindmap-format'],
  ['skill/plumb/SKILL.md', 'plumb'],
  ['skill/run-tools/SKILL.md', 'run-tools'],
  ['skill/runner-workbook/SKILL.md', 'runner-workbook'],
  ['skill/workbook-format/SKILL.md', 'workbook-format'],
  ['skill/write-agent-messages/SKILL.md', 'write-agent-messages'],
  ['skill/xml-format/SKILL.md', 'xml-format'],
  ['workflow/bed-install/SKILL.md', 'bed-install'],
  ['workflow/case-compile/SKILL.md', 'case-compile'],
  ['workflow/case-compile/adjudicate/SKILL.md', 'recompose-adjudication'],
  ['workflow/case-compile/authority/SKILL.md', 'recompose-authority'],
  ['workflow/case-compile/recompose/SKILL.md', 'recompose'],
  ['workflow/case-compile/review/SKILL.md', 'case-compile-criterion-review'],
  ['workflow/case-location/SKILL.md', 'case-location'],
  ['workflow/case-review/SKILL.md', 'case-review'],
  ['workflow/case-review-report/SKILL.md', 'case-review-report'],
  ['workflow/case-review-verify/SKILL.md', 'case-review-verify'],
  ['workflow/criterion-review/SKILL.md', 'criterion-review'],
  ['workflow/defect-to-case/SKILL.md', 'defect-to-case'],
  ['workflow/knowledge-contribution/SKILL.md', 'knowledge-contribution'],
  ['workflow/knowledge-contribution/tools/jev/SKILL.md', 'jev'],
  ['workflow/knowledge-contribution/tools/operation-capture/SKILL.md', 'operation-capture'],
  ['workflow/knowledge-flow/SKILL.md', 'knowledge-flow'],
  ['workflow/maintenance-sweep/SKILL.md', 'maintenance-sweep'],
  ['workflow/quality-board/SKILL.md', 'quality-board'],
  ['workflow/regression-scope/SKILL.md', 'regression-scope'],
  ['workflow/source-read/SKILL.md', 'source-read'],
  ['workflow/story-traceability/SKILL.md', 'story-traceability'],
  ['workflow/template-gap/SKILL.md', 'template-gap'],
  ['workflow/test-bed/SKILL.md', 'test-bed'],
  ['workflow/traceability/SKILL.md', 'traceability'],
];

function unwrapYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return JSON.parse(trimmed) as string;
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replaceAll("''", "'");
  }
  return trimmed;
}

test('every skill a client loads names itself and gives a bilingual English-purpose + Chinese-trigger description', () => {
  const seen = new Set<string>();
  for (const [path, name] of SKILLS) {
    const text = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
    // Decision 382: the compile workflow also registers the hooks that govern restarts.
    const head = name === 'case-compile'
      ? /^---\nname: ([^\n]+)\ndescription: ([^\n]+)\nhooks: (\{[^\n]+\})\n---\n/.exec(text)
      : /^---\nname: ([^\n]+)\ndescription: ([^\n]+)\n---\n/.exec(text);
    assert.ok(head, `${path}: frontmatter`);
    if (name === 'case-compile') assert.deepEqual(Object.keys(JSON.parse(head[3]!)).sort(), ['PreToolUse', 'Stop', 'UserPromptSubmit']);
    assert.equal(unwrapYamlScalar(head![1]!), name, path);
    const description = unwrapYamlScalar(head![2]!);
    assert.match(description, /[A-Za-z]+ [A-Za-z]+ [A-Za-z]+/, `${path}: English purpose/trigger sentence`);
    assert.match(description, /\p{Script=Han}/u, `${path}: Chinese trigger phrases`);
    assert.doesNotMatch(description, /[「」]/, `${path}: use “” instead of 「」`);
    assert.ok(description.length <= 1024, `${path}: description length <= 1024 (got ${description.length})`);
    assert.ok(text.split('\n').length < 500, `${path}: < 500 lines`);
    assert.doesNotMatch(text, /(?<!\\)\$[0-9]/, `${path}: escape literal $<digit>`);
    assert.equal(seen.has(description), false, `${path}: description is used by another skill`);
    seen.add(description);
  }
});
