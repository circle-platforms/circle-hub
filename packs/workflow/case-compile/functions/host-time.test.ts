import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backgroundEndless, foregroundTime, hostTimeProblem, hostTimeProblems, leftRunning, stopsCommand } from './host-time.ts';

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

test('an endless command in the background is found; one that has a limit or may end by itself is not', () => {
  for (const line of ["nohup sh -c 'while :; do curl http://192.0.2.1/; sleep 1; done #loop' >/tmp/a 2>&1 & sleep 1", 'while true; do date; done &', '(tcpdump -i any -w /tmp/a.pcap) & sleep 1', 'nohup tail -f /tmp/a >/tmp/b &', 'ping 192.0.2.1 >/tmp/p &']) assert.equal(backgroundEndless(line).length, 1, line);
  for (const line of ['nohup python3 /tmp/c.py 192.0.2.1 80 45 >/tmp/c.log 2>&1 </dev/null & sleep 1', 'curl http://192.0.2.1/ &', 'timeout 60 tcpdump -i any -w /tmp/a.pcap & sleep 1', "timeout 30 sh -c 'while :; do date; done' &", 'while true; do date; done', 'sleep 5 &', 'ping -c 3 192.0.2.1 &', 'for i in 1 2 3; do curl http://192.0.2.1/; done &']) assert.deepEqual(backgroundEndless(line), [], line);
});

test('a later step on the same host that stops the command settles it, by any of the usual ways', () => {
  const loop = "nohup sh -c 'while :; do date; done #loop7' >/tmp/a 2>&1";
  for (const line of ['pkill -f loop7; rm -f /tmp/a', "pkill -9 -f 'loop[0-9]'", 'timeout 5 pkill -f loop7 || true', 'kill $(cat /tmp/a.pid)', 'fuser -k 80/tcp', "sh -c 'pkill -f loop7'", '(pkill -f loop7)', 'pgrep -f loop7 | xargs kill']) assert.equal(stopsCommand(line, loop), true, line);
  for (const line of ['pkill -f loop8', 'killall python3', 'fuser 80/tcp', 'echo pkill -f loop7', 'rm -f /tmp/a']) assert.equal(stopsCommand(line, loop), false, line);
  const step = (object: string, line: string) => ({ object, method: 'cmd', args: [line], keywords: {} }), shell = (object: string) => object.startsWith('host'), left = (...steps: unknown[]) => leftRunning(steps, shell).map((row) => row.step);
  assert.deepEqual(left(step('host1', `${loop} & sleep 1`), step('host1', 'cat /tmp/a')), [0]);
  assert.deepEqual(left(step('host1', `${loop} & sleep 1`), step('host2', 'pkill -f loop7')), [0], 'another host does not stop it');
  assert.deepEqual(left(step('host1', 'pkill -f loop7'), step('host1', `${loop} & sleep 1`)), [1], 'nor does a step before it');
  assert.deepEqual(left(step('host1', `${loop} & sleep 9; pkill -f loop7`)), [], 'the line itself may');
  assert.deepEqual(left(step('host1', `${loop} & sleep 1`), step('host1', 'pkill -f loop7')), []);
});

const shell = (object: string): boolean => object.startsWith('host'), typed = (line: string, object = 'host1') => ({ object, method: 'cmd', args: [line], keywords: {} });
/** What a case that types these lines on one host leaves running there, by the line it started in. */
const left = (...lines: string[]): number[] => leftRunning(lines.map((line) => typed(line)), shell).map((row) => row.step);
const said = (...lines: string[]): string => leftRunning(lines.map((line) => typed(line)), shell)[0]?.message ?? '';
const CURL = 'curl -m 2 -s http://192.0.2.1/ >/dev/null; sleep 1';

