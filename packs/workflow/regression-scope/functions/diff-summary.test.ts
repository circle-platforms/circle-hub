// Command-diff summary: the uncovered_changes check states one fact first and lists the whole command diff by path (kind of change, case count on the next build; a deleted path
// is marked out of scope), grounded on the impact view. However many items are cut off, that cross-item conclusion stays visible ahead of them: a synthetic 30 changed paths
// and 2,000 cases still lists all 30, and one line stays within 6,000 characters. Past 200 paths it says how many more there are. The full table is in the run-level detail.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkOutcomes } from './check.ts';
import { projectItems } from './test-support.ts';
import { buildSubject } from './subject.ts';
import { buildImpact, SOURCE, type CaseSpec } from './test-support.ts';

const VIEW_SRC = `src:${SOURCE}`;

const input = (model: unknown, parameters: unknown = {}): unknown => ({
  inputs: [{ slot: 'impact', external: null, sha256: SOURCE, media_type: 'application/json', parser: 'json@1', model, meta: null }],
  parameters,
  context: {},
});

interface SummaryOutcome {
  verdict: string;
  item?: string;
  statement: string;
  grounds: string[];
  data?: { [key: string]: unknown };
}

/** Project and build the subject, then take the first uncovered_changes outcome (the command-diff summary). */
function summarize(model: unknown, parameters: unknown = {}): { summary: SummaryOutcome; outcomes: SummaryOutcome[]; projected: { [key: string]: unknown } } {
  const projected = projectItems(input(model, parameters)) as { items: unknown[]; groups: unknown[] };
  const subject = buildSubject({ items: projected.items, context: { groups: projected.groups } });
  const outcomes = checkOutcomes('uncovered_changes', subject) as SummaryOutcome[];
  const summary = outcomes[0];
  assert.equal(summary.verdict, 'pass', JSON.stringify(outcomes));
  assert.equal(summary.item, undefined, 'the command-diff summary is a cross-item conclusion');
  return { summary, outcomes, projected };
}

/** Build `paths` changed paths (added, modified, deleted in turn). Each path that was not deleted carries `pathCases` cases from the next build. */
function diffView(paths: number, pathCases: number, priorityOf: (n: number) => number = () => 1) {
  const changes = [];
  let n = 0;
  for (let i = 0; i < paths; i++) {
    const change = i % 3 === 0 ? ('added' as const) : i % 3 === 1 ? ('modified' as const) : ('removed' as const);
    const path = `/commands/g${i % 5}/c${String(i).padStart(3, '0')}`;
    const to: CaseSpec[] = [];
    if (change !== 'removed') {
      for (let k = 0; k < pathCases; k++) {
        n++;
        to.push({ document: `doc-${n}`, node: 'n1', title: `用例 ${n}`, priority: priorityOf(n) });
      }
    }
    changes.push({ path, change, before: change === 'added' ? [] : [{ name: `c${i}` }], after: change === 'removed' ? [] : [{ name: `c${i}` }], to });
  }
  return buildImpact(changes);
}

