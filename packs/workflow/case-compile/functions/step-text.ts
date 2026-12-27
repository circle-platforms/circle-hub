// What the workbook says of a step, in column D, for the people who read it. They have the workbook alone: neither the recomposition record, nor an earlier plan of the case, nor what an analysis said of it.
// Of the 3,973 descriptions of one delivered workbook 2,330, in 68 of its 72 cases, spoke of those: "替代上一轮手写帧脚本（重组前置pre-a1-1，未解决问题1：两端抓帧观测）". They bore 131 different labels, and named reasons, grounds
// and what is not checked. The user asked what they mean, and wants every case, also of a mind map that nobody has looked at, to read alike (2026-12-25).
//
// So the column does not copy what a plan says of a step. It is put together the same way for every step of every plan, and what it takes from the plan has to pass:
//   1. The label is one of six.
//   2. Behind it stands the one clause that says what the step does. Brackets and the clauses behind it are left out. The clause itself is shortened at its beginning and at its end alone: with words taken out of its middle
//      25 of 6,000 texts were broken sentences, and one named a service that is not there.
//   3. An id or the name of a field stands there only if a command of the plan has it.
//   4. The clause has no word of the workings of a compile.
//   5. Where no clause passes, the program says what the step does by its call. That is no fault: a plain sentence is better than a broken one.
// The rule knows how a sentence is built, and no word of one product. A text in another language than Chinese is said by its call. The plan keeps its words, nothing goes back to a writer, and a plan of an earlier release gets the
// same text as a new one.
import { sourcePlan } from './blocks.ts';
import { HOST_WIDTH_LINE, HOST_WIDTH_TEXT } from './generated/skills/command-tools/plan-lowering/host-file.ts';
import { readonlyLinuxProblem } from './readonly-linux.ts';
import { readSlots, type PlanSlots, type PlanStep } from './slots.ts';
import { isRecord } from './text.ts';

/** One step as the workbook has it. where: the object and the method that it calls. line: the command or the text that it sends. does: what its call says of it. looks: its command only reads. setsUp: the plan names it as what a precondition needs. checked: a check reads its output. */
export interface StepSeen {
  /** The text of the script that the step runs. */
  program?: string | undefined; description?: string; where: string; line?: string; does?: 'wait' | 'undo' | 'pick' | 'device' | 'host'; looks?: boolean; setsUp?: boolean; checked?: boolean }