// Tried in a bash on a terminal: the process of such a loop is a copy of that bash, and "pkill -f curl" ended one curl after the other while the loop went on.
test('a loop or a group typed at the terminal is stopped by its number or its job, and not by a word pkill looks for', () => {
  for (const loop of [`while :; do ${CURL}; done >/tmp/x 2>&1`, `(while true; do ${CURL}; done) >/tmp/x 2>&1`, `{ while :; do ${CURL}; done; } >/tmp/x 2>&1`, `cd /tmp && while :; do ${CURL}; done`, `until false; do ${CURL}; done`, `while sleep 1; do curl -m 2 http://192.0.2.1/; done`, `for ((;;)); do ${CURL}; done`]) {
    for (const stop of ['ls', 'pkill -f curl', 'pkill curl', 'killall curl', "pkill -f 'while'", 'pkill -f /tmp/x', 'kill $(pgrep -f curl)', 'pgrep -f curl | xargs kill', 'kill -0 $!', 'kill -s 0 $!', 'kill -CONT %1', 'kill -l', 'ls | xargs rm']) assert.deepEqual(left(`${loop} &`, stop), [0], `${loop} | ${stop}`);
    for (const stop of ['kill $!', 'kill -9 $!', 'kill %1', 'kill -INT %%', 'kill $(cat /tmp/x.pid)', 'kill -TERM `cat /tmp/x.pid`', 'pkill -F /tmp/x.pid', 'cat /tmp/x.pid | xargs -r kill', 'kill 4711', 'pkill bash', 'fuser -k /tmp/x', 'reboot']) assert.deepEqual(left(`${loop} &`, stop), [], `${loop} | ${stop}`);
  }
  assert.deepEqual(left(`while :; do ${CURL}; done & echo $! >/tmp/x.pid`, 'ls', 'kill $(cat /tmp/x.pid)'), []);
  assert.deepEqual(left(`while :; do ${CURL}; done & sleep 9; kill $!`), [], 'the line itself may stop it');
});

test('$! is the number of the last command put into the background, and only in the shell that did it', () => {
  assert.deepEqual(left('tcpdump -i eth0 -w /tmp/a & tcpdump -i eth1 -w /tmp/b & sleep 5; kill $!'), [0], 'the first capture goes on');
  assert.deepEqual(left('tcpdump -i eth0 -w /tmp/a &', 'nohup python3 /tmp/s.py >/tmp/s.log 2>&1 & sleep 1', 'kill $!'), [0]);
  assert.deepEqual(left('tcpdump -i eth0 -w /tmp/a & tcpdump -i eth1 -w /tmp/b & sleep 5; pkill tcpdump'), []);
  assert.deepEqual(left('(tcpdump -i any -w /tmp/a &)', 'kill $!'), [0], 'a shell in parentheses keeps the number for itself');
  assert.deepEqual(left('(tcpdump -i any -w /tmp/a & sleep 5; kill $!)'), []);
  assert.deepEqual(left('tcpdump -i any -w /tmp/a & (sleep 60; kill $!) &'), [], 'a stop that waits in the background itself: the versions of bash differ in what $! is there');
  assert.deepEqual(left("sh -c 'trap \"kill 0\" EXIT; tcpdump -i any -w /tmp/a & sleep 5' &"), [], 'and so does a trap');
});

test('a loop started as sh -c is stopped by a word of its command line, and a signal that ends nothing is no stop', () => {
  const loop = "nohup sh -c 'while :; do curl -so /dev/null http://192.0.2.1/; sleep 1; done #loop7' >/tmp/a.log 2>&1 </dev/null";
  for (const stop of ['pkill -f loop7', 'pkill -f curl', "pkill -f 'while :'", 'pkill -9 -f "sh -c while"', 'pkill -x sh', 'killall sh', 'kill $!', 'kill $(pgrep -f loop7)', 'ps aux | grep loop7 | grep -v grep | awk \'{print $2}\' | xargs kill', "kill $(ps ax | grep -e '[l]oop7' | awk '{print $1}')", "bash -lc 'pkill -f loop7'"]) assert.deepEqual(left(`${loop} &`, stop), [], stop);
  for (const stop of ['pkill curl', 'killall curl', 'pkill -f /tmp/a.log', 'pkill -f "nohup sh"', 'pkill -0 -f loop7', 'pkill --signal 0 -f loop7', 'kill -0 $(pgrep -f loop7)', 'pgrep -f loop7', 'ps aux | grep loop8 | xargs kill', 'pkill -x -f loop7']) assert.deepEqual(left(`${loop} &`, stop), [0], stop);
  assert.deepEqual(left(`timeout 60 sh -c 'while :; do ${CURL}; done' &`), []);
  assert.deepEqual(left(`timeout 0 sh -c 'while :; do ${CURL}; done' &`), [0], '0 is no limit');
});

