import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filesOnHosts, leftForModels, leftOnHost, leftToTell } from './host-left.ts';

const onHost = (object: string): boolean => object.startsWith('host');
const plan = (...commands: Array<[object: string, line: string]>) => ({ slots: { plan: [{ data: { blocks: [], steps: commands.map(([object, line]) => ({ object, method: 'run', args: [line] })) } }] } });

test('the files a plan names on its hosts are the ones under /tmp, without those of the device and names that are anybody\'s', () => {
  const files = filesOnHosts(plan(['host1', 'printf %s aGk= >/tmp/990001_h2.py.b64 && base64 -d </tmp/990001_h2.py.b64 >/tmp/990001_h2.py'], ['host1', 'python3 /tmp/r33c.py & ls /tmp/__pycache__ /tmp/a.t'], ['dut0', 'show file /tmp/990001_dev.txt']), '990001', onHost);
  assert.deepEqual(files, [{ object: 'host1', method: 'run', file: '990001_h2.py', case: '990001' }, { object: 'host1', method: 'run', file: 'r33c.py', case: '990001' }]);
  assert.deepEqual(filesOnHosts({ handling: 'skipped' }, '990001', onHost), []);
});

test('a process is one of this compile where its command names a file of a plan, and the reading itself and a longer name are not', () => {
  const files = [{ object: 'host1', method: 'run', file: 'r33c.py', case: '990001' }, { object: 'host1', method: 'run', file: '990002_loop.sh', case: '990002' }];
  const listing = ['    PID     ELAPSED COMMAND', '      1 41-03:12:09 /sbin/init', '  20311 1-02:03:04 bash /tmp/990002_loop.sh 192.0.2.7', '  20398       00:41 python3 /tmp/r33c.py --port 8443', '  20400       00:02 python3 /tmp/xr33c.py', '  20401       00:00 grep -F /tmp/'].join('\n');
  const left = leftOnHost('client1', listing, files);
  assert.deepEqual(left.map((one) => [one.pid, one.age, one.file, one.cases]), [['20311', '1-02:03:04', '990002_loop.sh', ['990002']], ['20398', '00:41', 'r33c.py', ['990001']]]);
  assert.deepEqual([leftToTell(left).n, leftToTell(left).first[0]], [2, { host: 'client1', pid: '20311', age: '1-02:03:04', command: 'bash /tmp/990002_loop.sh 192.0.2.7', file: '990002_loop.sh', cases: ['990002'] }]);
  assert.deepEqual([leftForModels(left).length, leftForModels([])], [4, []]);
});