describe("command-difference summary (one conclusion across items)", () => {
  it("30 changed paths and 2,000 cases: all 30 are listed, and the statement stays within 6,000 characters", () => {
    // 30 paths: 10 added and 10 modified (67 cases each, 2,010 in all) and 10 deleted.
    const { summary } = summarize(diffView(30, 67));
    assert.ok(summary.statement.startsWith('命令差共 30 条（路径、变更种类、后一构建用例数）：'), summary.statement.slice(0, 120));
    const lines = summary.statement.split('\n').slice(1);
    assert.equal(lines.length, 30, '每条路径一行');
    for (let i = 0; i < 30; i++) {
      const path = `/commands/g${i % 5}/c${String(i).padStart(3, '0')}`;
      const found = lines.filter((line) => line.includes(path));
      assert.equal(found.length, 1, `路径 ${path} 恰好一行`);
      const change = i % 3 === 0 ? '新增' : i % 3 === 1 ? '修改' : '删除';
      if (change === '删除') assert.equal(found[0], `- ${path} 删除 0 条（不进范围）`);
      else assert.equal(found[0], `- ${path} ${change} 67 条`);
    }
    assert.ok(summary.statement.length <= 6000, `单条 ${summary.statement.length} 个字符，超过 6,000`);
    assert.deepEqual(summary.grounds, [VIEW_SRC], '依据是影响视图');
    assert.deepEqual(summary.data, { changed_paths: 30, listed: 30 });
  });

  it("the case count comes from the run-level detail and is not changed by the priority filter", () => {
    // Only half the cases are priority 1. After the filter the items are halved. The case count in the summary stays as it was.
    const { summary, projected } = summarize(diffView(3, 4, (n) => (n % 2 === 0 ? 1 : 2)), { priorities: [1] });
    const items = projected.items as unknown[];
    assert.equal(items.length, 4, '筛选后只剩优先级 1 的用例');
    assert.ok(summary.statement.includes('- /commands/g0/c000 新增 4 条'), summary.statement);
    assert.ok(summary.statement.includes('- /commands/g1/c001 修改 4 条'), summary.statement);
  });

  it("when include_added is false, an added path is noted as outside the scope, and the case count is still stated", () => {
    const { summary } = summarize(diffView(2, 3), { include_added: false });
    assert.ok(summary.statement.includes('- /commands/g0/c000 新增 3 条（不进范围）'), summary.statement);
    assert.ok(summary.statement.includes('- /commands/g1/c001 修改 3 条'), summary.statement);
  });

  it("more than 200 paths: the first 200 lines and “另有 M 条” are written, and the total is still stated", () => {
    const { outcomes } = summarize(diffView(210, 1));
    const summaries = outcomes.filter((o) => o.statement.startsWith('命令差共'));
    assert.ok(summaries[0].statement.startsWith('命令差共 210 条（第 1 部分，共 '), summaries[0].statement.slice(0, 80));
    assert.ok(summaries.every((o) => o.statement.length <= 1400), '每一部分都在 1,400 个字符以内');
    const lines = summaries.flatMap((o) => o.statement.split('\n').slice(1));
    assert.equal(lines.length, 201);
    assert.equal(lines[200], '- 另有 10 条，完整的表在运行级详情里');
    assert.deepEqual(summaries[0].data, { changed_paths: 210, listed: 200, part: 1, parts: summaries.length });
  });

  it("31 paths in the recorded shape: each statement stays within 1,400 characters, and every path is present in order", () => {
    // The recorded shape: 31 changed paths, each 30 to 50 characters (14 added, 11 deleted, 6 modified).
    const shapes = [...Array(14).fill('added' as const), ...Array(11).fill('removed' as const), ...Array(6).fill('modified' as const)];
    const changes = shapes.map((change, i) => {
      const tag = `c${String(i).padStart(2, '0')}`;
      const inner = 30 + (i % 21) - 14;
      const path = `/commands/${'g'.repeat(Math.ceil(inner / 2))}${tag}/${'n'.repeat(Math.floor(inner / 2))}`;
      assert.ok(path.length >= 30 && path.length <= 50, `${path} 长 ${path.length}`);
      return {
        path,
        change,
        before: change === 'added' ? [] : [{ name: tag }],
        after: change === 'removed' ? [] : [{ name: tag }],
        to: change === 'removed' ? [] : [{ document: `doc-${i}`, node: 'n1', title: `用例 ${i}`, priority: 1 }],
      };
    });
    const { outcomes } = summarize(buildImpact(changes));
    const summaries = outcomes.filter((o) => o.statement.startsWith('命令差共'));
    assert.ok(summaries.length >= 2, `31 条路径应分成几条，实际 ${summaries.length} 条`);
    assert.ok(summaries[0].statement.startsWith(`命令差共 31 条（第 1 部分，共 ${summaries.length} 部分`), summaries[0].statement.slice(0, 90));
    const seen: string[] = [];
    for (const [k, part] of summaries.entries()) {
      assert.ok(part.statement.length <= 1400, `第 ${k + 1} 部分 ${part.statement.length} 个字符，超过 1,400`);
      assert.match(part.statement, new RegExp(`^命令差共 31 条（第 ${k + 1} 部分，共 ${summaries.length} 部分`));
      for (const line of part.statement.split('\n').slice(1)) seen.push(line.replace(/^- (\S+) .*/, '$1'));
    }
    const wanted = changes.map((c) => c.path).sort();
    assert.deepEqual(seen, wanted, '所有路径按路径顺序接着排，一条不少');
    assert.deepEqual(summaries[0].data, { changed_paths: 31, listed: 31, part: 1, parts: summaries.length });
  });

  it("no changed path: the command difference is 0", () => {
    const { summary } = summarize(buildImpact([]));
    assert.equal(summary.statement, '命令差共 0 条：两个构建的命令定义没有差异。');
    assert.deepEqual(summary.data, { changed_paths: 0, listed: 0 });
  });

  it("a truncated impact view: the total states the whole set, and the note says the list is only part of it", () => {
    const view = buildImpact([{ path: '/commands/show', change: 'modified', to: [{ document: 'doc-1', node: 'n1', title: '查看', priority: 1 }] }], { truncated: true, changedPaths: 80 });
    const { summary } = summarize(view);
    assert.ok(summary.statement.startsWith('命令差共 80 条（影响视图被截断，这 1 条是列出的部分；'), summary.statement);
    assert.deepEqual(summary.data, { changed_paths: 80, listed: 1 });
  });
});