test('what stands inside sh -c or bash -c is looked at like a line of its own', () => {
  for (const line of ['sh -c "tcpdump -i any -w /tmp/a.pcap >/dev/null 2>&1 & echo started"', "nohup bash -c 'cd /tmp; tcpdump -i any -w /tmp/a.pcap & sleep 1' >/dev/null 2>&1", `sh -c 'while :; do ${CURL}; done & echo a.pcap'`]) {
    assert.deepEqual(left(line, 'ls'), [0], line);
    assert.deepEqual(left(line, 'pkill -f a.pcap'), [], line);
    for (const stop of ['kill $!', 'kill %1']) assert.deepEqual(left(line, stop), [0], `the terminal has no job for it: ${line} | ${stop}`);
  }
  assert.deepEqual(left("sh -c 'tcpdump -i any -w /tmp/a.pcap & sleep 5; kill $!'"), []);
  assert.deepEqual(left("sh -c 'timeout 60 tcpdump -i any -w /tmp/a.pcap &'"), []);
});

test('a job number ends all that its line started, and so does a limit that is reached while the shell behind it waits', () => {
  for (const line of ["nohup sh -c 'tcpdump -i any -w /tmp/a & wait' >/dev/null 2>&1 &", '(tcpdump -i any -w /tmp/a & sleep 60) &']) {
    assert.deepEqual(left(line, 'kill %1'), [], line);
    assert.deepEqual(left(line, 'kill $!'), [0], `$! is the number of the shell alone: ${line}`);
  }
  assert.deepEqual(left('(tcpdump -i any -w /tmp/a & echo on)', 'kill %1'), [0], 'a list in the foreground leaves no job');
  for (const line of ["timeout 60 sh -c 'tcpdump -i eth0 -w /tmp/a & tcpdump -i eth1 -w /tmp/b & wait' &", "timeout 5 sh -c 'tcpdump -i any -w /tmp/a & sleep 9'"]) assert.deepEqual(left(line), [], line);
  assert.deepEqual(left("timeout 60 sh -c 'tcpdump -i any -w /tmp/a & echo on'"), [0], 'the shell is gone long before the limit, and the capture stays');
});

