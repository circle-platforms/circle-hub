import assert from 'node:assert/strict';
import { test } from 'node:test';
import programs from '../testing/readonly-awk-sed.json' with { type: 'json' };
import { HOST_LINE, HOST_PACKAGES_LINE } from './device-read-lines.ts';
import { assertEnglish } from '../testing/english.ts';
import { readonlyLinuxProblem, readonlyLinuxRefusal } from './readonly-linux.ts';
import { parseProfile } from './profile.ts';
import { checkCommandsKnown, checkContractShape, checkExpectedSources } from './checks.ts';
import { lookupMethod } from './contract-lookup.ts';
import { generateWorkbook } from './generate.ts';
import { readSlots } from './slots.ts';
import { readWorkbook } from './workbook.ts';
import { planSubject } from './subject.ts';
import { coreModel } from '../testing/workbook-model.ts';
import { AUTOID, COMMAND_CATALOG, CONTRACT_DOC, MANIFEST_DOC, PROFILE_DOC, QUOTE, bedsOf, contractOf, goodData } from './test-support.ts';
import { caseGroup } from '../testing/frozen-run.ts';
import { entry, profileDocument } from '../testing/runtime.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { contractFixture, methodSource, signContract } from '../testing/contract-lookup-fixture.ts';

test('the host reader uses the same table of allowed awk and sed programs as the gateway', () => {
  const differences: string[] = [];
  for (const [name, table] of Object.entries(programs)) {
    for (const group of ['accept', 'refuse'] as const) for (const [n, program] of table[group].entries()) {
      const problem = readonlyLinuxRefusal(`${name === 'awk' ? 'awk' : 'sed -n'} '${program}' f`);
      if ((problem === null) !== (group === 'accept')) differences.push(`${name} ${group} ${n}`);
    }
  }
  assert.deepEqual(differences, []);
});

test('readonlyLinuxProblem accepts allowlisted single commands, safe pipelines and 2>&1', () => {
  const allowed = [
    HOST_LINE,
    HOST_PACKAGES_LINE,
    'uname -sr',
    'id',
    'whoami',
    'hostname',
    'hostname -f',
    'uptime',
    'date',
    'date -u +%s',
    'free -m',
    'df -h',
    'df -h --total',
    'df --si',
    'du -sh /tmp',
    'ps aux',
    'ss -tlnp',
    'ss -s',
    'ss --summary',
    'netstat -tulpn',
    'arp -n',
    'which curl nghttp h2load openssl tcpdump',
    'cat /etc/os-release',
    'head -n 20 /etc/hosts',
    'tail -n 5 /etc/hosts',
    'ls -la /tmp',
    'stat /etc/hosts',
    'file /bin/sh',
    'file -bi /bin/sh',
    'file -m /usr/share/misc/magic /bin/sh',
    "grep -E '80|443' /etc/services",
    'egrep -i http /etc/services',
    'fgrep localhost /etc/hosts',
    'wc -l /etc/hosts',
    'ip addr show',
    'ip -6 route list',
    'ip -4 neigh',
    'ip link',
    'ip address',
    'ifconfig',
    'ifconfig eth0',
    'ifconfig -a',
    "sed -n '1,5p' /etc/hosts",
    "awk '{print $1}' /etc/hosts",
    'cut -d: -f1 /etc/passwd | sort | uniq -c | tr a-z A-Z',
    "find /etc -maxdepth 1 -name '*.conf'",
    'curl -V',
    'curl --version',
    'nghttp --version',
    'h2load --version',
    'openssl version',
    'openssl version -a',
    'openssl x509 -in /etc/ssl/cert.pem -noout -text -dates',
    "ss -tlnp 2>&1 | grep -E ':80|:443' | head -n 20",
    'ls /etc/nginx && cat /etc/nginx/nginx.conf | wc -l',
    'which nghttp || which curl',
  ];
  for (const cmd of allowed) {
    assert.equal(readonlyLinuxProblem(cmd), null, cmd);
  }
});

