import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ownWordsIn, plainForm } from './own-words.ts';

test('a sentence with a word of the compile in it goes back with that word, and a word in another sense is no such word', () => {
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

test('the form refuses what the words find, and says of each what is not wanted', () => {
  const taken = (sentence: string) => plainForm().filter(({ pattern }) => !new RegExp(pattern, 'u').test(sentence)).map(({ word }) => word);
  assert.deepEqual([taken('设备不支持合成协议。'), taken('第 2 轮\n的断言没有通过')], [[], ['本轮', '断言']]);
  for (const { word, description } of plainForm()) assert.ok(description.startsWith('no ') && description.includes(word), description);
});