test('a command that is right is not refused: the line stops it, or it ends by itself', () => {
  for (const line of [
    'tcpdump -i any -w /tmp/a.pcap & sleep 5; pkill -f "tcpdump -i any -w /tmp/a.pcap"', 'ping 192.0.2.1 & sleep 3; pkill -f "ping 192.0.2.1"', 'ping 192.0.2.1 >/tmp/p & sleep 3; kill $!; ping -c 2 192.0.2.1 >/tmp/p &',
    '(n=0; while :; do curl -m 2 -s http://192.0.2.1/; n=$((n+1)); [ $n -ge 20 ] && break; sleep 1; done) >/tmp/x 2>&1 &', "nohup sh -c 'n=0; while true; do curl -m 2 -s http://192.0.2.1/; n=$((n+1)); [ $n -ge 20 ] && exit; sleep 1; done' >/tmp/x 2>&1 &",
    'while :; do for i in 1 2 3; do curl -m 2 http://192.0.2.1/ && break 2; done; done &', 'while :; do if grep -q END /tmp/x; then exit 0; fi; sleep 1; done &',
    'n=0; while [ $n -lt 20 ]; do curl -m 2 http://192.0.2.1/; n=$((n+1)); done &', 'for ((i=0;i<20;i++)); do curl -m 2 http://192.0.2.1/; done &', 'until curl -m 2 -s http://192.0.2.1/; do sleep 1; done &', 'while false; do tail -f /tmp/x; done &', 'until true; do date; done &', 'while [ ! -f /tmp/stop ]; do sleep 1; done &',
    'nohup tcpdump -c 1 -i any -w /tmp/a.pcap tcp port 80 >/dev/null 2>&1 &', 'tcpdump -nnc20 -i any &', 'tcpdump -G 30 -W 1 -i any -w /tmp/a.pcap &', 'tcpdump -l -i any | head -5 >/tmp/x &', 'tcpdump -l -i any | grep -m1 SYN >/tmp/x &', 'tcpdump -l -i any | while read l; do echo "$l" | grep -q SYN && break; done &', 'ping -nc3 192.0.2.1 &', 'tail -f --pid=4711 /tmp/x &', 'top -b -n 3 >/tmp/top &',
    // The sh of the hosts is dash, which takes ((1)) for a command that is not there, and a loop with it ends at once.
    "sh -c 'while ((1)); do date; done' &", "sh -c 'for ((;;)); do date; done' &",
  ]) assert.deepEqual(left(line), [], line);
  // Nothing in these is there to end them: a guard in front, a failure under set -e, a text read by eval or source. A condition only bash knows never holds in dash, so an until goes on.
  for (const line of [`nohup sh -c 'cd /tmp || exit 1; while :; do ${CURL}; done' >/dev/null 2>&1 &`, '(cd /tmp || exit 1; tcpdump -i any -w a.pcap) &', `[ -d /tmp ] || exit; while :; do ${CURL}; done &`, '(curl -m 2 http://192.0.2.1/ && exit; tail -f /tmp/x) &', `sh -ec 'while :; do ${CURL}; done' &`, `bash -c 'set -e; while :; do ${CURL}; done' &`, `while :; do . /tmp/env.sh; ${CURL}; done &`, 'while :; do eval "$CMD"; sleep 1; done &', "sh -c 'until [[ -f /tmp/x ]]; do sleep 1; done' &", "nohup sh -c 'while :; do python3 -c \"import socket; socket.create_connection((\\\"192.0.2.1\\\",80),3).close()\"; sleep 1; done' &", "sh -c 'while :; do grep -c \"[[:digit:]]\" /tmp/x; sleep 1; done' &"]) assert.deepEqual(left(line), [0], line);
  for (const line of ["bash -c 'while ((1)); do date; done' &", "sh -c 'while :; do n=$((n+1)); date; done' &", 'while :; do for i in 1 2 3; do curl -m 2 http://192.0.2.1/ && break; done; done &', 'while :; do (curl -m 2 http://192.0.2.1/ || exit); sleep 1; done &', 'nohup tcpdump -iens192 -wc7f >/dev/null 2>&1 &', 'tcpdump -l -i any tcp port 80 | grep --line-buffered SYN >/tmp/x &', 'tail -f /tmp/x | while read l; do echo "$l" >>/tmp/y; done &', 'top -b >/tmp/top &']) assert.deepEqual(left(line), [0], line);
});

test('what writes into a pipe ends with its reader', () => {
  assert.deepEqual(left('tcpdump -l -i any | grep --line-buffered SYN >/tmp/x &', 'pkill grep'), []);
  assert.deepEqual(left('tail -f /tmp/x | while read l; do echo "$l" >>/tmp/y; done &', 'pkill bash'), []);
  assert.deepEqual(left('tcpdump -l -i any | tee /tmp/x &', 'kill $!'), [], '$! is the number of the reader');
  assert.deepEqual(left('tcpdump -l -i any | tee /tmp/x &', 'pkill grep'), [0]);
  assert.match(said('date | while :; do sleep 1; done &'), /echo \$!/, 'the last of a pipe is the one $! is the number of');
});