test('each refusal of a read-only command has an English text beside the words of the Hub, which stay as they were', () => {
  // An entry without a third text is said in English on the Hub as well.
  const cases: Array<[string, string, string?]> = [
    [7 as unknown as string, '只读 Linux 命令必须是字符串', 'must be a string'], [' ', '只读 Linux 命令不能为空', 'is empty'], ['uname\nid', '只读 Linux 命令必须是单行文字，不能包含换行或控制字符', 'one line'], ['echo "x', '只读 Linux 命令引号必须成对且不能以反斜杠结尾', 'quotes'],
    ['uname | | wc', '只读 Linux 命令包含空的管道或分隔段', 'nothing between'], ['2>&1 uname', '2>&1 必须跟在只读命令之后', 'behind a read-only command'], ['uname 2>&1x', '只读 Linux 命令禁止除 2>&1 外的重定向语法', 'no redirection but 2>&1'],
    ['(uname)', '只读 Linux 命令禁止子 shell 或花括号块语法', 'subshell'], ['uname > x', '只读 Linux 命令禁止重定向语法（仅允许 2>&1）', 'only 2>&1 is allowed'], ['uname &', '只读 Linux 命令禁止后台运行 & 或 &> 重定向', '(background)'],
    ['uname |& wc', '只读 Linux 命令禁止 |& 语法', '|&'], ['uname ;; id', '只读 Linux 命令禁止 ;; 语法', ';;'], ['uname # x', '只读 Linux 命令禁止 shell 注释 #', '(#)'], ['uname |', '只读 Linux 命令不能以管道或分隔符结尾', 'does not end in a pipe'],
    ["sed -n '/x' f", 'sed 正则地址没有闭合，或方括号里有斜杠', 'an address'], ["sed -n '\\,x' f", 'sed 仅允许只读子命令，不允许 "\\\\"', 'read-only commands'], ["sed -n 's' f", 'sed 替换表达式不完整', 'not complete'], ["sed -n 's/a' f", 'sed 替换表达式没有闭合，或方括号里有斜杠', 'not closed'],
    ["sed -n 's/a/b/w' f", 'sed 禁止执行命令（e）或写文件（w/W）标志', '(w, W)'], ["sed -n 'w x' f", 'sed 仅允许只读子命令，不允许 "w"', '"w"'],
    ["awk 'BEGIN{system(1)}'", 'awk 禁止调用 system()', 'system()'], ["awk '{getline}' f", 'awk 禁止使用 getline', 'getline'], [`awk '{print | "sh"}' f`, 'awk 程序内禁止管道执行', 'pipe'], [`awk '{print > "x"}' f`, 'awk 禁止重定向写文件', 'redirection'],
    ['ip -force addr', 'ip 不允许选项 -force', '-force'], ['ip', 'ip 仅允许只读子命令 addr/address/route/link/neigh（收到 空）', 'got nothing'], ['ip rule', 'ip 仅允许只读子命令 addr/address/route/link/neigh（收到 rule）', 'got rule'],
    ['ip addr show add', 'ip addr 禁止修改动作 add', 'got add'], ['ip addr help', 'ip addr 仅允许 show/list/dev 只读查询（收到 help）', 'got help'], ['ifconfig eth0 up', 'ifconfig 仅允许无参数或单个接口名只读查询', 'one interface'], ['find . -delete', 'find 禁止修改或执行选项 -delete', 'got -delete'],
    ['openssl version -z', 'openssl version 不允许参数 -z', 'allowed: -a'], ['openssl enc', 'openssl 仅允许 version 或 x509 -noout 只读查询（收到 enc）', 'got enc'], ['openssl', 'openssl 仅允许 version 或 x509 -noout 只读查询（收到 空）', 'got nothing'],
    ['hostname other', 'hostname 仅允许只读显示选项（禁止修改主机名参数 other）', 'got other'], ["'' -a", '只读 Linux 命令段缺少可执行程序名', 'names no program'], ['A=1 uname', '只读 Linux 命令禁止环境变量赋值前缀 A=1', 'got A=1'], ['/bin/uname', '只读 Linux 命令必须使用白名单内的裸命令名（不允许路径 /bin/uname）', 'got /bin/uname'],
    ['cat $x', 'Shell variable and command expansion is forbidden'], ['cat "$x"', 'Shell variable and command expansion is forbidden'], ['cat *', 'Unquoted filename expansion is forbidden; quote or escape the literal pattern'], ["sed 's/a/b/' f", 'sed requires -n, --quiet or --silent'], ["awk '@include \"x\"' f", 'awk forbids loading external code'],
    ['date 2020', 'date requires + at the start of every format operand'], ['uniq a b', 'uniq forbids an output file operand'], ['openssl x509 -in a', 'openssl x509 requires -noout'], ['head -n', 'head argument 1: received "-n"; -n requires a value'], ['head --lines', 'head argument 1: received "--lines"; --lines requires a value'],
    ['nghttp x', 'nghttp may only be asked for its version (--version); a request belongs in a step of the plan.'], ['h2load x', 'h2load may only be asked for its version (--version); a request belongs in a step of the plan.'],
  ];
  for (const [command, message, english] of cases) {
    const refusal = readonlyLinuxRefusal(command);
    assert.equal(refusal?.message, message, String(command)); assert.equal(readonlyLinuxProblem(command), message);
    assertEnglish(refusal!.english, String(command));
    if (english === undefined) assert.equal(refusal!.english, message); else assert.ok(refusal!.english.includes(english), `${english} in ${refusal!.english}`);
  }
  for (const command of ['rm x', 'cat --other', 'cat -Q', 'find . --other', 'openssl x509 -other', 'curl http://192.0.2.1/']) { const refusal = readonlyLinuxRefusal(command)!; assertEnglish(refusal.english, command); assert.equal(refusal.english, refusal.message); }
  assert.equal(readonlyLinuxRefusal('uname -sr'), null);
});

