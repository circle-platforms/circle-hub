// What the workbook says of a step, in column D, for the people who read it. They have the workbook alone: neither the recomposition record, nor an earlier plan of the case, nor what an analysis said of it.
// Of the 3,973 descriptions of one delivered workbook 2,330, in 68 of its 72 cases, spoke of those: "替代上一轮手写帧脚本（重组前置pre-a1-1，未解决问题1：两端抓帧观测）". They bore 131 different labels, and named reasons, grounds
// and what is not checked. The user asked what they mean, and wants every case, also of a mind map that nobody has looked at, to read alike (2026-12-25).
//
// So the column does not copy what a plan says of a step. It is put together the same way for every step of every plan, and what it takes from the plan has to pass:
//   1. The label is one of six.
//   2. Behind it stands the one clause that says what the step does. Reasons, grounds, brackets and the clauses behind it are left out.
//   3. An id or the name of a field stands there only if the commands of the plan or the author have it.
//   4. The clause has no word of the workings of a compile.
//   5. Where no clause passes, the program says what the step does by its call.
// The plan keeps its words, nothing goes back to a writer, and a plan of an earlier release gets the same text as a new one.
import { sourcePlan } from './blocks.ts';
import { HOST_WIDTH_TEXT } from './generated/skills/command-tools/plan-lowering/host-file.ts';
import { readonlyLinuxProblem } from './readonly-linux.ts';
import { readSlots, type PlanSlots, type PlanStep } from './slots.ts';
import { isRecord } from './text.ts';

/** One step as the workbook has it. where: the object and the method that it calls. line: the command or the text that it sends. does: what its call says of it. observes: the plan keeps its output. setsUp: the plan names it as what a precondition needs. checked: a check reads its output. */
export interface StepSeen { description?: string; where: string; line?: string; does?: 'wait' | 'undo' | 'pick' | 'device' | 'host'; observes?: boolean; setsUp?: boolean; checked?: boolean }

