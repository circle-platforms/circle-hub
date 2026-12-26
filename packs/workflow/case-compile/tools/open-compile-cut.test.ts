// The record a compile was opened with is the first file of it. On 2026-12-23 a review stopped the tool in the middle of it: every later start ended with a JSON error.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cutAt, power } from '../testing/power.ts';
import { bookingRow, compileProjection } from '../testing/tool-projection.ts';
import { makeSkills } from '../testing/tool-skills.ts';
import { SCOPED_REOPEN } from '../testing/scoped-reopen.ts';
import { main, type CallTool, type ToolAnswer } from './open-compile.ts';

test('an open that was stopped while it wrote its record can be made again, and an open that is there is kept', async (t) => {
  const project = compileProjection(SCOPED_REOPEN.scope.cases), said = (envelope: Record<string, unknown>): ToolAnswer => ({ failed: false, text: '合成答复\n供模型引用\n' + JSON.stringify(envelope), envelope });
  const run: Record<string, string> = { recompose: 'run_01recomposerecompose00', 'case-compile': 'run_01planplanplanplanplan00' };
  const call: CallTool = async (name, args) => name === 'start_run' ? said({ call_result: 'ok', record: 'rec:' + 'a'.repeat(64), run: { run: run[String(args.pack)], items: project(args) } })
    : said({ call_result: 'ok', booking_documents: [bookingRow()], packs: [['case-compile', '3.22.0'], ['recompose', '1.3.0']].map(([id, version]) => ({ pack: `${id}@${version}`, id, version, products: ['widget'] })) });
  const root = await makeSkills({ 'case-compile': '3.22.0', recompose: '1.3.0' }), write = process.stdout.write;
  t.after(() => { process.stdout.write = write; });
  process.stdout.write = (() => true) as typeof process.stdout.write;
  const open = (out: string) => main(['--hub', 'http://127.0.0.1:9/mcp', '--subject', 'agile:mindmap:900001', '--product', 'widget', '--build', 'Fixture_Build_A', '--booking', 'run_01bookingbookingbooking0', '--judge', 'model', '--out', out], async () => ['synthetic-token-1234'], () => call, root);
  const at = (): string => join(mkdtempSync(join(tmpdir(), 'cc-open-')), 'open-compile.json');
  cutAt(0); const first = at(); assert.equal(await open(first), 0); const last = power.writes, whole = readFileSync(first, 'utf8');
  assert.ok(last >= 1);
  for (let cut = 1; cut <= last; cut++) {
    const out = at(); cutAt(cut); await open(out); power.off = false;
    assert.equal(existsSync(out), false, `stopped at ${power.cut}`);
    assert.equal(await open(out), 0); assert.equal(readFileSync(out, 'utf8'), whole);
  }
  assert.equal(await open(first), 75); assert.equal(readFileSync(first, 'utf8'), whole);
});