test('readonlyLinuxProblem refuses empty, multiline, unbalanced, substitution, redirection, background and mutating commands', () => {
  const forbidden = [
    '',
    '   ',
    'uname -a\nid',
    'echo "unclosed',
    'uname -a\\',
    'uname -a \\\\',
    'uname -a &',
    'cat /etc/hosts > /tmp/x',
    'uname -a >> /tmp/x',
    'ss -tlnp &> /tmp/x',
    'ss -tlnp 2>/tmp/err',
    'cat < /etc/hosts',
    'cat $(echo /etc/hosts)',
    'cat `echo /etc/hosts`',
    '(uname -a)',
    '{ uname -a; }',
    'uname -a # comment',
    'FOO=1 cat /etc/hosts',
    '/bin/cat /etc/hosts',
    'rm -rf /tmp/x',
    'mv /tmp/a /tmp/b',
    'cp /tmp/a /tmp/b',
    'dd if=/dev/zero of=/tmp/x',
    'cat /etc/hosts | tee /tmp/x',
    'chmod 777 /tmp/x',
    'chown root /tmp/x',
    'kill -9 1',
    'pkill python3',
    'killall nginx',
    'reboot',
    'shutdown -h now',
    'halt',
    'poweroff',
    'init 0',
    'systemctl restart nginx',
    'service nginx stop',
    'mount /dev/sda1 /mnt',
    'umount /mnt',
    'mkfs.ext4 /dev/sdb',
    'fdisk -l',
    'iptables -F',
    'ip6tables -F',
    'nft list ruleset',
    'tc qdisc del dev eth0 root',
    'sysctl -w net.ipv4.ip_forward=1',
    "python3 -c 'print(1)'",
    'python -V',
    "perl -e '1'",
    'sh -c id',
    'bash -c id',
    'su -',
    'sudo uname',
    'passwd',
    'useradd bob',
    "sed -i 's/a/b/' /tmp/f",
    "sed 's/a/b/' /tmp/f",
    "sed -n '1e id' /etc/hosts",
    "sed -n '1w /tmp/x' /etc/hosts",
    "awk 'BEGIN{system(\"id\")}'",
    "awk '{print $1 > \"/tmp/x\"}' /etc/hosts",
    "awk 'BEGIN{\"id\" | getline x}'",
    'find /tmp -delete',
    'find /tmp -exec rm {} +',
    'find /tmp -ok echo {} ;',
    'find /tmp -fprint /tmp/x',
    'ip addr add 192.0.2.1/24 dev eth0',
    'ip route del default',
    'ip link set eth0 down',
    'ip neigh flush all',
    'ip netns list',
    'ifconfig eth0 192.0.2.1',
    'ifconfig eth0 down',
    'curl http://192.0.2.90/',
    'curl -V http://192.0.2.90/',
    'nghttp https://192.0.2.90/',
    'h2load https://192.0.2.90/',
    'openssl req -new',
    'openssl x509 -in cert.pem -out /tmp/x',
    'openssl x509 -in cert.pem -text',
    "date -s '2026-01-01'",
    'hostname evil',
    'sort -o /tmp/x /etc/hosts',
    'uniq /etc/hosts /tmp/out',
    'ss -K',
    'ss -K dst 192.0.2.1',
    'ss --kill',
    'ss --ki',
    'ss -tlnpK',
    'file -C -m /tmp/x',
    'file --compile -m /tmp/x',
    'file --co -m /tmp/x',
    'df --sync',
    'df --sy',
    'arp -d 192.0.2.1',
    'arp -s 192.0.2.1 00:11:22:33:44:55',
    'uname -a |',
    '| cat /etc/hosts',
    'uname -a;; id',
  ];
  for (const cmd of forbidden) {
    assert.notEqual(readonlyLinuxProblem(cmd), null, cmd);
  }
});

