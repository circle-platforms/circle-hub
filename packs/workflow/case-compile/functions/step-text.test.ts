import test from 'node:test';
import assert from 'node:assert/strict';
import { HOST_WIDTH_LINE, HOST_WIDTH_TEXT } from './generated/skills/command-tools/plan-lowering/host-file.ts';
import { callFacts, programText, purposeText, textsUnder, workbookTexts, type StepSeen } from './step-text.ts';

const step = (description: string | undefined, more: Partial<StepSeen> = {}): StepSeen => ({ description, where: 'APV_0.cmd_config', line: 'service add "rs1" 192.0.2.10 80', does: 'device', ...more });
const text = (description: string | undefined, more: Partial<StepSeen> = {}): string => workbookTexts([step(description, more)])[0]!;
const host = { where: 'server1.cmd', does: 'host' as const, line: 'python3 /tmp/peer.py serve 18601' }, call = '步骤：在设备上执行 service add "rs1" 192.0.2.10 80';

test('the text says what the step does, without its reasons, what is in brackets and a ground in front of it', () => {
  for (const [written, shown, more] of [
    ['前置：在后台主机放置应答工具，用于打印设备通告的参数，替代上一轮手写帧脚本（重组前置pre-a1-1，未解决问题1：两端抓帧观测）', '前置：在后台主机放置应答工具', host],
    ['前置：按手册HTTP/2基本配置“配置示例”在全局配置模式创建真实服务rs1，不做健康检查（重组前置pre-a1-1）', '前置：在全局配置模式创建真实服务rs1'],
    ['前置：HTTP/2默认禁用，按手册配置示例为服务组g1启用HTTP/2，使设备与后台建立HTTP/2连接', '前置：为服务组g1启用HTTP/2', { line: 'http2 group on "g1"' }],
    ['前置：手册“虚拟服务”写明虚拟服务默认禁用，启用虚拟服务vs1', '前置：启用虚拟服务vs1', { line: 'virtual enable "vs1"' }],
    ['被测动作 a3“产生查询流量”：同网段主机以 UDP 向监听地址查询该域名的 A 记录（第 1 次）；加 +ignore 使应答截断时不改用 TCP', '步骤：同网段主机以 UDP 向监听地址查询该域名的 A 记录'],
    ['配置记录前，客户端座位以 IPv4 源地址经 TCP 查询同名域名，确认能取到应答', call],
    ['客户端座位以 IPv4 源地址经 TCP 查询同名域名，确认能取到应答', '步骤：客户端主机以 IPv4 源地址经 TCP 查询同名域名', host],
    ['核对：按记录名回显本条记录（命令树第 3 行）', '查看：按记录名回显本条记录', { line: 'show record r1', looks: true }],
    ['前置门控：删除后台主机上一轮残留的日志，避免旧日志混入', '前置：删除后台主机以前残留的日志', host],
    ['被测动作（第三组合）发送并读取应答：以 UDP 查询同名域名', '步骤：以 UDP 查询同名域名', host],
    // Which of two acts is this one's cannot be told by the words between them, so the clause stays whole.
    ['诊断：删除记录之后再重发同一条查询，对照两端的应答', '步骤：删除记录之后再重发同一条查询', { ...host, line: 'dig @192.0.2.1 a.example' }],
    ['门控：确认端口已进入监听状态后再下发配置', '查看：确认端口已进入监听状态后再下发配置', { ...host, line: 'ss -tln', looks: true }],
    ['把密钥发布到根区：密钥标识段取设备输出', '步骤：把密钥发布到根区'],
    ['按作者原句创建记录 record1：类型5为名称，取值 192.0.2.7', '步骤：创建记录 record1', { line: 'record add record1 5 192.0.2.7' }],
    ['前置：在后台主机把终端设宽，长命令不折行', '前置：在后台主机把终端设宽', host],
    ['前置：在后台主机放置本测试包自带的应答工具，用于应答请求', '前置：在后台主机放置应答工具', host],
    ['前置：安装由本包自带的应答工具', '前置：安装由本包自带的应答工具', host],
    ['在接口地址 2001:db8::70 上配置监听', '步骤：在接口地址 2001:db8::70 上配置监听'],
    ['再次读取应答日志', '查看：再次读取应答日志', { ...host, line: 'cat /tmp/a.log', looks: true }],
  ] as Array<[string, string, Partial<StepSeen>?]>) assert.equal(text(written, more), shown);
});

