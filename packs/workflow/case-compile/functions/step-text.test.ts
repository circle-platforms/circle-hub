import test from 'node:test';
import assert from 'node:assert/strict';
import { programText, purposeText, workbookTexts, type StepSeen } from './step-text.ts';

const step = (description: string | undefined, more: Partial<StepSeen> = {}): StepSeen => ({ description, where: 'APV_0.cmd_config', line: 'service add "rs1" 192.0.2.10 80', does: 'device', ...more });
const text = (description: string | undefined, more: Partial<StepSeen> = {}): string => workbookTexts([step(description, more)])[0]!;
const host = { where: 'server1.cmd', does: 'host' as const, line: 'python3 /tmp/peer.py serve 18601' };

test('the text says what the step does, without its grounds, its reasons and what is in brackets', () => {
  for (const [written, shown, more] of [
    ['前置：在后台主机放置应答工具，用于打印设备通告的参数，替代上一轮手写帧脚本（重组前置pre-a1-1，未解决问题1：两端抓帧观测）', '前置：在后台主机放置应答工具', host],
    ['前置：按手册HTTP/2基本配置“配置示例”在全局配置模式创建真实服务rs1，不做健康检查（重组前置pre-a1-1）', '前置：在全局配置模式创建真实服务rs1'],
    ['前置：HTTP/2默认禁用，按手册配置示例为服务组g1启用HTTP/2，使设备与后台建立HTTP/2连接', '前置：为服务组g1启用HTTP/2', { line: 'http2 group on "g1"' }],
    ['诊断：请求发起前只读查看真实服务rs1的在册与健康状态留证，不改设备配置、不作字面断言，判定以两端观测为准', '查看：请求发起前查看真实服务rs1的状态', { line: 'show service "rs1"' }],
    ['被测动作 a3“产生查询流量”：同网段主机以 UDP 向监听地址查询该域名的 A 记录（第 1 次）；加 +ignore 使应答截断时不改用 TCP', '步骤：同网段主机以 UDP 向监听地址查询该域名的 A 记录'],
    ['配置记录前，客户端座位以 IPv4 源地址经 TCP 查询同名域名，确认能取到应答', '步骤：客户端主机以 IPv4 源地址经 TCP 查询同名域名', host],
    ['核对：按记录名回显本条记录（命令树第 3 行）', '查看：按记录名回显本条记录', { line: 'show record r1' }],
    ['前置门控：删除后台主机上一轮残留的日志，避免旧日志混入', '前置：删除后台主机以前残留的日志', host],
  ] as Array<[string, string, Partial<StepSeen>?]>) assert.equal(text(written, more), shown);
});

test('a clause that may not stand is not replaced by the next one: the program says what the step does', () => {
  // The clause behind it says what is not checked, and would read as what the step does.
  assert.equal(text('原样执行作者命令：被测对象与边界均未改动，手册仅对这一动作限定 UDP 执行'), '步骤：在设备上执行 service add "rs1" 192.0.2.10 80');
  assert.equal(text('前置：按编写选定的 cfg_real 建链（重组前置pre-a1-1）'), '前置：在设备上执行 service add "rs1" 192.0.2.10 80');
  assert.equal(text(undefined), '步骤：在设备上执行 service add "rs1" 192.0.2.10 80');
  assert.equal(text('', host), '步骤：在测试主机上执行这条命令');
  assert.equal(text('', { line: `service add ${'x'.repeat(40)}` }), '步骤：在设备上执行这条命令');
});

test('the label is one of six, by the call, the label of the plan or the act', () => {
  assert.equal(text('清理 cleanup_cfg_vs', { does: 'undo' }), '清理：撤销前面的配置');
  assert.equal(text('轮内取格：把回显按空白切格，取出第二行的计数存入寄存器a', { does: 'pick' }), '取值：取出第二行的计数');
  assert.equal(text('轮内取格：把回显按空白切格', { does: 'pick' }), '取值：从前面的输出里取一个值');
  assert.equal(text('等待健康检查连续三次通过后再发起请求', { does: 'wait', line: '20' }), '等待：健康检查连续三次通过');
  assert.equal(text(undefined, { does: 'wait', line: '20' }), '等待：20 秒');
  // Whether a step only looks is said by its command, whatever a plan calls it.
  const show = { line: 'show listener' };
  assert.equal(text('只读回读监听地址', show), '查看：回读监听地址');
  assert.equal(text('前置核对：读回监听地址', show), '查看：读回监听地址');
  assert.equal(text('查看被测设备与查询主机之间的监听'), '步骤：查看被测设备与查询主机之间的监听');
  assert.equal(text('前置：读取日志', { ...host, line: 'cat /tmp/a.log' }), '查看：读取日志');
  assert.equal(text('原句动作：等待健康检查成功', host), '等待：健康检查成功');
  assert.equal(text('原句动作暂存：暂存客户端脚本第七段', host), '前置：暂存客户端脚本第七段');
  assert.equal(text('全程不执行任何配置命令'), '步骤：在设备上执行 service add "rs1" 192.0.2.10 80');
  // A plan without labels says what sets up by its structure.
  assert.equal(text('启用日志功能', { setsUp: true }), '前置：启用日志功能');
  assert.equal(text('启用日志功能'), '步骤：启用日志功能');
});

