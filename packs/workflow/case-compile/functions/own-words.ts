// The words of the compile's own workings that a sentence for people does not have. The analyst hands in the root cause of a case for readers who have seen neither the plan nor its run. Of the first 25
// that a real model wrote ten had such a word: a round, a check of the plan, a script, or a word its writers use among themselves. The program looks for them in the conclusion that was handed in, and the
// sentence goes back once with those that it has (workflows/compile-flow.js). No model reads the list beforehand: the owner wants no such list in what a model is told (2026-12-24).
//
// A word is meant in its own sense alone. 轮询 is a method and three 轮 of health checks are the device's; 轮 behind 本, 上一 or 第 3 is a round of the compile. 签名方案 is a term of a protocol, and 方案
// alone is what analysts call the plan: the user refused such a cause on 2026-12-24. And a word that the author of the case uses is a word of the case.

import { isRecord } from './text.ts';

/**
 * `find`: where the word has the sense that is meant. `repro`: the same in what says how a failure is seen again, and null where the word is always of the failure there: that names files, scripts, versions and rounds of requests of its own. A
 * reproduction that asked for a.txt was sent back for the name of the file.
 */
export interface OwnWord { word: string; find: string; repro?: string | null }
export const OWN_WORDS: readonly OwnWord[] = [
  { word: '本轮', find: '(?:第\\s*[0-9一二三四五六七八九十两几]+|[本上下前后这那该某同](?:\\s*[0-9一二三两几]+)?)\\s*轮(?!询|流|转|换|廓|值)|[0-9一二三四五六七八九十两几多每各首末]\\s*轮(?=沿用|次|执行|测试|分析|编写|[都内里后前中的，,。；;、：:]|$)|轮次', repro: '(?:本|上一?|前一)\\s*轮(?!询|流|转|换|廓|值)|第\\s*[0-9一二三四五六七八九十两几]+\\s*轮(?=的(?:自动化用例|脚本|计划|方案|断言))' },
  { word: '本批', find: '[本同这该上下前后]\\s*批(?!准|发|处理|量)', repro: '(?:本|上一?)\\s*批(?!准|发|处理|量)' },
  { word: '断言', find: '断言' },
  { word: '检查点', find: '检查点' },
  { word: '判定行', find: '判定[行点]' },
  { word: '计划', find: '计划(?!任务|备份|重启|维护|停机)' },
  { word: '方案', find: '(?<![证权密名码缩度份署])方案' },
  { word: '脚本', find: '脚本', repro: null },
  { word: 'index.json', find: '[A-Za-z0-9_-]+\\.(?:json|md|py|sh|js|ts|log|txt|xlsx)\\b', repro: null },
  { word: '在册', find: '在册' },
  { word: '裁定', find: '裁定' },
  { word: '基线', find: '基线', repro: null },
];
const found = ({ find }: OwnWord, text: string): boolean => new RegExp(find, 'u').test(text);
/** Those that a text has. */
export const ownWordsIn = (texts: readonly string[]): string[] => OWN_WORDS.filter((one) => texts.some((text) => found(one, text))).map(({ word }) => word);
const rows = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? value.filter(isRecord) : []);
/**
 * The ids of a plan that a sentence has: those of its steps, its blocks, its checks and the outputs that it keeps. The writer made them up, and nobody who has not read the plan knows them. A name that the plan sends to a device or a host, or looks for in
 * what they print, is one of the test environment as well, a plain word such as show may mean itself, and a word of the author is his.
 */
export function planIdsIn(sentence: string, plan: unknown, author: readonly string[]): string[] {
  const slot = rows(isRecord(plan) && isRecord(plan.slots) ? plan.slots.plan : null)[0], data = isRecord(slot?.data) ? slot.data : isRecord(plan) ? plan : {}, blocks = rows(data.blocks), steps = rows(data.steps);
  const sent = JSON.stringify([data.scripts ?? null, ...steps.map((step) => [step.call ?? null, step.args ?? null, step.keywords ?? null]), ...rows(data.expects).map((one) => one.text ?? null), ...blocks.map((block) => [block.call ?? null, block.select ?? null, ...rows(block.assertions).map((one) => one.literal ?? null)])]);
  const ids = new Set([...steps.map((step) => step.id), ...blocks.flatMap((block) => [block.id, block.register, block.output, ...rows(block.assertions).flatMap((one) => [one.id, one.output])])].filter((id): id is string => typeof id === 'string' && /[_-]/.test(id) && !sent.includes(id) && !author.some((text) => text.includes(id))));
  return [...ids].filter((id) => new RegExp(`(?<![\\w-])${id.replaceAll(/[^\w]/g, '\\$&')}(?![\\w-])`).test(sentence));
}
/** Those that a sentence has, as they stand in it and each once, but for the ones that the author of the case uses himself. `part`: the part of a conclusion that it is. */
export function ownWordsOf(sentence: string, author: readonly string[], part?: string): string[] {
  const his = ownWordsIn(author);
  return [...new Set(OWN_WORDS.filter(({ word }) => !his.includes(word)).flatMap(({ find, repro = find }) => { const sense = part === 'repro' ? repro : find; return sense === null ? [] : sentence.match(new RegExp(sense, 'gu')) ?? []; }))];
}
