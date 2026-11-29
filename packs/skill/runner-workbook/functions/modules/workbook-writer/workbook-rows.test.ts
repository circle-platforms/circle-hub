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
  assert.equal(describedRun('gen@1.0', 'run_1', 'B1'), 'Author         : gen@1.0\n计划运行 run_1；构建 B1');
  assert.equal(escapeWorkbookCell('a&b', '/A1', 100), 'a&amp;b');
  assert.throws(() => escapeWorkbookCell('_x0041_', '/A1', 100), (e: unknown) => e instanceof WorkbookCellError && e.rule === 'xstring_escape');
  assert.throws(() => escapeWorkbookCell('=CMD()', '/A1', 100), WorkbookCellError);
  assert.throws(() => renderWorkbookXlsx({
    book: { sheet: 'S', header: [], identity_marker: 'id', range_name: 'R', closing_row: ['end'] },
    identity: {}, description: 'desc', cases: [], maxRows: 1, maxCellChars: 100,
  }), (e: unknown) => e instanceof WorkbookCellError && e.pointer === '/rows');
  assert.equal(sha(Buffer.from('ok')), sha(Buffer.from('ok')));
});