test('a clause loses words at its beginning and its end alone, so that no broken sentence stands', () => {
  const said = [
    '发起保持窗口内的第三次查看并留证', '在分区内按手册配置示例创建服务组g1', '于设备配置就绪前启动应答端', '先于设备启动应答端', '并发发起三条请求', '对关闭主设备高可用功能后的状态做核对', '前后两次查看逐字对照应答',
    '向清单登记的文件服务发起请求', '在四条过滤写法之后再执行查看', '用同一条命令以该协议取回文件', '只读查看监听地址', '原样回显全部记录', '按记录名逐字回显记录', '为该域名补一条地址记录', '客户端用同一源地址改用TCP查询同一域名',
  ];
  for (const one of said) {
    const own = text(one, { looks: true }).replace(/^..：/u, '');
    assert.ok(one.includes(own) || own.startsWith('在设备上执行 '), `${one} became ${own}`);
  }
  // A ground whose end cannot be told, and one behind which no act follows at once, leave the step to its call.
  assert.equal(text('前置：按手册基本系统配置为客户端补静态路由'), '前置：在设备上执行 service add "rs1" 192.0.2.10 80');
});

test('no clause stands in for the one with the act: the program says what the step does by its call', () => {
  // The clause behind it says what is not checked, what comes of it or what it is for, and would read as what the step does.
  assert.equal(text('原样执行作者命令：被测对象与边界均未改动，手册仅对这一动作限定 UDP 执行'), call);
  assert.equal(text('加宽终端，后面的检查不会读错位', host), '步骤：加宽终端');
  assert.equal(text('记录对端已有的节点，确认节点 n1 由本用例新增', { line: 'show peer n1', looks: true }), '查看：记录对端已有的节点');
  // The first clause needs no verb that the program knows: 44 steps of one real compile were said by their calls for the want of one.
  assert.equal(text('查看：读客户端一记录，确认两条HTTP/2连接已建立并各收到200应答。', { where: 'test_env.python_output', line: 'peer.py', does: undefined }), '查看：读客户端一记录');
  assert.equal(text('前置：手册写明该功能默认禁用，启用后该服务同时支持两种协议'), '前置：在设备上执行 service add "rs1" 192.0.2.10 80');
  assert.equal(text('手册载该动作仅在请求为 UDP 时执行，本组合不受限'), call);
  assert.equal(text('本次读取即该命令自身的应答原文'), call);
  assert.equal(text('在绑定该分区的管理会话内'), call);
  assert.equal(text('前置：按编写选定的 cfg_real 建链（重组前置pre-a1-1）'), '前置：在设备上执行 service add "rs1" 192.0.2.10 80');
  assert.equal(text('前置：监听地址取本机地址 192.0.2.7', { line: 'listener 192.0.2.7' }), '前置：在设备上执行 listener 192.0.2.7');
  assert.equal(text('Add the real service'), call);
  assert.equal(text(undefined), call);
  assert.equal(text('', { line: `service add ${'x'.repeat(80)}` }), '步骤：在设备上执行这条命令');
  assert.equal(text('', { ...host, line: 'printf a\nprintf b' }), '步骤：在测试主机上执行这条命令');
  assert.equal(text('', { where: 'APV_0.importKey', line: 'host1', does: undefined }), '步骤：调用 importKey');
});

test('a length that the command contradicts is not said', () => {
  const name = `${'a'.repeat(59)}.${'b'.repeat(59)}.${'c'.repeat(59)}.${'d'.repeat(59)}.example.com`;
  assert.equal(name.length, 251);
  assert.equal(text('把 251 字符域名关联到服务池 pool1', { line: `pool host "${name}" pool1` }), '步骤：把 251 字符域名关联到服务池 pool1');
  assert.equal(text('把 253 字符域名关联到服务池 pool1', { line: `pool host "${name}" pool1` }), '步骤：在设备上执行这条命令');
  // Nothing in the command comes near it, so it says nothing against it.
  assert.equal(text('把 253 字符域名关联到服务池 pool1', { line: 'pool host www.example.com pool1' }), '步骤：把 253 字符域名关联到服务池 pool1');
});