const NUMBER = '[0-9０-９一二三四五六七八九十两几]+';
/** Words of the workings of a compile: its rounds, its record, its stages and roles, its statements to an auditor. 轮询 is a method, and 三轮 is no round of a compile: only one that is counted or pointed at is meant. */
const WORKINGS = new RegExp([
  `第\\s*${NUMBER}(?:\\s*[、，,/和与至到~-]\\s*${NUMBER})*\\s*轮(?!询)`, `[上前此]\\s*(?:面|述)?\\s*(?:${NUMBER})?\\s*轮(?!询)`, '本\\s*轮(?!询)', '历轮', '轮内', '轮次', '返工', '修订', '整改',
  '重组(?!包|报文|成)', '未解决(?:的)?问题', '未决(?:问题|项)?', '待定问题', '缺口', '归因', '失败分析', '(?:审核|审计|复核|保真|盲审)', '裁定', '真机', '上机',
  '契约', '编译(?:包|流水线|工作流|流程|规则|任务)', '(?:编写|写手|模型|子代理|运行器)', '(?:本|该|此)?\\s*计划(?!任务|备份|重启|维护|停机)', '断言', '判定(?:点|行|取数|步)', '判据', '检查点', '锚点', '留证', '留档', '留底', '旁证', '佐证', '辅证', '取证', '门控', '孪生', '落盘', '在册',
  '不改写', '原句', '(?:用例|作者)[^，]{0,6}原文', '用例的?(?:句子|语句)', '作者', '结构补全', '适配', '座位', '席位', '下沉', '树签名', '命令树', '同树', '互逆', '逆(?:操作|命令|取值)', '占位', '脚本机制', '规范(?:要求|来源)',
].join('|'), 'u');
/** Those of them that no comment of a program needs: a program may well say 计划 or 断言 of its own work. */
const ROUNDS_AND_RECORD = new RegExp(`第\\s*${NUMBER}(?:\\s*[、，,/和与至到~-]\\s*${NUMBER})*\\s*轮(?!询)(?=[^次]{0,12}(?:修|改|按|拆|重写|编写|失败|实测|教训|新增|返工))|[上前]\\s*(?:${NUMBER})?\\s*轮(?!询)|返工|重组(?:前置|适配|记录)|未解决问题|归因(?:建议|意见)|(?:审核|审计|检查器?)(?:意见|要求)|pre-[a-z]\\d`, 'u');
/** What the workings of a compile are called by the people who read a workbook, and what they are not told: where a thing came from, who named it, in which list it was looked up. */
const PLAIN: ReadonlyArray<[RegExp, string]> = [
  [new RegExp(`(?:第\\s*${NUMBER}|[上前此]\\s*(?:面|述)?\\s*(?:${NUMBER})?)\\s*轮(?=(?:测试执行)?(?:可能)?(?:残留|遗留|留下|存留))|历轮(?=残留|遗留)`, 'gu'), '以前'], [/本\s*轮的?(?=\p{Script=Han})/gu, ''],
  [/座位|席位/gu, '主机'], [/主机主机/gu, '主机'], [/语法门控/gu, '语法检查'], [/(?:的)?(?:判定|标记|就绪标记)行/gu, '结果'], [/真机/gu, '设备'], [/落盘/gu, '写入文件'], [/的?(?:在册|存续)(?:与健康|与启用)?(?:状态|情况)/gu, '的状态'],
  [/(?:按照|按|依照|依据|照)\s*(?:用例|作者)的?(?:原句|原文|声明值|声明的?)(?!的)/gu, ''], [/(?:用例|作者)的?(?:原句|原文|声明值|声明的?)/gu, ''], [/(?:用例|作者|手册)(?:路径节点)?(?:指名|指明|指定|要求|规定|给出)的/gu, ''],
  [/(?:本|该|此|由)?(?:测试|工具|执行|编译)*(?:包)?(?:自带|附带)的?/gu, ''], [/(?:测试)?(?:环境)?\s*\d*\s*清单(?:内|中|里|上)?(?:登记)?的?\s*(?=[A-Za-z])/gu, ''], [/以?整文件(?:方式|形式)?(?=\S)/gu, ''], [/(?:用|以|由)\s*[^，]{0,4}占位(?:符|值|串)?\s*/gu, ''],
  [/逐字|原样/gu, ''], [/只读(?=查看|读取|回读|显示|列出|记录|查询|统计)/gu, ''], [/(?:并|且)?(?:以|作|只读|整段|注册|登记)*(?:留证|留档|留底|备查|取证)$/gu, ''],
];
const LEADS = '在|把|将|对|为|向|从|(?<!路)由|用(?!例)|以(?!太)|给|于|让|使用|通过|经|到';
const ACTS = '部署|补|编译|接收|收到|创建|新建|建立|建成|建(?=[^议])|移出|移到|移入|选中|选出|挑出|产生|定义|(?<!产品)声明|添加|加入|加回|新增|增加|绑定|关联|挂接|挂入|挂到|指定|设置|设为|设成|配置|调整|修改|改为|改用|改回|改|切换|切|启用|开启|打开|使能|禁用|关闭|停用|停止|终止|结束|杀|删除|移除|清除|清空|清理|撤销|恢复|还原|执行|运行|启动|重启|拉起|监听(?!地址|端口|脚本)|放置|放到|投放|下发|暂存|写入|写出|(?<!缩)写|保存|存入|存到|转存|复制|拷贝|上传|下载|导入|导出|传(?!输)|激活|安装|注册|登记|登录|登出|进入|退出|连接(?!表|数|行)|断开|建链|读取|读回|读出|读|查看|查询|回读|回查|再查|查|列出|显示|打印|输出(?!的|里|中|按|行)|展示|回显|采集|收集|抓取|抓包|抓|记录(?!名|地址|值)|统计(?!值|项|表)|计数|取出|取回|取得|提取|摘出|计算|(?<!预|推)算|求(?!和)|对照|对比|比较|比对|核对|检查(?!点)|核验|校验|确认|验证|测量|量(?=出)|观察|观测|监视|检索|过滤|轮询|等待|等到|等(?=候|待|到)|暂停|休眠|停留|发起|发送|发出|发(?=布|往|给)|请求(?!端|体|头|行)|访问|调用|触发|重发|上送|推送|应答(?!端|体|头|监听|行)|回应|回复|响应(?!体|头|端|行)|转发(?!规则|区域)|生成|构造|构建|制造|造|签发|签名(?!密钥|状态|记录)|加密|解密|保持|维持|占用|释放|刷新|同步(?!节点|状态|安全|副本)|探测|测试(?!环境|主机|域名|用)|解析(?!方式|结果)|映射|授权(?!功能|区)|申请|预订|开始';
const ACT = new RegExp(`${ACTS}|(?:^|从|按|由|并)[^，]{0,24}?取(?!决|自|值|样)`, 'u');
/** The word that leads to a ground, with the ground where it ends by itself: "按手册“配置示例”为…绑定", "依据条文启用". */
const GROUND_NOUN = '示例|序列|说明|要求|条文|写法|方式|步骤|顺序|一节|规定|规则|原则|拓扑|口径|格式|取值|声明|逆(?:命令|操作|取值)', GROUND = /^(?:先|再|并|仍|继续|随后|然后|同样|严格|统一)?\s*(?:按照|按|依照|依据|根据|参照|仿照|遵照|比照|沿用|照|据)/u;
const GROUND_ENDS = new RegExp(`^[^“，]{0,40}“[^”]*”(?:[^“”，]{0,12}?(?:${GROUND_NOUN})(?:的|中)?|的|中)?\\s*|^[^“，]{0,40}?(?:${GROUND_NOUN}|机制|提示)(?!的?(?:${GROUND_NOUN}))(?:中|的)?(?:[^“，把将对为向从由用以给在]{0,12}?(?:${GROUND_NOUN}))*(?:的|中)?\\s*|^[^“，]{0,8}(?:重组|轮|归因|审核|失败分析)[^“，]{0,30}?(?=在|把|将|对|为|向|从|由|用|以|给)|^(?:产品|锁定)?(?:手册|规格书?|文档|作者(?:步骤|动作)?|用例(?:步骤)?|命令树|该命令)(?=\\s*(?:${LEADS}|${ACTS}))\\s*`, 'u');
/** Where the act begins behind a ground: at the word that leads to its object, or at the verb. */
const ACT_FROM = new RegExp(`(?:${LEADS})(?=[^，；。]{0,60}?(?:${ACTS}))|(?:${ACTS})`, 'u');
/** A clause that says when, and leaves the act to the next one. */
const WHEN = /(?:以?前|之前|以?后|之后|时|期间|过程中|的?同时|完毕后?|就绪后|窗口内|情况下|条件下)$/u;
/** A clause that gives a reason, a rule, a state, a result or a chosen value, and no act. */
const REASON = new RegExp([
  '^[^，；。]{0,4}(?:手册|规格书?|文档|说明书|条文|标准|协议|命令(?:定义|说明)?|用例|目录页首)[^，；。]{0,14}(?:说明|写明|规定|要求|声明|记载|指出|给出|未|没有|限定|默认)', '默认(?:为|是|情况|不|仅|只|禁用|启用|值|算法|关闭|开启)', '否则|才能|因为|由于|必须|不支持|即证明|即说明|即表明|应(?:列出|出现|为|返回|显示|包含)|(?:才会|才以)',
  '(?:均|都|仍|并)?[未不](?:改动|改变|改写|变|作|做|设|影响|涉及|执行|下发|配置|发送|修改|调整|启用|添加|提供|加载)', `(?:${GROUND_NOUN})$`, '^对应', '生效$',
  // "服务地址取 192.0.2.1": where a value comes from.
  '^(?!从|由|在|按|用|对|以|把|将|向|再|先|并|只|仅)[^，取]{1,14}(?<![读提获抓选截拉调摘采收])取(?!出|回|得|格|证|消|样|自)',
  '^(?:因|故|则|若|如果?|当|即|其中|其|该(?=[^\\p{L}]|值|行|步|处)|此|这|避免|防止|确保|保证|使(?!能|用)|以便|以免|从而|供|便于|用于|用来|作为|不(?!带|加|指定)|未|无需|仅|需|须|应当)',
].join('|'), 'u');
const LOOKS = '查看|查询|回读|回查|再查|查|读取|读回|读出|读|列出|显示|回显|观察|观测|核对|检查|核验|校验|确认|验证|采集|抓取|轮询|统计|对照|对比|比较|比对|测量|检索';
/** A clause that begins with a thing and says how it is: 响应体已收完, 两端不再有数据. */
const STATE = new RegExp(`^(?!(?:${LEADS})|.{0,40}?(?:${LOOKS}|记录|过滤|提取|输出|打印|执行|运行|启动))[^，]{1,24}?(?:已(?:经)?(?![^，、]{0,14}的)|不再|尚未)`, 'u');
/** What follows an act to say what it is for or what becomes of it. */
const PURPOSE = /(?:以便|以免|以防|从而|使得|使(?=[^用能])|(?<!提)供(?=[^应])|用于|用来|便于|确保|保证|避免|防止|作为(?!客户端|服务端)|留作|以(?=确认|核对|观察|观测|证明|验证|区分|排除|避免|便|免|使|供|满足|保证|确保|防)|，?再由|来(?=确认|核对|观察|证明|验证|区分|排除)|(?:并|且)(?=确保|保证|避免|使|不)|(?:并|且)(?:保存|记录|留存)[^，]{0,8}原文$).*$/u;
const LABEL = /^((?:[^，。；：:（(“‘]|“[^”，。；：]{1,20}”){1,24}?)\s*(?:（[^（）]*(?:（[^（）]*）[^（）]*)*）\s*)?(?:：|:(?=\s|\p{Script=Han}))\s*/u;
const MOST = 80, LEAST = 4, SHORT = 45;

/** The text without what stands in round brackets of Chinese; those of a command, such as 80(vs1), stay. */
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
const grounded = (clause: string, known: string): boolean => (clause.match(NAMES) ?? []).every((name) => known.includes(name));
/** Whether a clause has an act: a verb that no quotation has, and that is not part of the name of a thing (…的执行形式, …的测试动作). */
const acts = (clause: string): boolean => { const own = clause.replace(/[“‘《「『][^”’》」』]*[”’》」』]/gu, ''); return ACT.test(own.replace(/的(?:(?!的).){0,14}(?:形式|动作|内容|结果|方式|步骤|写法|操作|作用)$/u, '') || own); };

/** The clause without the words that lead to it, without its ground, and in the words of its readers. */
function bare(clause: string): string {
  const said = clause.replace(/^(?:并且?|且|然后|随后|接着|再(?!次)|先(?!后)|同时|此处|这里|本步|这一步|本条|本用例|同样)\s*/u, '');
  const place = /^在[^，按依据]{0,20}?(?:内|上|中|下|侧|里)(?=按|依|据)/u.exec(said)?.[0] ?? '', own = said.slice(place.length), led = own.replace(GROUND, ''), rest = led === own ? own : led.replace(GROUND_ENDS, '');
  // "按记录名回显" says how, and stays: only what ends as a ground does goes. A ground behind the one who acts goes as well.
  const from = led === own ? -1 : rest === led ? -1 : rest.search(ACT_FROM), kept = led !== own && rest !== led ? (from < 0 ? '' : place + rest.slice(from)) : said.replace(new RegExp(`(?:按照|按|依照|依据|根据|参照|仿照)[^，“把将对为向从由用以给在]{0,12}?(?:逆(?:命令|操作|取值)|示例|写法|条文|要求|规定|口径)(?:中|的)?\\s*`, 'u'), '');
  return PLAIN.reduce((text, [is, to]) => text.replace(is, to), kept).trim();
}
/** An act as it may stand. null: it may not. What is left of a clause is looked at last, whatever was cut from it. */
function actOf(clause: string, known: string): string | null {
  const trim = (text: string): string => text.replace(/\s+/g, ' ').replace(/(?:[、,和与及并且的后]|以?后|之后)$/u, '').trim();
  const whole = trim(clause), short = trim(clause.replace(PURPOSE, '')), first = short.length >= LEAST && acts(short) ? short : whole;
  // What the next step does, or what then holds, is not this one's act: "启用X后客户端才…", "确认端口监听后再下发配置".
  const cut = trim(/^(.{8,}?)(?:以?后|之后)(?:[^，]{0,16}?才|再(?!次))/u.exec(first)?.[1] ?? first), said = cut.length >= LEAST && acts(cut) ? cut : first;
  const closed = ([open, end]: string): boolean => said.split(open!).length === said.split(end!).length;
  return said.length < LEAST || said.length > MOST || WORKINGS.test(said) || REASON.test(said) || !acts(said) || !grounded(said, known) || ![...QUOTES, '()'].every(closed) || /^(?:[的与和及由供次、]|后(?!台|端|续|面)|按(?:在|把|将|对|为|执行|客户端进行)|取值(?:关|启|执))/u.test(said) ? null : said;
}
const nounLess = /^[^，]{0,6}(?:其(?![他它余中实])|它)/u;
/** The act of a description: its first clause that is one. A later clause does not stand in for one that may not stand, for it says why or what comes of it. null: none, or one that may not stand. */
function actIn(body: string, known: string): string | null {
  // A text that is one short clause already is what it should be.
  const plain = body.trim().replace(/。$/u, '');
  if (plain.length <= SHORT && !/[，；。：（]/u.test(plain) && !GROUND.test(plain)) { const own = actOf(PLAIN.reduce((text, [is, to]) => text.replace(is, to), plain), known); if (own) return own; }
  const clauses = clausesOf(body).map(bare).filter((clause) => clause.length >= LEAST), at = clauses.findIndex((clause, i) => acts(clause) && !REASON.test(clause) && !(WHEN.test(clause) && i < clauses.length - 1));
  return at < 0 || at > 2 || at > 0 && nounLess.test(clauses[at]!) || STATE.test(clauses[at]!) ? null : actOf(clauses[at]!, known);
}
/** What a part of a file is said by: the clause that puts the file somewhere. */
function putIn(body: string, known: string): string | null {
  const clause = clausesOf(body).map(bare).find((one) => /放置|放到|投放|下发|写入|暂存|部署|上传|拷贝|复制|保存|存入|存到|传到|传入|补齐|生成|安装/u.test(one) && !REASON.test(one));
  return clause === undefined ? null : actOf(clause, known);
}
/** What a step that takes a value out of an output is said by: the clause that takes it. */
function takeIn(body: string, known: string): string | null {
  const taking = clausesOf(body).map(bare).findLast((one) => /(?:取出|取得|取回|读出|提取|摘出|选出|选中|(?:^|把|将|从|在|按)[^，]{0,60}?取(?!不|决|自|值|样))/u.test(one) && !REASON.test(one) && !/取不到/u.test(one));
  return taking === undefined ? null : actOf(taking.replace(/(?:并|，)?(?:存入|转存|写入|保存到)[^，]{0,16}寄存器.*$/u, ''), known);
}
/** What a wait is said by: what it waits for. */
function waitIn(body: string, known: string): string | null {
  const said = clausesOf(body).map(bare).find((one) => !REASON.test(one) || /^(?:让|使)/u.test(one)), rest = said?.replace(/^(?:短暂|再|继续|加长)?等待(?!\s*\d)/u, '').replace(/(?:(?:以?后|之后)(?:(?:再|才)[^，]*)?|(?:再|才)[^，]*)$/u, '').trim();
  return rest === undefined || rest.length < LEAST || rest.length > MOST || WORKINGS.test(rest) || !grounded(rest, known) || rest.split('“').length !== rest.split('”').length ? null : rest;
}
const NOT_SENDS = '(?:(?!发起|发送|发出|启动|写入|放置)[^，])';
const READS = new RegExp(`^(?:[^，]{0,12}?(?:以?前|以?后)(?!端|台|缀)|(?:在|由|用|从|对)${NOT_SENDS}{0,40}?|[^，]{0,16}?再次?|只读|重新?)*(?:${LOOKS})(?!主机|脚本|工具|进程|程序|端)`, 'u');
const FAMILIES: ReadonlyArray<[string, RegExp]> = [
  ['前置', /前置|前提|准备|预检|环境|补齐|补配|链路|登记|构造|场景|补充|加固/u], ['清理', /清理|收尾(?!转存|判定|捕获)|恢复|还原|撤销/u], ['等待', /等待|等候|延时|间隔|推进|占用窗口/u], ['取值', /取格|取数|取值|留值|转存|留底|判数/u],
  ['步骤', /动作|被测|作者|原句|触发|步骤|客户端|请求|配置|添加|定义/u], ['查看', /查|看|观察|观测|核|判|诊断|证|留|回读|对照|基线|门控|定位|同步|读|检查|确认/u],
];
/** Whether the call of a step only looks: a device command that shows, or a host command that changes nothing on the host. */
const onlyLooks = ({ does, line = '' }: StepSeen): boolean => (does === 'device' ? /^show(?:\s|$)/iu.test(line.trim()) : does === 'host' && line.trim() !== '' && readonlyLinuxProblem(line.trim()) === null);
/** One of the six labels: by the call where it says it, then by the act itself, then by the label of the plan. */
function labelOf(step: StepSeen, label: string, act: string): string {
  if (step.does === 'undo') return '清理';
  if (step.does === 'wait') return '等待';
  if (step.does === 'pick') return '取值';
  const family = FAMILIES.find(([, words]) => words.test(label))?.[0], looks = onlyLooks(step) || step.does === 'device' && step.observes === true && READS.test(act);
  if (/^(?:再|短暂|继续)?等待/u.test(act) || family === '等待' && /停留|休眠|暂停/u.test(act)) return '等待';
  if (looks) return family === '步骤' && !READS.test(act) ? '步骤' : '查看';
  if (step.does === undefined && READS.test(act)) return '查看';
  if (/^(?:清理|撤销)|^(?:删除|移除|清除|停止|结束|终止)[^，]*(?:残留|遗留|暂存|临时|进程|日志)/u.test(act) && family !== '前置' && family !== '步骤') return '清理';
  if (/^(?:在[^，]{0,30}?|向[^，]{0,20}?|把[^，]{0,40}?)?(?:暂存|放置|部署)/u.test(act)) return '前置';
  if (step.setsUp && family !== '步骤' && family !== '清理') return '前置';
  // A clean-up brings nothing into being.
  if (family === '清理') return /^[^，]{0,20}?(?:启用|开启|打开|创建|新建|添加|定义|配置|启动|绑定)/u.test(act) ? '前置' : '清理';
  return family === '前置' || family === '步骤' || family === '取值' ? family : READS.test(act) && step.does !== 'device' ? '查看' : '步骤';
}
/** What the program says of a step by its call alone. */
function byCall(step: StepSeen): string {
  if (step.does === 'undo') return '撤销前面的配置';
  if (step.does === 'wait') return /^\d+$/.test(step.line?.trim() ?? '') ? `${step.line!.trim()} 秒` : '一段时间';
  if (step.does === 'pick') return '从前面的输出里取一个值';
  const line = step.line?.trim() ?? '', short = step.does === 'device' && line !== '' && line.length <= 40 && !/[\r\n]/.test(line) ? ` ${line}` : '这条命令';
  return step.does === undefined ? '执行这一步' : `在${step.does === 'host' ? '测试主机' : '设备'}上执行${short}`;
}
/** A text that the program itself wrote into a plan. It stays as it is. */
const UNDONE = /^清理 cleanup_\S+$/u, PART_OF = /（第 (\d+) 段）$/u, AGAIN = /（要找的文字还没有出现就隔 \d+ 秒再读，最多读 \d+ 次）$/u;
/** What stands before the first colon is a label, unless it is an act with its object: "把密钥发布到根区：标识段取…". */
function headOf(written: string): RegExpExecArray | null {
  const found = LABEL.exec(written);
  return found && /^(?:把|将|为|对(?!端|照|比)|向|从|在)|^(?:添加|创建|新建|定义|配置|设置|启用|关闭|删除|执行|生成)[^A-Za-z0-9]{0,8}[A-Za-z0-9]/u.test(found[1]!) ? null : found;
}

function stepText(step: StepSeen, known: string): string {
  const given = (step.description ?? '').trim().replace(AGAIN, ''), part = PART_OF.test(given), written = given.replace(PART_OF, '').trim();
  if (written === HOST_WIDTH_TEXT) return written;
  const label = headOf(written), body = unbracketed(label ? written.slice(label[0].length) : UNDONE.test(written) ? '' : written);
  const act = (step.does === 'wait' ? waitIn(body, known) : step.does === 'pick' ? takeIn(body, known) : part ? putIn(body, known) : actIn(body, known)) ?? byCall(step), named = labelOf(step, label?.[1] ?? '', act);
  // A host that waits by a command of its own says what it waits for, too.
  return `${named}：${named === '等待' ? act.replace(/^(?:短暂|再|继续)?等待(?!\s*\d)/u, '').trim() || byCall(step) : act}`;
}

/** The descriptions of all steps of a plan as the workbook has them. author: the title of the case and the words of its author, whose names may stand too. A file that is sent in parts says in each how many there are; steps whose output is checked have no text twice, for the log names a step by it. */
export function workbookTexts(steps: readonly StepSeen[], author: readonly string[] = []): string[] {
  const known = [...steps.map((step) => `${step.line ?? ''}\n${step.where}`), ...author].join('\n');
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
    if (n > 1) shown[i] = `${shown[i]}（第 ${n} 次）`;
  });
  return shown.map((text, i) => text + (AGAIN.exec(given[i]!)?.[0] ?? ''));
}