function deviceReadonlySetup() {
  const doc = structuredClone(CONTRACT_DOC) as any;
  const source = `src:${'a'.repeat(64)}/json@1/p`;
  doc.roles.device_readonly_shell = { source: `${source}/roles/device_readonly_shell`, bed_member: false };
  doc.effects.device_ro = { source: `${source}/effects/device_ro`, roles: ['device_readonly_shell'], budget: 10, allowed_literals: [], command_roles: [] };
  doc.entries.push({
    ...entry('widget-seat', 'cmd', [{ name: 'command', kind: 'positional_only', required: true, default: null }]),
    dispatch: 'cmd_primitive',
    typed_authority: { source: `${source}/methods/cmd`, parameters: { command: { type: 'text', role: 'device_readonly_shell' } }, effects: ['device_ro'] },
  });
  const contract = signTypedRuntime(doc) as any;
  const profile = profileDocument(contract) as any;
  profile.allowed.push({ object: 'widget-seat', method: 'cmd', parameters: { command: 'device_readonly_shell' } });
  return { contract, profile };
}

test('device_readonly_shell requires a seat in profile, validates readonlyLinuxProblem, skips CLI tree and cleanup, and supports workbook round-trip', () => {
  const { contract, profile } = deviceReadonlySetup();
  assert.equal(parseProfile(profile, contractOf(contract), bedsOf()).ok, true);

  const nonSeat = structuredClone(profile);
  nonSeat.seats = [];
  nonSeat.allowed = nonSeat.allowed.filter((row: { method: string }) => row.method !== 'configure');
  const badSeat = parseProfile(nonSeat, contractOf(contract), bedsOf());
  assert.equal(badSeat.ok, false);
  if (!badSeat.ok) assert.ok(badSeat.problems.some((p) => p.message.includes('设备只读 shell 参数没有匹配的座位')));

  const data = goodData();
  delete data.command_identities;
  data.steps = [
    { object: 'widget-seat', method: 'cmd', args: ['ss -tlnp'], keywords: {}, description: '查看设备底层监听端口' },
  ];
  data.expects = [{ text: 'LISTEN', quote: { reference: QUOTE.reference, text: 'LISTEN' }, after: 1 }];
  const fields = { autoid: AUTOID, title: '设备只读 shell 合成用例', path: ['合成文档', '设备只读 shell 合成用例'], priority: '2', steps: [{ text: '检查监听' }], expected: ['LISTEN'] };
  const cg = caseGroup({ contract, profile, manifest: MANIFEST_DOC });
  const raw = {
    item: { id: 'doc-1:c-ro', location: QUOTE.reference, fields },
    slots: { plan: [{ data }] },
    catalog: COMMAND_CATALOG.entries,
    catalog_complete: true,
    context: { command_policy: COMMAND_CATALOG.policy, root: COMMAND_CATALOG.root, groups: [cg.group] },
    objects: cg.objects,
  };
  const subject = planSubject(raw);

  const shape = checkContractShape({ subject, objects: cg.objects });
  assert.ok(shape.every((row) => row.verdict === 'pass'), JSON.stringify(shape));
  const cmds = checkCommandsKnown({ subject, objects: cg.objects });
  assert.ok(cmds.every((row) => row.verdict === 'pass'), JSON.stringify(cmds));
  const expected = checkExpectedSources({ subject, objects: cg.objects });
  assert.ok(expected.every((row) => row.verdict === 'pass'), JSON.stringify(expected));

  const parsedContract = contractOf(contract);
  const parsedProfile = parseProfile(profile, parsedContract, bedsOf());
  assert.ok(parsedProfile.ok);
  const parsedSlots = readSlots(data);
  assert.ok(parsedSlots.ok);
  const genInput = { slots: parsedSlots.slots, fields: { ...fields, command_catalog: COMMAND_CATALOG }, contract: parsedContract, profile: parsedProfile.profile, plan_run: 'run_01plan000000000000000001', build: 'b1' };
  const workbookBytes = generateWorkbook(genInput);
  const readBack = readWorkbook(coreModel(workbookBytes), genInput);
  assert.equal(readBack.ok, true, JSON.stringify(readBack));

  const badData = structuredClone(data);
  badData.steps[0]!.args = ['rm -rf /tmp/x'];
  const badSubject = planSubject({ ...raw, slots: { plan: [{ data: badData }] } });
  const badShape = checkContractShape({ subject: badSubject, objects: cg.objects });
  assert.ok(badShape.some((row) => row.verdict === 'fail' && row.code === 'case-compile.method_forbidden'), JSON.stringify(badShape));
});

