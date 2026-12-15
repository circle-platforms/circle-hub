import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const SKILLS: ReadonlyArray<[string, string]> = [
  ['skill/adoc-format/SKILL.md', 'adoc-format'],
  ['skill/case-fidelity/SKILL.md', 'case-fidelity'],
  ['skill/command-tools/SKILL.md', 'command-tools'],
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
  ['workflow/maintenance-sweep/SKILL.md', 'maintenance-sweep'],
  ['workflow/quality-board/SKILL.md', 'quality-board'],
  ['workflow/regression-scope/SKILL.md', 'regression-scope'],
  ['workflow/source-read/SKILL.md', 'source-read'],
  ['workflow/story-traceability/SKILL.md', 'story-traceability'],
  ['workflow/template-gap/SKILL.md', 'template-gap'],
  ['workflow/test-bed/SKILL.md', 'test-bed'],
  ['workflow/traceability/SKILL.md', 'traceability'],
];

// Decision 217: the Chinese applicability formula (时使用|内嵌使用|用于) and the ban on an English sentence are removed. The owner moved model instructions to English. The description is still the trigger the client loads, and it stays within the published 1024-character maximum.
const APPLIES: Readonly<Record<string, string>> = {
  'adoc-format': 'Walk an AsciiDoc book directory at one fixed revision',
  'bed-install': 'Before reproducing a defect or running a case',
  'case-compile': 'Turn the original cases of a test mind map into an automated-case workbook',
  'case-compile-criterion-review': 'An account that is not the author reviews',
  'case-fidelity': 'Independently check whether an automated case',
  'case-location': 'Place a test mind map or a case on the agile test platform',
  'case-review': 'Run an independent first review',
  'case-review-report': 'After each mind-map review',
  'case-review-verify': 'In another session, with a different model family',
  'command-tools': 'Answer how to write a command from the locked command tree',
  'criterion-review': 'An account that is not the author reviews a submitted criterion change',
  'defect-to-case': 'Draft regression cases from one or more defects',
  'failure-attribution': 'Read device output and the original case',
  'html-format': 'Read a general HTML document',
  'hub-doc': 'Answer how to add a Hub member',
  'hub-observability': 'When someone asks what a Hub session called',
  'jev': 'On the client, ask Jev a yes/no',
  'jev-judge': 'hand material and yes/no, single-choice or score questions to TypeSafe Jev',
  'judge-tools': 'Call Plumb, Jev or a model judge through one client',
  'knowledge-contribution': 'The client has decided to contribute',
  'maintenance-sweep': 'Find what must change in the previous build',
  'mindmap-format': 'Read and tidy a KityMinder, XMind or Markdown test mind map',
  'operation-capture': 'In a client session the user has explicitly shared',
  'plumb': 'look up Plumb\'s models and whether it is ready',
  'quality-board': 'For a locked build, count cases',
  'recompose': 'Recompose original cases',
  'recompose-adjudication': 'An independent account decides a recomposition disagreement',
  'recompose-authority': 'Check and confirm that a recomposition\'s authority baseline',
  'regression-scope': 'find the regression cases for the later build',
  'run-tools': 'Embedded in a workflow and not loaded on its own',
  'runner-workbook': 'Embedded in a workflow and not loaded on its own',
  'source-read': 'Read a platform original on an allow-listed read-only route',
  'story-traceability': 'Check whether a set of requirement ids',
  'template-gap': 'Check whether a test mind map covers the categories of template v3',
  'test-bed': 'Search, book, release or register an automated test environment',
  'traceability': 'Check whether a defect fixed in a build is already traced',
  'workbook-format': 'Read an XLSX workbook',
  'write-agent-messages': 'Write or review something a model or a person will read',
  'xml-format': 'Read an ordered XML element tree',
};
test('every skill a client loads names itself and says when it applies', () => {
  for (const [path, name] of SKILLS) {
    const text = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
    const head = /^---\nname: ([^\n]+)\ndescription: ([^\n]+)\n---\n/.exec(text);
    assert.ok(head, `${path}: frontmatter`);
    assert.equal(head![1], name, path);
    const description = head![2]!;
    assert.ok(description.length <= 1024, path);
    assert.ok(description.includes(APPLIES[name]!), `${path}: when it applies`);
  }
});
