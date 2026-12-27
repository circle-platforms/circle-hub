import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ownWordsIn, ownWordsOf, planIdsIn } from './own-words.ts';

test('a word of the compile is found in a sentence, and a word in another sense is no such word', () => {
  // Each of these is of the form of a sentence that a real model handed in.
  const refused: Array<[string, string]> = [
    ['上一轮的配置没有清掉。', '本轮'], ['第3轮的取值写死了。', '本轮'], ['三轮沿用同一份配置。', '本轮'], ['每轮都没有收到应答。', '本轮'], ['经过 3 轮，仍然没有应答。', '本轮'],
    ['合成断言要求的文字没有出现。', '断言'], ['检查点落空。', '检查点'], ['判定行读到的是别的命令。', '判定行'], ['计划里的顺序不对。', '计划'], ['方案没有准备合成的上游服务。', '方案'], ['合成用例的方案写错了端口。', '方案'], ['客户端脚本没有等应答就断开。', '脚本'], ['在 log.txt 里没有应答。', 'index.json'],
    ['所用的命令不在册。', '在册'], ['计数没有先取基线。', '基线'],
  ];
  for (const [sentence, word] of refused) assert.deepEqual(ownWordsIn([sentence]), [word], sentence);
  for (const sentence of ['设备按轮询分配请求时跳过了权重为 0 的服务器。', '连续三轮健康检查失败后，设备才把服务器标成不可用。', '设备先检查源地址，再轮流转发。', '每一轮探测都用同一个源端口。', '计划任务到时间后没有执行。', '设备没有检查后端证书。', '设备不支持客户端提出的签名方案。', '设备判定客户端已断开后仍保留连接。', '设备不解析 www.example.com 的 NS 记录。', '执行审核日志的导出命令后没有回显。'])
    assert.deepEqual(ownWordsIn([sentence]), [], sentence);
});

test('the words of a sentence are named as they stand in it, each once, but for those that the author of the case uses', () => {
  assert.deepEqual(ownWordsOf('第 2 轮\n的断言没有通过，合成用例的方案读的是 check.py，断言也读它。', []), ['第 2 轮', '断言', '方案', 'check.py']);
  assert.deepEqual(ownWordsOf('脚本没有执行，本轮也没有。', ['执行合成脚本']), ['本轮']);
  assert.deepEqual(ownWordsOf('设备不支持合成协议。', []), []);
});

// The review of 3.46.0: a reproduction that asked for a.txt was sent back for the name of the file, and stood in no report.
test('how a failure is seen again is held only to the words that point at the compile itself', () => {
  for (const repro of ['客户端请求 http://192.0.2.10/a.txt，查看返回的状态码。', '执行 python3 ask.py。', '每 10 秒发 3 轮。', '第 2 轮请求后查看计数。', '查看基线版本号。', '用脚本连续下载 page.js，下一批再换地址。']) assert.deepEqual(ownWordsOf(repro, [], 'repro'), [], repro);
  assert.deepEqual(ownWordsOf('上一轮的断言没有通过，本批其他用例和本轮的判定行也一样。', [], 'repro'), ['上一轮', '本轮', '本批', '断言', '判定行']);
  assert.deepEqual(ownWordsOf('重跑第 3 轮的脚本。', [], 'repro'), ['第 3 轮']);
  assert.deepEqual(ownWordsOf('客户端请求 a.txt。', [], 'root_cause'), ['a.txt'], 'the sentence on the cause is held to all of them');
});

test('the ids that a writer gave the blocks, the checks and the kept outputs of a plan are words of that plan alone, unless it sends them or the author has them', () => {
  const call = (line: string) => ({ object: 'dut0', method: 'cmd', args: [line], keywords: {} });
  const plan = { slots: { plan: [{ data: { blocks: [{ id: 'b_dig_udp', kind: 'STEP', call: call('dig www.example.com'), assertions: [{ id: 'as_two', op: 'found', literal: 'x' }] }, { id: 'show', kind: 'CAPTURE', register: 'raw_out', call: call('show pool pool_one') }, { id: 'pool_one', kind: 'STEP', call: call('show version') }] } }] } };
  assert.deepEqual(planIdsIn('b_dig_udp 没有应答，as_two 读的是 raw_out。', plan, []), ['b_dig_udp', 'as_two', 'raw_out']);
  // A word of the device that is also an id, an ordinary word, a longer name that begins with an id, and a word of the author.
  assert.deepEqual(planIdsIn('pool_one 没有地址，show 也看不到 b_dig_udp4。', plan, []), []);
  assert.deepEqual(planIdsIn('b_dig_udp 没有应答。', plan, ['执行 b_dig_udp']), []);
  // A name that a check looks for in what the device prints is the device's own. The output that a check reads has a name of the writer too.
  const counted = { slots: { plan: [{ data: { blocks: [{ id: 'cache-hit', kind: 'STEP', output: 'o_cache', call: call('show statistics'), assertions: [{ id: 'as1', output: 'o_cache', op: 'found', literal: 'cache-hit: 5' }] }] } }] } };
  assert.deepEqual(planIdsIn('cache-hit 一直是 0，o_cache 是空的。', counted, []), ['o_cache']);
  assert.deepEqual([planIdsIn('b_dig_udp 没有应答。', null, []), planIdsIn('没有应答。', plan, [])], [[], []]);
  // A plan in steps has ids of its writer too.
  const steps = { slots: { plan: [{ data: { steps: [{ id: 'act_curl', ...call('show version') }, { id: 'pool-one', ...call('show pool pool-one') }], expects: [{ after: 1, text: 'cache-hit: 5' }] } }] } };
  assert.deepEqual(planIdsIn('act_curl 没有应答，pool-one 和 cache-hit 都在。', steps, []), ['act_curl']);
});
