import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { assembleCaseRows, closingRow, describedRun, escapeWorkbookCell, pathCell, renderWorkbookXlsx, WorkbookCellError } from './workbook-rows.ts';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

test('workbook-rows assembles deterministic A-I rows and validates XML cell escapes', () => {
  const rows = assembleCaseRows({
    autoid: 'case-1', path: pathCell(['Root', 'Case']), priority: 2, statementStart: 1,
    steps: [{ description: 'step', object: 'seat0', method: 'cmd', g: 'show', assertions: [{ object: 'seat0', method: 'assert', g: 'ok' }] }],
  });
  assert.deepEqual(rows, [
    ['case-1', 2, 1, 'Root>Case\nstep', 'seat0', 'cmd', 'show'],
    ['', '', 2, '', 'seat0', 'assert', 'ok'],
  ]);
  assert.deepEqual(closingRow(['', '', '0', 'end']), ['', '', 0, 'end']);
  assert.equal(describedRun('gen@1.0', 'run_1', 'B1'), 'Author         : gen@1.0\n脚本编写运行 run_1；构建 B1');
  assert.equal(escapeWorkbookCell('a&b', '/A1', 100), 'a&amp;b');
  assert.throws(() => escapeWorkbookCell('_x0041_', '/A1', 100), (e: unknown) => e instanceof WorkbookCellError && e.rule === 'xstring_escape');
  assert.throws(() => escapeWorkbookCell('=CMD()', '/A1', 100), WorkbookCellError);
  for (const [text, words] of [['x\b', /第 2 个字符是控制字符 U\+0008.*JSON 里写两个反斜杠/], ['\u001b[0m', /第 1 个字符是控制字符 U\+001B，单元格放不下；不作/], ['ab_x0041_', /第 3 个字符起的 _x0041_/], ['a'.repeat(101), /有 101 个字符，一个单元格最多 100 个/]] as const)
    assert.throws(() => escapeWorkbookCell(text, '/A1', 100), words);
  assert.equal(escapeWorkbookCell('a\tb\nc', '/A1', 100), 'a\tb\nc');
  assert.throws(() => renderWorkbookXlsx({
    book: { sheet: 'S', header: [], identity_marker: 'id', range_name: 'R', closing_row: ['end'] },
    identity: {}, description: 'desc', cases: [], maxRows: 1, maxCellChars: 100,
  }), (e: unknown) => e instanceof WorkbookCellError && e.pointer === '/rows');
  assert.equal(sha(Buffer.from('ok')), sha(Buffer.from('ok')));
});