/** The roles that a profile gives to the arguments of a call. */
export type RolesOf = (object: string, method: string) => readonly string[];
export const rolesOf = (allowed: ReadonlyArray<{ object: string; method: string; parameters: Record<string, unknown> }>): RolesOf => (object, method) => Object.values(allowed.find((one) => one.object === object && one.method === method)?.parameters ?? {}).map(String);
function doesOf(roles: readonly string[], undo: boolean): StepSeen['does'] {
  if (undo) return 'undo';
  if (!roles.length) return undefined;
  if (roles.every((role) => role === 'wait')) return 'wait';
  return roles.some((role) => role.startsWith('cell_')) ? 'pick' : roles.some((role) => role === 'host_shell' || role === 'script_host') ? 'host' : 'device';
}
/** The steps of a plan as the workbook sees them. A block that a precondition names as what brings it about sets up, and so does a step that names the ground of one. */
export function stepsSeen(slots: PlanSlots, roles: RolesOf): StepSeen[] {
  const plan = sourcePlan(slots), context = isRecord(plan) && isRecord(plan.block_context) ? plan.block_context : {}, setUp = new Set((Array.isArray(context.preconditions) ? context.preconditions.filter(isRecord) : []).flatMap((one) => (Array.isArray(one.established_by) ? one.established_by.map(String) : [])));
  return slots.steps.map((step, i) => ({
    description: step.description, where: `${step.object}.${step.method}`, line: typeof step.args[0] === 'string' ? step.args[0] : '', does: doesOf(roles(step.object, step.method), step.cleanup === true), observes: step.output === true,
    setsUp: step.precondition_source !== undefined || step.id !== undefined && setUp.has(step.id.replace(/_(?:part\d+|width)$/, '')), checked: slots.expects.some((expect) => expect.after === i + 1),
  }));
}
/** The texts of the rows of a plan, for the maker of a workbook and for whoever reads it back. again: the steps that the executor reads again (repeat-read.ts); their row says so behind its text. */
export function rowTexts(slots: PlanSlots, again: ReadonlyMap<number, PlanStep>, allowed: Parameters<typeof rolesOf>[0], fields: { path?: readonly string[]; steps?: ReadonlyArray<{ text: string }> }): string[] {
  const texts = workbookTexts(stepsSeen(slots, rolesOf(allowed)), [...(fields.path ?? []), ...(fields.steps ?? []).map((one) => one.text)]);
  return texts.map((text, i) => text + (again.get(i)?.description ?? '').slice(again.has(i) ? (slots.steps[i]!.description ?? '').length : 0));
}
/** The steps of the data of a plan, for whoever reads the log of its run: the log names a step by its text in the workbook. undefined: the data is no plan. */
export function stepsOfData(data: unknown): StepSeen[] | undefined {
  const read = readSlots(data);
  return read.ok ? stepsSeen(read.slots, () => []) : undefined;
}
/** Those texts, with the roles of the profile that the plan ran under. */
export const textsUnder = (steps: readonly StepSeen[], roles: RolesOf): string[] => workbookTexts(steps.map((step) => ({ ...step, does: step.does ?? doesOf(roles(step.where.slice(0, step.where.indexOf('.')), step.where.slice(step.where.indexOf('.') + 1)), false) })));

/** What a script is for, in the sheet of the scripts: one clause under the same conditions. */
export function purposeText(purpose: string, name: string): string {
  return actIn(unbracketed(purpose), name) ?? `测试主机上执行的程序 ${name}`;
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