test('what is left of a clause is looked at again, so that no half sentence stands', () => {
  for (const [written, shown, more] of [
    ['前置：按产品声明的互逆取值关闭该功能', '前置：关闭该功能'],
    ['按作者原句在设备上执行查询命令', '步骤：在设备上执行查询命令'],
    ['再次读取应答日志', '查看：再次读取应答日志', { ...host, line: 'cat /tmp/a.log' }],
    ['前置：启用虚拟服务vs1后客户端才以该协议建立连接', '前置：启用虚拟服务vs1', { line: 'virtual enable "vs1"' }],
    ['等待：后端连接建立、配置收敛后', '等待：后端连接建立、配置收敛', { does: 'wait', line: '8' }],
    ['前置：监听地址取本机地址 192.0.2.7', '前置：在设备上执行 listener 192.0.2.7', { line: 'listener 192.0.2.7' }],
    ['把密钥发布到根区：密钥标识段取设备输出', '步骤：把密钥发布到根区'],
    ['在接口地址 2001:db8::70 上配置监听', '步骤：在接口地址 2001:db8::70 上配置监听'],
    ['前置：在后台主机放置本测试包自带的应答工具', '前置：在后台主机放置应答工具', host],
    ['对该域名的资源记录执行签名，为每条记录生成签名', '步骤：对该域名的资源记录执行签名'],
  ] as Array<[string, string, Partial<StepSeen>?]>) assert.equal(text(written, more), shown);
});

test('a name of a field or an id stands only where a command of the plan has it', () => {
  assert.equal(text('把服务加入服务池 pool_web', { line: 'pool member pool_web rs1' }), '步骤：把服务加入服务池 pool_web');
  assert.equal(text('把服务加入 address_bindings 选定的服务池'), '步骤：在设备上执行 service add "rs1" 192.0.2.10 80');
  assert.equal(workbookTexts([step('创建服务池 pool_web', { line: 'pool name pool_web' }), step('查看 pool_web 的成员', { line: 'show pool' })])[1], '查看：查看 pool_web 的成员');
});

test('a file that is sent in parts says in each how many there are', () => {
  const parts = ['放置应答工具（重组前置pre-a1-1）（第 1 段）', '放置应答工具（重组前置pre-a1-1）（第 2 段）', '放置应答工具（重组前置pre-a1-1）'].map((one) => step(one, host));
  assert.deepEqual(workbookTexts(parts), ['前置：放置应答工具（文件第 1 段，共 3 段）', '前置：放置应答工具（文件第 2 段，共 3 段）', '前置：放置应答工具（文件第 3 段，共 3 段）']);
});

test('two steps whose output is checked have no text twice, for the log names a step by it', () => {
  const log = { ...host, line: 'cat /tmp/a.log', checked: true }, read = step('读取客户端日志（第 1 次采样）', log), again = step('读取客户端日志（第 2 次采样）', log);
  assert.deepEqual(workbookTexts([read, step('等待', { does: 'wait', line: '5' }), again]), ['查看：读取客户端日志', '等待：5 秒', '查看：读取客户端日志（第 2 次）']);
});

test('what the program itself wrote stays', () => {
  assert.equal(text('程序加的一步：把测试主机的终端设宽，长命令不折行，后面的步骤不会读错位', host), '程序加的一步：把测试主机的终端设宽，长命令不折行，后面的步骤不会读错位');
  assert.equal(text('查询：查看连接表（重组前置pre-a1-1）（要找的文字还没有出现就隔 2 秒再读，最多读 10 次）', { line: 'show connection' }), '查看：查看连接表（要找的文字还没有出现就隔 2 秒再读，最多读 10 次）');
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