test('contract-lookup describes device_readonly_shell accurately', () => {
  const fx = contractFixture();
  const sourceUrl = `src:${'7'.repeat(64)}/json@1/p`;
  fx.contract.roles.device_readonly_shell = { source: `${sourceUrl}/roles/device_readonly_shell`, bed_member: false };
  fx.contract.effects.effect_ro = { source: `${sourceUrl}/effects/effect_ro`, roles: ['device_readonly_shell'], budget: 10, allowed_literals: [], command_roles: [] };
  fx.contract.entries.push({
    ...entry('widget-seat', 'cmd', [{ name: 'command', kind: 'positional_only', required: true, default: null }]),
    dispatch: 'cmd_primitive',
    typed_authority: { source: `${sourceUrl}/methods/cmd`, parameters: { command: { type: 'text', role: 'device_readonly_shell' } }, effects: ['effect_ro'] },
  });
  fx.contract = signContract(fx.contract);
  fx.profile.allowed.push({ object: 'widget-seat', method: 'cmd', parameters: { command: 'device_readonly_shell' } });
  const answer = lookupMethod(methodSource(fx), 'widget-seat.cmd');
  assert.ok(answer.includes('role device_readonly_shell'), answer);
  assert.ok(answer.includes('Device read-only shell (device_readonly_shell)'), answer);
  assert.ok(answer.includes('bypasses device CLI tree and has no cleanup obligation'), answer);
});