const NUMBER = '[0-9０-９一二三四五六七八九十两几]+';
/** Words of the workings of a compile: its rounds, its record, its stages and roles, its statements to an auditor. 轮询 is a method, and 三轮 is no round of a compile: only one that is counted or pointed at is meant. */
const WORKINGS = new RegExp([
  `第\\s*${NUMBER}(?:\\s*[、，,/和与至到~-]\\s*${NUMBER})*\\s*轮(?!询)`, `[上前此]\\s*(?:面|述)?\\s*(?:${NUMBER})?\\s*轮(?!询)`, '本\\s*轮(?!询)', '历轮', '轮内', '轮次', '返工', '修订', '整改',
  '重组', '未解决(?:的)?问题', '未决(?:问题|项)?', '待定问题', '缺口', '归因', '失败分析', '(?:审核|审计|复核|保真|盲审)', '裁定', '真机', '上机',
  '契约', '编译(?:包|流水线|工作流|流程|规则|任务)', '(?:编写|写手|模型|子代理|运行器)', '(?:本|该|此)?\\s*计划', '断言', '判定(?:点|行|取数|步)', '标记行', '判据', '检查点', '锚点', '留证', '留档', '留底', '旁证', '佐证', '辅证', '取证', '门控', '孪生', '落盘', '在册',
  '不改写', '原句', '(?:用例|作者)[^，]{0,6}原文', '用例的?(?:句子|语句)', '作者', '结构补全', '适配', '座位', '席位', '下沉', '树签名', '命令树', '同树', '互逆', '逆(?:操作|命令|取值)', '占位', '脚本机制', '规范(?:要求|来源)',
].join('|'), 'u');
/** Those of them that no comment of a program needs: a program may well say 计划 or 断言 of its own work. */
const ROUNDS_AND_RECORD = new RegExp(`第\\s*${NUMBER}(?:\\s*[、，,/和与至到~-]\\s*${NUMBER})*\\s*轮(?!询)(?=[^次]{0,12}(?:修|改|按|拆|重写|编写|失败|实测|教训|新增|返工))|[上前]\\s*(?:${NUMBER})?\\s*轮(?!询)|返工|重组(?:前置|适配|记录)|未解决问题|归因(?:建议|意见)|(?:审核|审计|检查器?)(?:意见|要求)|pre-[a-z]\\d`, 'u');
/** Words of the workings for which the readers have others, or none, in any sentence. */
const PLAIN: ReadonlyArray<[RegExp, string]> = [
  [new RegExp(`(?:第\\s*${NUMBER}|[上前此]\\s*(?:面|述)?\\s*(?:${NUMBER})?|历)\\s*轮(?=(?:测试执行)?(?:可能)?(?:残留|遗留|留下|存留))`, 'gu'), '以前'],
  [/本机(?:座位|席位)(?:主机)?/gu, '本机'], [/主机(?:座位|席位)|(?:座位|席位)(?:主机)?/gu, '主机'], [/语法门控/gu, '语法检查'], [/真机/gu, '设备'],
  // Where a tool comes from: a reader of the workbook does not know which package is meant. It is an attribute in front of a noun, so the sentence is whole without it.
  [/(?<![由是为])(?:[本该此](?:测试|工具|执行|编译)*|(?:测试|工具|执行|编译)+)包自带的?(?=[\p{L}\p{N}])/gu, ''],
];
/** What leads to the object or the means of an act. Words that begin with the same sign and are others are left out. */
const LEADS = '在(?![线册])|把|将(?![要会被来在于])|对(?![端外方照比应象])|为(?!了)|向(?![上下])|从(?![属而])|由(?!于)|用(?![例户途于])|以(?![太及便后前上下内外免])|给(?!出)|让|使用|通过|经(?=由)|到(?![达期])';
/** Verbs that say what a step does. A word that is as often the name of a thing, such as 请求 or 触发, is not among them: a clause that has no other verb is said by its call. */
const ACTS = '停掉|清掉|删掉|部署|补发|补齐|补上|编译|接收|收到|创建|新建|建立|建成|移出|移到|移入|选中|选出|挑出|产生|定义|添加|加入|加回|新增|增加|追加|绑定|关联|挂接|挂入|挂到|指定|设置|设为|设成|配置|调整|修改|改为|改用|改回|改成|切换|启用|开启|打开|使能|禁用|关闭|停用|停止|终止|结束|删除|移除|清除|清空|清理|撤销|恢复|还原|执行|运行|启动|重启|拉起|放置|放到|投放|下发|暂存|写入|写出|写成|写到|保存|存入|存到|转存|复制|拷贝|上传|下载|传到|传入|导入|导出|激活|安装|注册|登记|登录|登出|进入|退出|断开|建链|读取|读回|读出|再读|查看|查询|回读|回查|再查|列出|显示|打印|展示|回显|采集|收集|抓取|取出|取回|取得|取到|提取|摘出|计算|对照|对比|比较|比对|核对|检查|核验|校验|确认|验证|测量|观察|观测|监视|检索|过滤|轮询|等待|等候|等到|暂停|休眠|停留|发起|发送|发出|发布|发往|发给|访问|调用|重发|上送|推送|回应|回复|生成|构造|构建|制造|签发|加密|解密|保持|维持|释放|刷新|探测|申请|预订|开始';
/** Words in which 后 is no word for later. */
const LATER = '(?:以后|之后|(?<![前先最然今背幕])后(?![端台缀续置方面者备门]))';
/** How an act begins: with its verb, or with what leads to its object. "启用后…" says what holds then. */
const ACT = new RegExp(ACTS, 'u'), ACT_FROM = new RegExp(`^(?:${LEADS}|(?:${ACTS})(?!的|${LATER}))`, 'u'), LOOKS = '查看|查询|回读|回查|再查|读取|读回|读出|再读|列出|显示|回显|观察|观测|核对|检查|核验|校验|确认|验证|采集|抓取|轮询|对照|对比|比较|比对|测量|检索', LOOK = new RegExp(`^(?:${LOOKS})$`, 'u');
/** A word that joins a clause to the one before, where what leads to the act follows at once: 并发 and 先后 are words of their own. */
const LED = new RegExp(`^(?:并且?|且|然后|随后|接着|再|先|同时|此处|这里|本步|这一步|本条|本用例|同样)\\s*(?=${LEADS}|${ACTS})`, 'u');
/** The word that leads to a ground, and the words that one ends with: "按手册“配置示例”为…绑定". */
const GROUND = /^(?:先|再|并|仍|继续|随后|然后|同样|严格|统一)?\s*(?:按照|按|依照|依据|根据|参照|仿照|遵照|比照|沿用|照)/u;
const GROUND_ENDS = /(?:示例|序列|说明|要求|条文|写法|方式|步骤|顺序|一节|规定|规则|原则|口径|格式|取值|声明|原句|原文|[”’》」』])(?:的|中|里)?\s*(?:逐字|逐词|原样|照抄|直接)*\s*/gu;
/** A clause that says when or where, and leaves the act to the next one. */
const WHEN = /(?:以?前|之前|以?后|之后|时|期间|过程中|的?同时|完毕后?|就绪后|窗口内|情况下|条件下)$|^在.*[内中上下里侧处]$/u;
/** A clause that leads on to the act behind it: what a document or a default says, and what is not. */
const SAID = ['^(?:产品|本|该)?(?:手册|规格|文档|说明书|条文)', '^[^，；。]{0,2}(?:标准|协议|命令(?:定义|说明)?|用例)[^，；。]{0,30}(?:说明|注明|写明|标明|规定|要求|声明|记载|指出|给出|未|没有|限定|默认)', '^默认|默认(?:为|是|情况|不|仅|只|禁用|启用|值|关闭|开启)', '^(?:否则|不(?!带|加|指定)|未)'], LEADS_ON = new RegExp(SAID.join('|'), 'u');
/** A clause that gives a reason, a rule, a state, a result or a chosen value, and no act. */
const REASON = new RegExp([
  ...SAID, '否则|才能|因为|由于|必须|不支持|即证明|即说明|即表明|应(?:列出|出现|为|返回|显示|包含)|才会|才以', '[未不](?:改动|改变|改写|变|作|做|设|影响|涉及|执行|下发|配置|发送|修改|调整|启用|添加|提供|加载)',
  `^(?!${LEADS}|${ACTS}).*(?:示例|序列|说明|要求|条文|写法|规定|规则|原则|口径|声明)$`, '生效$', '^[^，]{1,14}(?<![立随])即(?![将时使刻便可])',
  // A ground that did not go: where it ends cannot be told.
  '^(?:先|再|并|仍|继续|随后|然后|同样|严格|统一)?\\s*(?:按照|按|依照|依据|根据|参照|仿照|遵照|比照|沿用|照)[^，]{0,4}(?:手册|规格|文档|说明书|条文|标准|协议)',
  // How something is read, and not what.
  `^(?:以|用|按|改用|不带)(?:(?!把|将|对|向|${ACTS}).)*(?:${ACTS})+$`,
  // "服务地址取 192.0.2.1": where a value comes from.
  '^(?!从|由|在|按|用|对|以|把|将|向|再|先|并|只|仅)[^，取]{1,14}(?<![读提获抓选截拉调摘采收])取(?!出|回|得|到|格|证|消|样|自)',
  '^(?:因|故|则|若|如果?|当|即|其中|其|该(?=[^\\p{L}]|值|行|步|处)|此|这|避免|防止|确保|保证|使(?!能|用)|以便|以免|从而|供|便于|用于|用来|作为|无需|仅|需|须|应当)',
].join('|'), 'u');
/** A clause that begins with a thing and says how it is: 响应体已收完, 两端不再有数据. */
const STATE = new RegExp(`^(?!(?:${LEADS})|.{0,40}?(?:${LOOKS}|过滤|提取|打印|执行|运行|启动))[^，]{1,24}?(?:已(?:经)?(?![^，、]{0,14}的)|不再|尚未)`, 'u');
/** What follows an act to say what it is for or what becomes of it. It ends the clause, so what stands before it is whole. */
const PURPOSE = /(?:以便|以免|以防|从而|(?<![迫促即致驱假])使得|(?<![迫促即致驱假])使(?![用能])|(?<!提)供(?!应|电|给)|(?<![适应作通专])用于|用来|(?<!以)便于|确保|保证|避免|防止|作为|留作|(?<![加可难得足])以(?=确认|核对|观察|观测|证明|验证|区分|排除|避免|免|满足|保证|确保|防)|(?<![起出进回下上])来(?=确认|核对|观察|证明|验证|区分|排除)|(?<![合兼])(?:并且?|且)(?=确保|保证|避免|使(?![用能]))).*$/u;
const FILED = /(?<![合兼])(?:并且?|且)?(?:以|作|只读|整段|原样|注册|登记)*(?:留证|留档|留底|备查|取证)$/u;
const LABEL = /^((?:[^，。；：:（(“‘]|“[^”，。；：]{1,20}”){1,24}?)\s*(?:（[^（）]*(?:（[^（）]*）[^（）]*)*）[^，。；：（）]{0,20})?(?:：|:(?=\s|\p{Script=Han}))\s*/u;
const MOST = 80, LEAST = 4;

/** The text without what stands in round brackets of Chinese; those of a command, such as 80(a), stay. */
function unbracketed(text: string): string {
  let depth = 0, out = '';
  for (const c of text) { if (c === '（') depth++; else if (c === '）') depth = Math.max(0, depth - 1); else if (depth === 0) out += c; }
  return out;
}
/** Quotation marks, each with the one that ends it; those of a plan of an earlier release, too. */
const QUOTES = ['“”', '‘’', '《》', '【】', '『』', '「」'];
/** The clauses of a text. What stands in quotation marks is not taken apart. */
function clausesOf(text: string): string[] {
  const found: string[] = [];
  let depth = 0, said = '';
  for (const c of text) {
    if (QUOTES.some(([open]) => open === c)) depth++; else if (QUOTES.some(([, end]) => end === c)) depth = Math.max(0, depth - 1);
    if (depth === 0 && /[，；。：;]/u.test(c)) { found.push(said); said = ''; } else said += c;
  }
  return [...found, said].flatMap((one) => one.split(/——+|--+(?=\s*\p{Script=Han})/u)).map((one) => one.trim()).filter(Boolean);
}
/** Ids and names of fields: snake case, a path of a record, a letter with a number, an id of several parts. */
const NAMES = /[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+|[A-Za-z]+(?:-[A-Za-z]*\d+)+|(?<![A-Za-z0-9./:_-])[a-z]\d{1,2}(?![A-Za-z0-9./:_-])|(?<![A-Za-z0-9/._-])[a-z]+(?:\.[a-z_]+)+(?![A-Za-z0-9/._-])/gu;
/** The verb of a clause: the first one that no quotation has. */
const verbOf = (clause: string): string => ACT.exec(clause.replace(/[“‘《「『][^”’》」』]*[”’》」』]/gu, ''))?.[0] ?? '';
/** Whether a clause has an act. One that begins with 把 or 将 is an act by its form, whatever its verb is. */
const acts = (clause: string): boolean => verbOf(clause) !== '' || /^(?:在[^，把将]{1,24})?(?:把|将(?![要会被来在于]))/u.test(clause);
/** Whether the commands or the scripts of the plan have a name. One that they do not have is an id or a field of the compile. */
type Known = (name: string) => boolean;
/**
 * A clause that says how something is or under what the act is done, by its form: "复用统计是累积值", "服务类型为 Unary RPCs", "客户端与虚拟服务同网段", "不带虚拟服务名", "以本机地址为源", "紧接上一步", "会话跨用例共享"; and one that has no word of the
 * language of the workbook. Where it has no verb of the list above either, it only leads on.
 */
const SAYS_HOW = /^\P{Script=Han}*$|以[^，]{2,60}为[^，]{1,8}$|^(?:紧接|按|依|据)|会话[^，]{0,12}(?:内$|跨用例)|^[^，]{2,40}的[^，]{1,16}为[^，]+$|^(?:不|未|没|无)|^(?!在|从|为|给|由|以|用|对|向|把|将|让)[^，]{1,16}?(?:是|为)|^[^，]{1,8}不|^[^，]{1,16}与[^，]{1,16}(?:同|相同|一致)[^，]{0,4}$/u;
/** Whether a text may stand: in length, with no word of the workings, no name that nothing of the plan has, and nothing that begins or ends in the middle of something. */
const stands = (text: string, known: Known): boolean => text.length >= LEAST && text.length <= MOST && !WORKINGS.test(text) && (text.match(NAMES) ?? []).every(known)
  && [...QUOTES, '()'].every(([open, end]) => text.split(open!).length === text.split(end!).length) && !/^[的与和及或次、]|[的与和及或、,]$/u.test(text);

/** The clause without the word that joins it to the one before and without a ground at its beginning, where the act follows at once, and in the words of its readers. "按记录名回显" says how, and stays. */
function bare(clause: string): string {
  const said = clause.replace(LED, ''), ground = GROUND.exec(said)?.[0].length ?? 0, ends = ground ? [...said.matchAll(GROUND_ENDS)].map((end) => end.index + end[0].length) : [];
  const from = ends.find((at) => at > ground && ACT_FROM.test(said.slice(at))) ?? 0;
  return PLAIN.reduce((text, [is, to]) => text.replace(is, to), said.slice(from)).replace(/\s+/g, ' ').trim();
}
/** An act as it may stand. null: it may not. `plain`: its verb is none of those above, so behind 把 it cannot be told whether what is left has it. */
function actOf(clause: string, known: Known, plain = false): string | null {
  const ended = (text: string, end: RegExp): string => { const kept = text.replace(end, '').trim(); return kept.length >= LEAST && (plain ? !/把|将/u.test(kept) : verbOf(kept) !== '') ? kept : text; };
  const said = ended(ended(clause, FILED), PURPOSE);
  return stands(said, known) && (plain || acts(said)) && !REASON.test(said) ? said : null;
}
/**
 * The act of a description: its first clause that does not only lead on to another one. null: that clause has no act, or one that may not stand. No clause behind it stands in then, for it says why, or what comes of it: of 139
 * texts from such clauses a good many told a purpose or a result. The clause that a description begins with needs no verb of the list above, as long as it does not say how something is: "客户端在两条链路各发一次请求" and "在后台主机起两个端口的应答端"
 * were said by their calls, 44 steps of one real compile and 111 descriptions of the ones before.
 */
function actIn(body: string, known: Known): string | null {
  const clauses = clausesOf(body).map(bare).filter((clause) => clause.length >= LEAST), at = clauses.findIndex((clause) => !LEADS_ON.test(clause) && !WHEN.test(clause) && (acts(clause) || !SAYS_HOW.test(clause))), clause = clauses[at] ?? '';
  const plain = at === 0 && !acts(clause);
  return !plain && !acts(clause) || STATE.test(clause) || at > 0 && !ACT_FROM.test(clause) ? null : actOf(clause, known, plain);
}
/** What a part of a file is said by: the clause that puts the file somewhere. */
function putIn(body: string, known: Known): string | null {
  const clause = clausesOf(body).map(bare).find((one) => /放置|放到|投放|下发|写入|暂存|部署|上传|拷贝|复制|保存|存入|存到|传到|传入|补齐|生成|安装/u.test(one) && !REASON.test(one));
  return clause === undefined ? null : actOf(clause, known);
}
/** What a step that takes a value out of an output is said by: the clause that takes it. */
function takeIn(body: string, known: Known): string | null {
  const taking = clausesOf(body).map(bare).findLast((one) => /(?:取出|取得|取回|取到|读出|提取|摘出|选出|选中)/u.test(one) && !REASON.test(one));
  return taking === undefined ? null : actOf(taking.replace(/(?<!合)(?:并且?|，)?(?:存入|转存|写入|保存到)[^，]{0,16}寄存器.*$/u, ''), known);
}
/** What a wait is said by: what it waits for, in the first clause. null: that clause says only when the wait is, or how long. */
function waitIn(body: string, known: Known): string | null {
  const first = clausesOf(body)[0] ?? '', rest = bare(first.replace(new RegExp(`^(?:短暂|再|继续|加长)?等待\\s*(?:约?\\s*${NUMBER}\\s*(?:秒|分钟|毫秒))?|^留出[^，让]{0,8}(?=让)`, 'u'), '').replace(new RegExp(`(?:${LATER}(?:(?:再|才)[^，]*)?|(?<!不)(?:再(?!次)|才)[^，]*)$`, 'u'), ''));
  return stands(rest, known) && !REASON.test(first.replace(/生效$/u, '')) && ![first, rest].some((text) => /(?:等待|等候|停留|间隔|暂停)(?:约?\s*\d+\s*\S{1,2})?$/u.test(text)) ? rest : null;
}
/** Whether a text states a length that the command contradicts: a word of it comes near that length, and none has it. All 11 such lengths in 11,944 steps were wrong. */
function misstates(text: string, line: string): boolean {
  const lengths = line.split(/[\s"']+/).map((word) => word.length);
  return [...text.matchAll(/(\d{2,4})\s*个?(?:字符|字节)/gu)].some(([, said]) => !lengths.includes(Number(said)) && lengths.some((length) => length > Number(said) * 0.8 && length < Number(said) * 1.25));
}
const FAMILIES: ReadonlyArray<[string, RegExp]> = [
  ['前置', /前置|前提|准备|预检|环境|补齐|登记|构造|场景|补充/u], ['清理', /清理|收尾|恢复|还原|撤销/u], ['等待', /等待|等候|延时|间隔/u],
  ['步骤', /动作|被测|作者|原句|触发|步骤|客户端|请求|配置|添加|定义/u], ['查看', /查|看|观察|观测|核|判|诊断|验证|读|对照|基线|确认/u],
];
/** The labels that a plan can give a step itself. */
const GIVEN = /^(?:前置|步骤|查看|清理)$/u;
/**
 * One of the six labels: by the call where it says it, then the one that the plan gives itself, then by the act, then by what else the plan has in the place of a label. own: the act stands in the words of the plan. A host that queries sends a
 * request, and only what the plan calls it says that this is a look.
 */
function labelOf(step: StepSeen, label: string, act: string, own: boolean): string {
  if (step.does === 'undo') return '清理';
  if (step.does === 'wait') return '等待';
  if (step.does === 'pick') return '取值';
  const family = FAMILIES.find(([, words]) => words.test(label))?.[0], verb = own ? verbOf(act) : '', reads = LOOK.test(verb) && !/^[把将]/u.test(act);
  // A policy counts a command that clears counters among those that only read. Where the plan has a label of its own and says an act that is no look, that stands.
  if (step.looks && !(GIVEN.test(label) && own && !LOOK.test(verb))) return '查看';
  // Another command of a device is no look, whatever the plan calls it. Until 3.54.0 the act came first here: "清理：停掉本用例启动的进程" had no verb known but 启动 and became 前置.
  if (GIVEN.test(label) && !(label === '查看' && step.does === 'device')) return label;
  if (/^(?:再|短暂|继续)?等待/u.test(act) || family === '等待' && /停留|休眠|暂停/u.test(act)) return '等待';
  if (/^(?:清理|撤销)|^(?:删除|移除|清除|停止|结束|终止)[^，]*(?:残留|遗留|暂存|临时|进程|日志)/u.test(act) && family !== '前置' && family !== '步骤') return '清理';
  if (/^(?:暂存|放置|部署)$/u.test(verb)) return '前置';
  if (step.does !== 'device' && family === '查看' && (reads || step.checked)) return '查看';
  if (step.setsUp && family !== '步骤' && family !== '清理') return '前置';
  // A clean-up brings nothing into being.
  if (family === '清理') return /^(?:启用|开启|打开|创建|新建|添加|定义|配置|启动|绑定)$/u.test(verb) ? '前置' : '清理';
  return family === '前置' || family === '步骤' ? family : reads && step.does !== 'device' && verb !== '查询' ? '查看' : '步骤';
}
/** What the program says of a step by its call alone. */
function byCall(step: StepSeen): string {
  if (step.does === 'undo') return '撤销前面的配置';
  if (step.does === 'wait') return /^\d+$/.test(step.line?.trim() ?? '') ? `${step.line!.trim()} 秒` : '一段时间';
  if (step.does === 'pick') return '从前面的输出里取一个值';
  if (step.does === undefined) return `调用 ${step.where.slice(step.where.indexOf('.') + 1)}`;
  const line = step.line?.trim() ?? '';
  return `在${step.does === 'host' ? '测试主机' : '设备'}上执行${line !== '' && line.length <= MOST && !/[\r\n]/.test(line) ? ` ${line}` : '这条命令'}`;
}
/** A text that the program itself wrote into a plan. It stays as it is. */
const UNDONE = /^清理 cleanup_\S+$/u, PART_OF = /（第 (\d+) 段）$/u, AGAIN = /（要找的文字还没有出现就隔 \d+ 秒再读，最多读 \d+ 次）$/u;
/** What stands before the first colon is a label, unless it is an act with its object: "把密钥发布到根区：标识段取…". */
function headOf(written: string): RegExpExecArray | null {
  const found = LABEL.exec(written);
  return found && /^(?:把|将|为|对(?!端|照|比)|向|从|在)|^(?:添加|创建|新建|定义|配置|设置|启用|关闭|删除|执行|生成)[^A-Za-z0-9]{0,8}[A-Za-z0-9]/u.test(bare(found[1]!)) ? null : found;
}

function stepText(step: StepSeen, known: Known): string {
  const given = (step.description ?? '').trim().replace(AGAIN, ''), part = PART_OF.test(given), written = given.replace(PART_OF, '').trim();
  // Writers copy this line of the program into their plans and word it anew. It does the same there.
  if (written === HOST_WIDTH_TEXT || step.line?.trim() === HOST_WIDTH_LINE) return HOST_WIDTH_TEXT;
  const label = headOf(written), body = unbracketed(label ? written.slice(label[0].length) : UNDONE.test(written) ? '' : written);
  const said = step.does === 'wait' ? waitIn(body, known) : step.does === 'pick' ? takeIn(body, known) : part ? putIn(body, known) : actIn(body, known), own = said !== null && !misstates(said, step.line ?? '') ? said : null;
  const act = own ?? byCall(step), named = labelOf(step, label?.[1] ?? '', act, own !== null);
  // A host that waits by a command of its own says what it waits for, too.
  return `${named}：${named === '等待' ? act.replace(/^(?:短暂|再|继续)?等待(?!\s*\d)/u, '').trim() || byCall(step) : act}`;
}

/** The descriptions of all steps of a plan as the workbook has them. A file that is sent in parts says in each how many there are; steps whose output is checked have no text twice, for the log names a step by it. */
export function workbookTexts(steps: readonly StepSeen[]): string[] {
  const lines = steps.map((step) => `${step.line ?? ''}\n${step.where}`).join('\n'), programs = [...new Set(steps.flatMap(({ program }) => program ?? []))];
  const known: Known = (name) => lines.includes(name) || programs.some((program) => new RegExp(`(?<![A-Za-z0-9_])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_])`).test(program));
  const shown = steps.map((step) => stepText(step, known)), given = steps.map((step) => step.description ?? '');
  for (let at = 0; at < steps.length; at++) {
    if (PART_OF.exec(given[at]!)?.[1] !== '1') continue;
    const base = given[at]!.replace(PART_OF, ''), first = shown[at]!;
    let end = at;
    while (given[end + 1] === `${base}（第 ${end + 2 - at} 段）`) end++;
    const last = given[end + 1]?.replace(AGAIN, '') === base ? end + 1 : end, count = last - at + 1;
    for (let i = at; i <= last; i++) shown[i] = `${first}（文件第 ${i - at + 1} 段，共 ${count} 段）`;
    at = last;
  }
  const times = new Map<string, number>();
  steps.forEach((step, i) => {
    if (!step.checked) return;
    const n = (times.get(shown[i]!) ?? 0) + 1;
    times.set(shown[i]!, n);
    // One command is not named, so the number counts commands and not the runs of one.
    if (n > 1) shown[i] = `${shown[i]}（第 ${n} ${shown[i]!.endsWith('这条命令') ? '条' : '次'}）`;
  });
  return shown.map((text, i) => text + (AGAIN.exec(given[i]!)?.[0] ?? ''));
}

/** What a plan does not say of its calls: the roles that the profile gives to their arguments, and which device commands only read by the policy of the product. */
export interface CallFacts { roles(object: string, method: string): readonly string[]; reads(line: string): boolean }
export function callFacts(allowed: ReadonlyArray<{ object: string; method: string; parameters: Record<string, unknown> }>, policy: unknown): CallFacts {
  const words = (isRecord(policy) && Array.isArray(policy.read_only) ? policy.read_only : []).map((prefix) => String(prefix).split('/').slice(2).map(decodeURIComponent).join(' ').toLowerCase()).filter(Boolean);
  return {
    roles: (object, method) => Object.values(allowed.find((one) => one.object === object && one.method === method)?.parameters ?? {}).map(String),
    reads: (line) => words.some((prefix) => `${line.trim().replace(/\s+/g, ' ').toLowerCase()} `.startsWith(`${prefix} `)),
  };
}
/** Any other call sends no command, such as one that brings a certificate. */
function doesOf(roles: readonly string[]): StepSeen['does'] {
  if (roles.length && roles.every((role) => role === 'wait')) return 'wait';
  return roles.some((role) => role.startsWith('cell_')) ? 'pick' : roles.includes('host_shell') ? 'host' : roles.includes('device_cli') || roles.includes('device_readonly_shell') ? 'device' : undefined;
}
/** The steps of a plan by what it says itself. A block that a precondition names as what brings it about sets up, and so does a step that names the ground of one. */
export function stepsSeen(slots: PlanSlots): StepSeen[] {
  const plan = sourcePlan(slots), context = isRecord(plan) && isRecord(plan.block_context) ? plan.block_context : {}, setUp = new Set((Array.isArray(context.preconditions) ? context.preconditions.filter(isRecord) : []).flatMap((one) => (Array.isArray(one.established_by) ? one.established_by.map(String) : [])));
  return slots.steps.map((step, i) => ({
    description: step.description, where: `${step.object}.${step.method}`, line: typeof step.args[0] === 'string' ? step.args[0] : '', ...(step.cleanup === true ? { does: 'undo' as const } : {}),
    program: slots.scripts?.find((script) => step.args.includes(script.name))?.program, setsUp: step.precondition_source !== undefined || step.id !== undefined && setUp.has(step.id.replace(/_(?:part\d+|width)$/, '')), checked: slots.expects.some((expect) => expect.after === i + 1),
  }));
}
/** Their texts in the workbook. Whoever reads the log of a run finds a step by the same text, so it needs the same profile and policy. */
export const textsUnder = (steps: readonly StepSeen[], facts: CallFacts): string[] => workbookTexts(steps.map((step) => {
  const at = step.where.indexOf('.'), roles = facts.roles(step.where.slice(0, at), step.where.slice(at + 1)), does = step.does ?? doesOf(roles), line = step.line?.trim() ?? '';
  return { ...step, does, looks: does === 'device' ? facts.reads(line) || roles.includes('device_readonly_shell') : does === 'host' && line !== '' && readonlyLinuxProblem(line) === null };
}));
/** The texts of the rows of a plan, for the maker of a workbook and for whoever reads it back. again: the steps that the executor reads again (repeat-read.ts); their row says so behind its text. */
export function rowTexts(slots: PlanSlots, again: ReadonlyMap<number, PlanStep>, facts: CallFacts): string[] {
  return textsUnder(stepsSeen(slots), facts).map((text, i) => text + (again.get(i)?.description ?? '').slice(again.has(i) ? (slots.steps[i]!.description ?? '').length : 0));
}
/** The steps of the data of a plan. undefined: the data is no plan. */
export function stepsOfData(data: unknown): StepSeen[] | undefined {
  const read = readSlots(data);
  return read.ok ? stepsSeen(read.slots) : undefined;
}

/** What a script is for, in the sheet of the scripts: the first clause under the same conditions. It names a program as often as it says what that does. */
export function purposeText(purpose: string, name: string): string {
  const first = bare(clausesOf(unbracketed(purpose))[0] ?? '');
  return stands(first, (one) => name.includes(one)) && !REASON.test(first) ? first : `测试主机上执行的程序 ${name}`;
}
/**
 * The program of a script as the workbook has it: a comment, or the text that a file begins with, loses the clauses on the workings of a compile. Every other character stays, and so does the number of lines. A text that the
 * program reads itself (__doc__) stays as it is. Strings are passed over, so a # inside one is no comment.
 */
export function programText(program: string): string {
  const own = ROUNDS_AND_RECORD;
  if (!own.test(program)) return program;
  const clean = (text: string): string => text.split('\n').map((line) => (own.test(line) ? line.replace(/（[^（）]*）/gu, (inner) => (own.test(inner) ? '' : inner)).replace(/[^，；。：]*[，；。：]?/gu, (clause) => (own.test(clause) ? /^\s*(?:#+\s*)?/u.exec(clause)![0] : clause)) : line)).join('\n');
  let out = '', at = 0, first = true;
  const token = /(#[^\n]*)|((?:[rRbBuUfF]{0,2})("""|'''|"|')(?:\\[\s\S]|(?!\3)[\s\S])*\3)|([^\s#"'])/gu;
  for (let found = token.exec(program); found; found = token.exec(program)) {
    if (found[1] !== undefined || found[2] !== undefined && first && found[3]!.length === 3 && !program.includes('__doc__')) { out += program.slice(at, found.index) + clean(found[0]); at = found.index + found[0].length; }
    if (found[1] === undefined) first = false;
  }
  return out + program.slice(at);
}