test('the patterns pkill gets are looked for as pkill does: in the command line without its quotes, and what the shell fills in is left open', () => {
  assert.deepEqual(left('tcpdump -i any -w /tmp/a.pcap "port 80 and host 192.0.2.1" >/dev/null 2>&1 &', 'pkill -f "a.pcap port 80"'), []);
  assert.deepEqual(left('tcpdump -i any -w /tmp/a.pcap &', 'pkill -f [t]cpdump'), []);
  assert.deepEqual(left('tcpdump -i any -w /tmp/a.pcap &', 'pkill -f "$NAME"'), []);
  assert.deepEqual(left('N=a; tcpdump -i any -w /tmp/$N.pcap &', 'pkill -f /tmp/a.pcap'), []);
  assert.deepEqual(left('/usr/sbin/tcpdump -i any -w /tmp/a.pcap &', 'killall tcpdump'), []);
});

test('the message names the ways that work for the command it names', () => {
  const capture = said('nohup tcpdump -i any -w /tmp/a.pcap >/tmp/a.log 2>&1 &'), quoted = said(`nohup sh -c 'while :; do ${CURL}; done' &`), direct = said(`(while :; do ${CURL}; done) >/tmp/x 2>&1 &`, 'pkill -f curl'), nested = said(`sh -c 'while :; do ${CURL}; done & echo on'`), piped = said(`while :; do ${CURL}; done | tee /tmp/x &`);
  assert.match(capture, /^"nohup tcpdump -i any -w \/tmp\/a\.pcap >\/tmp\/a\.log 2>&1" goes on after the case: .*Write timeout <seconds> in front of tcpdump, or stop it at the end of the plan with pkill -f <a word of its command line>/);
  assert.match(quoted, /Write timeout <seconds> in front of sh, or stop it at the end of the plan with pkill -f/);
  assert.match(direct, /pkill -f finds no word of it.*timeout in front of a loop or a parenthesis is a syntax error.*timeout <seconds> bash -c '<the loop>' &.*echo \$! >\/tmp\/<name>\.pid.*kill -- -\$\(cat \/tmp\/<name>\.pid\), which ends the loop and what it runs/);
  assert.doesNotMatch(direct, /Write timeout <seconds> in front of|with pkill/);
  assert.match(nested, /with pkill -f <a word of the text behind -c>/);
  assert.doesNotMatch(nested, /Write timeout/);
  assert.match(piped, /timeout <seconds> bash -c/, 'and not sh, which is dash on the hosts and refuses the loops only bash knows');
  assert.doesNotMatch(piped, /echo \$!/, '$! is the number of the last command of a pipe');
  for (const text of [capture, quoted, direct, nested, piped]) assert.ok(text.length < 620, String(text.length));
});

test('a plan that does what a message says is not sent back again', () => {
  for (const lines of [
    ['nohup timeout 60 tcpdump -i any -w /tmp/a.pcap >/tmp/a.log 2>&1 &'], ['nohup tcpdump -i any -w /tmp/a.pcap >/tmp/a.log 2>&1 &', 'pkill -f a.pcap'], [`nohup timeout 60 sh -c 'while :; do ${CURL}; done' &`], [`sh -c 'while :; do ${CURL}; done & echo on'`, 'pkill -f 192.0.2.1'],
    [`timeout 60 bash -c 'for ((;;)); do ${CURL}; done' >/tmp/x 2>&1 &`], [`(while :; do ${CURL}; done) >/tmp/x 2>&1 & echo $! >/tmp/x.pid`, 'kill -- -$(cat /tmp/x.pid)'], [`timeout 60 bash -c 'while :; do ${CURL}; done' | tee /tmp/x &`],
  ]) { assert.deepEqual(left(...lines), [], lines[0]); for (const line of lines) assert.equal(hostTimeProblem(line, undefined), null, line); }
  for (const line of ['timeout 8 curl http://192.0.2.1/', "timeout 8 sh -c 'while :; do date; sleep 1; done'", "timeout 8 bash -c 'while true; do date; sleep 1; done'"]) assert.equal(hostTimeProblem(line, undefined), null, line);
});

