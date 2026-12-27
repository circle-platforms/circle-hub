import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { askedCommands, heldPlan, hostReads, logOf, sessionsOf } from './writer-task-inputs.ts';

async function folder(files: Record<string, unknown>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'cc-writer-inputs-'));
  for (const [name, value] of Object.entries(files)) { await mkdir(dirname(join(root, name)), { recursive: true }); await writeFile(join(root, name), typeof value === 'string' ? value : JSON.stringify(value)); }
  return root;
}

test('the output file is said to hold a draft with the files beside it that it names, the plan as it was sent, or nothing', async () => {
  const root = await folder({
    'cases/01/plan/01.json': { schema: 'plan-ir@1', scripts: [{ name: 'hold.py', purpose: '保持' }, { name: 'in.py', program: 'x = 1' }], steps: [{ file: { path: '/tmp/a.py', from: 'a.py' } }, { file: { path: '/tmp/b.py', from: 'gone.py' } }], blocks: [{ call: { file: { from: 'c.sh' } } }] },
    'cases/01/plan/hold.py': '', 'cases/01/plan/a.py': '', 'cases/01/plan/c.sh': '', 'cases/01/plan/other.py': '',
    'cases/02/plan/02.json': { item: 'doc:02', slots: { plan: [] } }, 'cases/03/plan/03.json': '{"schema":',
  });
  try {
    assert.deepEqual(await Promise.all(['01', '02', '03', '04'].map((k) => heldPlan(root, `cases/${k}/plan/${k}.json`))), [{ form: 'draft', beside: ['hold.py', 'a.py', 'c.sh'] }, { form: 'sent', beside: [] }, null, null]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

// The task shows writers the names of these files, and they keep their own reads in the same folder: one of the routes of a host was taken for a host without a program.
test('the reads of the hosts are told apart by their names, and only a device of the inventory is a host; one of a pack before 3.43 counts until the host is read anew', async () => {
  const root = await folder({ 'host-reads/host-host1.txt': 'h', 'host-reads/env-host1.txt': 'e', 'host-reads/env-host2.txt': 'e2', 'host-reads/python-host1.txt': 'p', 'host-reads/36-host-host1.txt': 'x', 'host-reads/host-host1-routes6.txt': 'x', 'host-reads/python-host2-grpc.txt': 'x' });
  try {
    assert.deepEqual(await hostReads(root, new Set(['dut0', 'host1', 'host2'])), { python: [{ host: 'host1', text: 'p' }], environment: [{ host: 'host1', text: 'h' }], before: [{ host: 'host2', text: 'e2' }], run: [] });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('the programs that plans run on the test hosts are those of the drafts of the compile, whatever stands in front of them', async () => {
  const call = (object: string, line: string) => ({ object, method: 'cmd', args: [line], keywords: {} });
  const root = await folder({ 'host-reads/host-host1.txt': 'h', 'host-reads/host-host2.txt': 'h', 'cases/01/source/01.json': { schema: 'plan-ir@1', steps: [call('SEAT_0', 'show widget'), call('host1', 'nohup timeout 5 probe 192.0.2.1 >/tmp/a 2>&1 &')] }, 'cases/02/source/02.json': { schema: 'plan-ir@1', blocks: [{ kind: 'STEP', call: call('host2', "sh -c 'meter | tail -1'") }] }, 'cases/03/source/03.json': '{' });
  try {
    assert.deepEqual((await hostReads(root, new Set(['host1', 'host2']), (object) => object.startsWith('host'))).run, ['meter', 'probe', 'tail']);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('the sessions of a run are read beside its log, and one that was not returned is left out', async () => {
  const root = await folder({ 'returns-1/j/cases/01/log.txt': 'log', 'returns-1/j/cases/01/seat.txt': 'session' });
  try {
    assert.deepEqual(await sessionsOf(root, { logFile: 'returns-1/j/cases/01/log.txt', sessionFiles: { 'seat.txt': 'j/cases/01/seat.txt', 'host1.txt': null, 'host2.txt': 'j/cases/01/host2.txt' } }), { 'seat.txt': 'session' });
    assert.deepEqual(await sessionsOf(root, null), {});
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('the commands an analysis asks to be looked at come from the hints beside the notes of the last round', async () => {
  const root = await folder({ 'rework-2/analysis/01.hints.json': { commands_to_check: ['show widget', 3] }, 'returns-1/log.txt': 'log' });
  try {
    assert.deepEqual(await askedCommands(root, 'notes, rework-2/notes', 'cases/01/plan/01.json'), ['show widget']);
    assert.deepEqual([await askedCommands(root, 'rework-2/notes,-', 'cases/01/plan/01.json'), await askedCommands(root, undefined, '01.json')], [[], []], 'a last round without an analysis asks for nothing');
    assert.deepEqual([await logOf(root, 'returns-1/log.txt'), await logOf(root, null)], ['log', null]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
