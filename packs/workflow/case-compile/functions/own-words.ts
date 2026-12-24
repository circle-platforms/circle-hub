// The words of the compile's own workings that a sentence for people does not have. The analyst hands in the root cause of a case for readers who have seen neither the plan nor its run. Of the first 25
// that a real model wrote ten had such a word: a round, a check of the plan, a script, or a word its writers use among themselves. Such a sentence goes back where it is handed in, with the word, while the
// model can still write another one. With this form in its hand-in the same model wrote thirteen sentences, and none had one.
//
// A word is refused in its own sense alone. 轮询 is a method and three 轮 of health checks are the device's; 轮 behind 本, 上一 or 第 3 is a round of the compile. 签名方案 is a term of a protocol, and 方案
// alone is what analysts call the plan: the user refused such a cause on 2026-12-24. And a word that the author of the case uses is a word of the case.

/** `find`: where the word has the sense that is meant. `why`: what the model reads of it. */
export interface OwnWord { word: string; find: string; why: string }
const NO_CHECK = 'its readers know of no check of a plan', UNKNOWN_WORD = 'its readers do not know this word';
export const OWN_WORDS: readonly OwnWord[] = [
  { word: '本轮', find: '(?:第\\s*[0-9一二三四五六七八九十两几]+|[本上下前后这那该某同](?:\\s*[0-9一二三两几]+)?)\\s*轮(?!询|流|转|换|廓|值)|[0-9一二三四五六七八九十两几多每各首末]\\s*轮(?=沿用|次|执行|测试|分析|编写|[都内里后前中的，,。；;、：:]|$)|轮次', why: 'no round of the compile, such as 本轮 or 第 3 轮: its readers know of none' },
  { word: '本批', find: '[本同这该上下前后]\\s*批(?!准|发|处理|量)', why: 'no batch of the compile, such as 本批 or 同批: its readers know of none' },
  { word: '断言', find: '断言', why: `no 断言: ${NO_CHECK}` },
  { word: '检查点', find: '检查点', why: `no 检查点: ${NO_CHECK}` },
  { word: '判定行', find: '判定[行点]', why: `no 判定行 or 判定点: ${NO_CHECK}` },
  { word: '计划', find: '计划(?!任务|备份|重启|维护|停机)', why: 'no 计划: its readers know an 自动化用例' },
  { word: '方案', find: '(?:^|[^证权密名码缩度份署])方案', why: 'no 方案: its readers know an 自动化用例' },
  { word: '脚本', find: '脚本', why: 'no 脚本: its readers know of no script of a plan' },
  { word: 'index.json', find: '[A-Za-z0-9_-]+\\.(?:json|md|py|sh|js|ts|log|txt|xlsx)\\b', why: 'no file, such as index.json or check.py: its readers have none' },
  { word: '在册', find: '在册', why: `no 在册: ${UNKNOWN_WORD}` },
  { word: '裁定', find: '裁定', why: 'no 裁定: say 用户的决定 or 决定' },
  { word: '基线', find: '基线', why: `no 基线: ${UNKNOWN_WORD}` },
];
const found = ({ find }: OwnWord, text: string): boolean => new RegExp(find, 'u').test(text);
/** Those that a text has. */
export const ownWordsIn = (texts: readonly string[]): string[] => OWN_WORDS.filter((one) => texts.some((text) => found(one, text))).map(({ word }) => word);
/** The form of a sentence for people, one part for each word: the refusal of a hand-in names the parts that do not hold, each in the words of its description. */
export const plainForm = (): Array<{ word: string; pattern: string; description: string }> => OWN_WORDS.map(({ word, find, why }) => ({ word, pattern: `^(?![\\s\\S]*(?:${find}))`, description: why }));