test('what stands in front of "&" is in the background as a whole: a loop, a pipe, a list, a group', () => {
  for (const line of [
    `while true; do ${CURL}; done >/tmp/x 2>&1 & echo $! >/tmp/l.pid`, 'for i in $(seq 1 20); do curl -s http://192.0.2.1/ >/dev/null; sleep 1; done &', 'tcpdump -l -i any tcp port 80 | grep --line-buffered SYN >/tmp/syn.txt &', 'tcpdump -l -i any |& tee /tmp/x &',
    '{ sleep 5; curl -s http://192.0.2.1/; } >/tmp/x 2>&1 &', 'cd /tmp && curl http://192.0.2.1/ && python3 x.py &', 'if true; then curl http://192.0.2.1/; fi &', 'f() { curl http://192.0.2.1/; }; echo on',
  ]) assert.equal(hostTimeProblem(line, undefined), null, line);
  assert.deepEqual(foregroundTime(`while true; do ${CURL}; done & curl http://192.0.2.1/`).open, ['curl'], 'what stands behind it is not');
  assert.deepEqual(foregroundTime('sleep 1 & sleep 2; curl http://192.0.2.1/').open, ['curl']);
});

test('the time of a line is that of what runs one after the other, and a loop that can end is not said to have no end', () => {
  for (const [line, seconds] of [
    ['timeout 8 curl http://192.0.2.1/ | timeout 8 grep x', 8], ['if grep -q x /tmp/x; then sleep 8; else sleep 7; fi', 8], ['T=5; timeout $T curl http://192.0.2.1/', 0],
    ['timeout 8 curl http://192.0.2.1/ & timeout 6 curl http://192.0.2.2/ & wait', 8], ['curl -sm 5 http://192.0.2.1/', 5], ['ping -qc3 192.0.2.1', 3], ['top -bn1 | head -5', 0], ['nc -zvw3 192.0.2.1 80', 3], ['h2load -c1 -D5 http://192.0.2.1/', 5],
  ] as const) assert.deepEqual(foregroundTime(line), { seconds, open: [] }, line);
  // A loop that something in it may end is open here: nothing says when, and the reply has to come in time.
  assert.deepEqual(foregroundTime('while true; do ss -tln | grep -q :18612 && break; sleep 1; done; echo UP').open, ['while true']);
  assert.match(hostTimeProblem('while true; do ss -tln | grep -q :18612 && break; sleep 1; done; echo UP', undefined)!, /^while true runs in the foreground until a command in it ends it, and the line does not say when that is, .*timeout 8 bash -c '<the loop>'/);
  // One that counts takes its passes, each as long as its words allow.
  const counted = 'n=0; while true; do curl -m 2 -s http://192.0.2.1/ && break; n=$((n+1)); [ $n -ge 30 ] && break; sleep 1; done';
  assert.deepEqual(foregroundTime(counted), { seconds: 90, open: [] });
  assert.match(hostTimeProblem(counted, 30)!, /the line may take 90 s by its own words.*Set keywords\.timeout to 95 or more/);
  assert.equal(hostTimeProblem(counted, 95), null);
  assert.deepEqual(foregroundTime('while :; do curl -m 2 -s http://192.0.2.1/; [ $? -eq 0 ] && break; done').open, ['while :'], 'the status of a command is no count');
  assert.deepEqual(foregroundTime('while :; do sleep 1; (( n++ >= 5 )) && break; done'), { seconds: 5, open: [] });
  assert.equal(hostTimeProblem("timeout 8 bash -c 'while true; do ss -tln | grep -q :18612 && break; sleep 1; done'; echo UP", undefined), null);
  assert.deepEqual(foregroundTime('curl http://192.0.2.1/ & wait').open, ['wait']);
  assert.deepEqual(foregroundTime('tcpdump -i any -w /tmp/a.pcap & P=$!; sleep 5; kill $P; wait $P'), { seconds: 5, open: [] }, 'what the line has stopped is over');
  assert.deepEqual(foregroundTime('[[ $x =~ ^[[:digit:]]+$ ]] && curl http://192.0.2.1/').open, ['curl'], 'two brackets inside a pattern close nothing');
  assert.deepEqual(foregroundTime('timeout 60 (curl http://192.0.2.1/)'), { seconds: 0, open: [] }, 'the shell refuses this line and runs nothing of it');
});