// These are parser inputs only. No listed command is run.
test('read-only options require complete names and consume their values before recognizing --', () => {
  const allowed = [
    "sed --quiet --expression='1,5p' /etc/hosts",
    "sed --silent --expression '1p' /etc/hosts",
    "sed -ne'1p' /etc/hosts",
    "sed -n -- '1p' /etc/hosts",
    "awk --field-separator=: --source='{print $1}' /etc/passwd",
    "awk --field-separator : --source '{print $1}' /etc/passwd",
    "awk -F: '{print $1}' /etc/passwd",
    "date --date=now +%s",
    "date --date now +%s",
    "date -udnow +%s",
    "sort --key=1 /etc/hosts",
    "sort --key 1 /etc/hosts",
    "sort -nk1 /etc/hosts",
    "uniq --skip-fields=1 /etc/hosts",
    "uniq --skip-fields 1 /etc/hosts",
    "uniq -cf1 /etc/hosts",
    "grep --regexp='--output' /etc/hosts",
    "grep -- --output /etc/hosts",
    "cat -- --output",
    "ls --color=never /etc/hosts",
    "file --magic-file=/usr/share/misc/magic /bin/sh",
    "file --magic-file /usr/share/misc/magic /bin/sh",
    "ss --tcp --numeric",
    "df --no-sync --total",
    "arp --numeric",
    "openssl x509 -in /etc/ssl/cert.pem -noout -subject -nameopt RFC2253",
  ];
  for (const line of allowed) assert.equal(readonlyLinuxProblem(line), null, line);
  const forbidden = [
    "awk '@include \"/tmp/example\"'",
    "awk '@load \"example\"'",
    "sed -n '1w /tmp/example' -e p /etc/hosts",
    "sed -n --in=.bak p /etc/hosts",
    "sed -n --in-place=.bak p /etc/hosts",
    "sed --qui -n p /etc/hosts",
    "sed -n --ex p /etc/hosts",
    "sed -ni.bak p /etc/hosts",
    "sed -n --fil=/tmp/script /etc/hosts",
    "sed -n --file /tmp/script /etc/hosts",
    "sed -n --expression -- --in-place p /etc/hosts",
    "sort --out=/tmp/example /etc/hosts",
    "sort --output /tmp/example /etc/hosts",
    "sort -no/tmp/example /etc/hosts",
    "sort --compress-prog=/bin/false /etc/hosts",
    "sort --compress-program /bin/false /etc/hosts",
    "sort --ke=1 /etc/hosts",
    "date --s=now",
    "date --set now",
    "date -usnow",
    "date --da=now",
    "date --date -- --set now",
    "awk --fil=/tmp/example",
    "awk --file /tmp/example",
    "awk --incl=/tmp/example",
    "awk --load /tmp/example",
    "awk -bf/tmp/example",
    "awk -bl/tmp/example",
    "awk -Wfile=/tmp/example",
    "awk --dum=/tmp/example '{print $1}'",
    "awk --profile=/tmp/example '{print $1}'",
    "awk --field-separator -- --file /tmp/example",
    "arp --set=192.0.2.1",
    "arp --de=192.0.2.1",
    "arp --file=/tmp/example",
    "ss -D/tmp/example",
    "ss --diag=/tmp/example",
    "ss --di=/tmp/example",
    "ss -F -- -K",
    "file -m -- --compile /tmp/example",
    "file --magic-file -- -C /tmp/example",
    "file --co=/tmp/example",
    "df --syn",
    "uniq --skip-fields=1 /etc/hosts /tmp/example",
    "uniq -cf1 /etc/hosts /tmp/example",
    "uniq --skip-f=1 /etc/hosts",
    "openssl x509 --noout",
    "openssl x509 -in -noout",
    "openssl x509 -noout --out=/tmp/example",
    "ls --color=never --unknown",
    "grep --reg=foo /etc/hosts",
    "wc --lin /etc/hosts",
    "find /etc --unknown",
    "ip --foo addr show",
    "hostname --fq",
    "curl --ver",
    "nghttp --ver",
    "h2load --ver",
    "sed -n $OPTION p /etc/hosts",
    "sort \"$OPTION\" /etc/hosts",
    "sort --o* /etc/hosts",
  ];
  for (const line of forbidden) assert.notEqual(readonlyLinuxProblem(line), null, line);
});

test('a refused program is answered with the list of programs and the way to see a tool without running it', () => {
  const said = readonlyLinuxProblem('python3 -V')!;
  for (const word of ['python3 is not on', 'Allowed programs:', 'which', 'grep', 'ss', 'which <tool>']) assert.ok(said.includes(word), word);
  assert.ok(!said.includes('host-reads'), 'whether the packages of a host were read is known where the read is made (host-read.ts)');
  assert.equal(readonlyLinuxProblem('python3 --version'), said, 'a program that is not on the list is answered with the list, whatever its options');
  assert.match(readonlyLinuxProblem('h2load --help')!, /Allowed long options.*--version/);
});