test('the label is one of six, by the call, the act or the label of the plan', () => {
  assert.equal(text('清理 cleanup_cfg_vs', { does: 'undo' }), '清理：撤销前面的配置');
  assert.equal(text('轮内取格：把回显按空白切格，取出第二行的计数存入寄存器a', { does: 'pick' }), '取值：取出第二行的计数');
  assert.equal(text('轮内取格：把回显按空白切格', { does: 'pick' }), '取值：从前面的输出里取一个值');
  // Whether a step only looks is said by its command, whatever a plan calls it.
  const show = { line: 'show listener', looks: true };
  for (const label of ['', '前置核对：', '被测动作：', '清理：']) assert.equal(text(`${label}正向读取监听地址`, show), '查看：正向读取监听地址');
  assert.equal(text('等待后读取监听地址', show), '查看：等待后读取监听地址');
  assert.equal(text('查看被测设备与查询主机之间的监听'), '步骤：查看被测设备与查询主机之间的监听');
  // A command on a host that a plan calls an observation, and that reads or is checked, prepares nothing.
  assert.equal(text('观察：读取抓包里的请求行', { ...host, setsUp: true }), '查看：读取抓包里的请求行');
  assert.equal(text('观察：统计请求行', { ...host, setsUp: true, checked: true }), '查看：统计请求行');
  assert.equal(text('观察：把读数写入暂存文件', { ...host, setsUp: true }), '前置：把读数写入暂存文件');
  assert.equal(text('原句动作：等待健康检查成功', host), '等待：健康检查成功');
  assert.equal(text('原句动作暂存：暂存客户端脚本第七段', host), '前置：暂存客户端脚本第七段');
  assert.equal(text('清理：删除本用例创建的目录', { ...host, line: 'rm -r /tmp/a' }), '清理：删除本用例创建的目录');
  // One of the labels of a plan itself stands. Nine clean-ups of one real compile became 前置, by the 启动 in them, and two looks by their 放置.
  assert.equal(text('清理：停掉本用例在后台主机启动的应答端进程。', { ...host, line: "pkill -f 'peer[.]py' || true" }), '清理：停掉本用例在后台主机启动的应答端进程');
  assert.equal(text('查看：放置停止文件让后台应答端收尾退出。', { ...host, line: 'touch /tmp/peer.stop' }), '查看：放置停止文件让后台应答端收尾退出');
  assert.equal(text('前置：清除全局查询统计', { line: 'clear statistics', looks: true }), '前置：清除全局查询统计');
  assert.equal(text('收尾清理：停掉本用例启动的进程', { ...host, line: "pkill -f 'peer[.]py'" }), '清理：停掉本用例启动的进程');
  // A plan without labels says what sets up by its structure.
  assert.equal(text('启用日志功能', { setsUp: true }), '前置：启用日志功能');
  assert.equal(text('启用日志功能'), '步骤：启用日志功能');
});

test('a wait says what it waits for, or how long it takes', () => {
  const wait = (description: string | undefined): string => text(description, { does: 'wait', line: '20' });
  assert.equal(wait('等待健康检查连续三次通过后再发起请求'), '等待：健康检查连续三次通过');
  assert.equal(wait('等待：后端连接建立、配置收敛后'), '等待：后端连接建立、配置收敛');
  assert.equal(wait('等待被测记录加载生效，再发起查询'), '等待：被测记录加载生效');
  assert.equal(wait('等待使该连接进入不再接受新请求的状态'), '等待：使该连接进入不再接受新请求的状态');
  assert.equal(wait('等待110个流全部建立'), '等待：110个流全部建立');
  for (const one of [undefined, '两次查询之间等待', '再等待二十秒，用于分辨日志是否迟到', '等待 20 秒，再创建记录', '第一组合后间隔20秒再回读日志', '读取日志后再留等待，供下一次读取']) assert.equal(wait(one), '等待：20 秒');
});

test('a name of a field or an id stands only where a command of the plan has it', () => {
  assert.equal(text('把服务加入服务池 pool_web', { line: 'pool member pool_web rs1' }), '步骤：把服务加入服务池 pool_web');
  assert.equal(text('把服务加入 address_bindings 选定的服务池'), call);
  assert.equal(workbookTexts([step('创建服务池 pool_web', { line: 'pool name pool_web' }), step('查看 pool_web 的成员', { line: 'show pool', looks: true })])[1], '查看：查看 pool_web 的成员');
});

test('a file that is sent in parts says in each how many there are', () => {
  const parts = ['放置应答工具（重组前置pre-a1-1）（第 1 段）', '放置应答工具（重组前置pre-a1-1）（第 2 段）', '放置应答工具（重组前置pre-a1-1）'].map((one) => step(one, host));
  assert.deepEqual(workbookTexts(parts), ['前置：放置应答工具（文件第 1 段，共 3 段）', '前置：放置应答工具（文件第 2 段，共 3 段）', '前置：放置应答工具（文件第 3 段，共 3 段）']);
});