test('the way out of a refused foreground command works for a loop too', () => {
  assert.match(hostTimeProblem('curl http://192.0.2.1/', undefined)!, /^curl runs in the foreground and nothing in the line limits its time, .*Write timeout 8 in front of it/);
  assert.match(hostTimeProblem("sh -c 'while :; do date; sleep 1; done'", undefined)!, /^while : runs .*Write timeout 8 in front of sh/);
  const direct = hostTimeProblem('while true; do date; sleep 1; done', undefined)!;
  assert.match(direct, /^while true runs .*timeout 8 bash -c '<the loop>'/);
  assert.doesNotMatch(direct, /in front of it/);
});

// Each of these is one way of a program that the reader knows; a line that reads it wrong names a right command or passes an open one.
test('the options of the programs that start others, that listen, that capture and that look for processes', () => {
  for (const [line, open] of [
    ['sudo -u nobody timeout 5 curl http://192.0.2.1/', []], ['nice -n 5 curl http://192.0.2.1/', ['curl']], ['stdbuf -oL tail -f /tmp/x', ['tail -f']], ['env -u HOME A=1 curl http://192.0.2.1/', ['curl']], ['/usr/bin/time -f %e curl http://192.0.2.1/', ['curl']],
    ['command -v curl', []], ['command curl http://192.0.2.1/', ['curl']], ['sleep infinity', ['sleep infinity']], ['nc -l -w 3 80', ['nc']], ['tcpdump -D', []], ['tcpdump -L -i any', []], ['tcpdump -d port 80', []], ['setsid -f timeout 60 python3 /tmp/s.py >/tmp/log 2>&1 </dev/null', []], ['setsid -w python3 /tmp/s.py', ['python3 /tmp/s.py']],
  ] as const) assert.deepEqual(foregroundTime(line).open, open, line);
  for (const [line, ...rest] of [
    ['watch -g ls /tmp &'], ['openssl s_server -naccept 1 -accept 8443 &'], ["nohup bash -c 'exec -a c45cap tcpdump -i any -w /tmp/a.pcap' >/dev/null 2>&1 &", 'pkill -f c45cap'], ['sudo tcpdump -i any -w /tmp/a.pcap &', 'pkill -f "sudo tcpdump"'], ['tcpdump -i any -w /tmp/a.pcap &', 'killall -r "tcp.*"'], ['tcpdump -i any -w /tmp/A.pcap &', 'pkill -i -f a.pcap'], ['tcpdump -i any -w /tmp/a.pcap &', 'pkill -P 4711'],
    ['tcpdump -i any -w /tmp/a.pcap &', "python3 -c 'import os; os.kill(4711, 15)'"], ['tcpdump -i any -w /tmp/a.pcap &', "xargs -I% sh -c 'kill %' </tmp/x.pid"], ["nohup sh -c 'while :; do date; done #c45loop' &", "ps ax | grep -i C45LOOP | grep -v grep | awk '{print $1}' | xargs kill"], ["nohup sh -c 'while :; do date; done #c45loop' &", "ps ax | grep -e other -e c45loop | awk '{print $1}' | xargs kill"],
  ] as const) assert.deepEqual(left(line, ...rest), [], line);
  for (const [line, ...rest] of [
    ['watch ls /tmp &'], [`while :; do echo 'setsid -f x'; ${CURL}; done &`], ['openssl s_server -accept 8443 &'], ['setsid -f tcpdump -i any -w /tmp/a.pcap >/dev/null 2>&1'], ["nohup sh -c 'while :; do date; done #c45loop' &", "ps ax | grep -v c45loop | awk '{print $1}' | wc -l"], ["nohup sh -c 'while :; do date; done #c45loop' &", "ps ax | grep -e other | awk '{print $1}' | xargs kill"], ['tcpdump -i any -w /tmp/a.pcap &', "xargs -I% sh -c 'kill -0 %' </tmp/x.pid"],
  ] as const) assert.deepEqual(left(line, ...rest), [0], line);
  assert.match(said(`nohup sh -c 'while :; do ${CURL}; ${'echo a; '.repeat(40)}done' &`), /^"nohup sh -c .{100,115}…" goes on after the case/, 'a long command is cut');
});
