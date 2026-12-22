import assert from 'node:assert/strict';
import { test } from 'node:test';
import { foregroundTime, hostTimeProblem, hostTimeProblems } from './host-time.ts';

test('a command that nothing ends is named; one with its own end, in the background or known to be quick is not', () => {
  const open = (line: string) => foregroundTime(line).open;
  for (const [line, name] of [
    ['curl -sI http://192.0.2.1/ --http2-prior-knowledge', 'curl'], ['sleep 1; python3 /tmp/c1.py 192.0.2.1', 'python3 /tmp/c1.py'], ['nghttp -v http://192.0.2.1/ 2>&1 | head -5', 'nghttp'],
    ['(cd /tmp && h2load -n 1 http://192.0.2.1/)', 'h2load'], ["sh -c 'curl http://192.0.2.1/'", 'curl'], ['ping 192.0.2.1', 'ping'], ['tcpdump -i any -c 5', 'tcpdump'], ['tail -f /tmp/x', 'tail -f'], ['nohup nc -l 80', 'nc'],
  ] as const) assert.deepEqual(open(line), [name], line);
  for (const line of [
    'timeout 8 curl http://192.0.2.1/', 'curl -m 5 http://192.0.2.1/', 'curl --max-time=5 http://192.0.2.1/', 'nohup python3 /tmp/s.py >/tmp/s.log 2>&1 </dev/null & sleep 1', '(python3 /tmp/s.py; date) >/tmp/x 2>&1 &',
    'python3 -m py_compile /tmp/c1.py && printf OK', 'printf "import socket\\nc.recv(9)" >/tmp/c1.py', "echo 'curl http://192.0.2.1/; python3 x.py' >/tmp/run.sh", 'cat /tmp/x | grep -c curl', 'pkill -x h2load || true', 'tcpdump -nr /tmp/f.pcap', 'curl --version', 'ping -c 2 192.0.2.1', 'ss -tln',
  ]) assert.deepEqual(open(line), [], line);
});

test('the waits of a line are added up against the time the executor reads its reply', () => {
  assert.equal(foregroundTime('sleep 10;timeout 35 python3 /tmp/q.py').seconds, 45);
  assert.equal(foregroundTime('dig @192.0.2.1 a.test').seconds, 15);
  assert.equal(foregroundTime('dig @192.0.2.1 a.test +time=2 +tries=2').seconds, 4);
  assert.equal(foregroundTime('timeout 2m python3 /tmp/q.py').seconds, 120);
  assert.match(hostTimeProblem('dig @192.0.2.1 a.test', undefined)!, /may take 15 s .* for 10 s \(keywords\.timeout is absent\).*Set keywords\.timeout to 20 or more/);
  assert.equal(hostTimeProblem('dig @192.0.2.1 a.test', 20), null);
  assert.match(hostTimeProblem('curl http://192.0.2.1/', 30)!, /curl runs in the foreground .*Write timeout 28 in front of it/);
  assert.equal(hostTimeProblem('timeout 28 curl http://192.0.2.1/', 30), null);
  assert.equal(hostTimeProblems([{ object: 'dut0', method: 'cmd', args: ['curl x'], keywords: {} }, { object: 'host1', method: 'cmd', args: ['curl x'], keywords: {} }], (object) => object === 'host1')[0]!.step, 1);
});