test('two steps whose output is checked have no text twice, for the log names a step by it', () => {
  const log = { ...host, line: 'cat /tmp/a.log', checked: true, looks: true }, read = step('读取客户端日志（第 1 次采样）', log), again = step('读取客户端日志（第 2 次采样）', log);
  assert.deepEqual(workbookTexts([read, step('等待', { does: 'wait', line: '5' }), again]), ['查看：读取客户端日志', '等待：5 秒', '查看：读取客户端日志（第 2 次）']);
  // A text that does not name its command would tell of a second run of one command.
  const long = (n: number): StepSeen => step('', { ...log, line: `cat /tmp/${n}${'a'.repeat(80)}` });
  assert.deepEqual(workbookTexts([long(1), long(2)]), ['查看：在测试主机上执行这条命令', '查看：在测试主机上执行这条命令（第 2 条）']);
});

test('the profile says what a call is, and the policy of the product which device commands only read', () => {
  const allowed = [['APV_0', 'cmd_config', { cmd: 'device_cli', timeout: 'runner_option' }], ['server1', 'cmd', { cmd: 'host_shell' }], ['time', 'sleep', { t: 'wait' }], ['APV_0', 'importKey', { host: 'ssl_material' }]].map(([object, method, parameters]) => ({ object, method, parameters })) as Parameters<typeof callFacts>[0];
  const steps = [['APV_0.cmd_config', 'display  listener'], ['APV_0.cmd_config', 'displays on'], ['server1.cmd', 'cat /tmp/a.log'], ['time.sleep', '3'], ['APV_0.importKey', 'host1']].map(([where, line]) => ({ where: where!, line, description: '' }));
  assert.deepEqual(textsUnder(steps, callFacts(allowed, { read_only: ['/commands/display'] })), ['查看：在设备上执行 display  listener', '步骤：在设备上执行 displays on', '查看：在测试主机上执行 cat /tmp/a.log', '等待：3 秒', '步骤：调用 importKey']);
  assert.equal(textsUnder(steps, callFacts(allowed, undefined))[0], '步骤：在设备上执行 display  listener');
});

test('what the program itself wrote stays, and its line that widens a terminal has one text', () => {
  assert.equal(text('先在主机上落一条命令占住读窗', { ...host, line: HOST_WIDTH_LINE }), HOST_WIDTH_TEXT);
  assert.equal(text('程序加的一步：把测试主机的终端设宽，长命令不折行，后面的步骤不会读错位', host), '程序加的一步：把测试主机的终端设宽，长命令不折行，后面的步骤不会读错位');
  assert.equal(text('查询：查看连接表（重组前置pre-a1-1）（要找的文字还没有出现就隔 2 秒再读，最多读 10 次）', { line: 'show connection', looks: true }), '查看：查看连接表（要找的文字还没有出现就隔 2 秒再读，最多读 10 次）');
});

test('a script is said in one clause, and its comments lose the workings alone', () => {
  assert.equal(purposeText('在后台主机应答设备转发的请求，逐帧打印，供本轮判定（重组前置pre-a1-1）', 'peer.py'), '在后台主机应答设备转发的请求');
  assert.equal(purposeText('按归因建议重写', 'peer.py'), '测试主机上执行的程序 peer.py');
  const program = '"""应答端：收发帧。\n\n打印格式与上一轮通过的工具一致。只用标准库（本用例第5轮拆成两个文件）。\n"""\nimport sys\n# 第 2 轮修正：先发前言\nprint("第 2 轮 # 上一轮")  # 打印结果，上一轮漏了\nx = \'\'\'上一轮\'\'\'\n';
  assert.equal(programText(program), '"""应答端：收发帧。\n\n只用标准库。\n"""\nimport sys\n# 先发前言\nprint("第 2 轮 # 上一轮")  # 打印结果，\nx = \'\'\'上一轮\'\'\'\n');
  // A text that the program prints is no comment.
  assert.equal(programText('"""上一轮的写法"""\nprint(__doc__)\n'), '"""上一轮的写法"""\nprint(__doc__)\n');
  assert.equal(programText('x = 1  # 一次读一帧\n'), 'x = 1  # 一次读一帧\n');
});
