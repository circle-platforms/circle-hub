// Bind explicit text values to the original Python signature without expanding defaults or evaluating expressions.
import type { RuntimeEntry } from './runtime-contract.ts';
import type { PlanStep, KeywordValue } from './slots.ts';
import {cellInput,cellTemplate,cellSyntax,cellSafeText,cellSelectionPosition,cellSelectionValueProblem} from './cell-selection.ts';
import { addressKey } from './manifest.ts';
export interface BoundValue { name: string; value: KeywordValue; pointer: string }
/** message is for the people who read the check on the Hub, english for the model that writes the plan. */
export interface BindProblem { code: string; pointer: string; message: string; english: string }
export function bindArguments(method: RuntimeEntry, step: PlanStep, at: string, executorProvided: ReadonlySet<string> = new Set()): { values: BoundValue[]; problems: BindProblem[] } {
  const values: BoundValue[] = []; const problems: BindProblem[] = [];
  const issue = (code: string, pointer: string, message: string, english: string) => problems.push({ code, pointer, message, english });
  const supplied = step.args.length + Object.keys(step.keywords).length;
  if (supplied === 0) issue('param_arity', at, '执行器把空 G 当作一个位置参数 None，至少写一个显式值；无参数调用在该格式下不能表达', 'the executor takes an empty column G for one positional argument None: give at least one value; this format cannot express a call without arguments');
  const positional = method.parameters.filter((p) => p.kind === 'positional_only' || p.kind === 'positional_or_keyword');
  const variadic = method.parameters.find((p) => p.kind === 'var_positional');
  for (const [i, value] of step.args.entries()) {
    const param = positional[i] ?? variadic;
    if (!param) issue('param_arity', `${at}/args/${i}`, '多余的位置参数', 'the signature takes no further positional argument');
    else values.push({ name: param.name, value, pointer: `${at}/args/${i}` });
  }
  for (const [name, value] of Object.entries(step.keywords)) {
    const pointer = `${at}/keywords/${name.replaceAll('~', '~0').replaceAll('/', '~1')}`;
    const param = method.parameters.find((p) => p.name === name);
    if (!param || param.kind === 'var_positional' || param.kind === 'var_keyword') issue('param_arity', pointer, '关键字不是签名里可直接传入的参数', 'the signature has no parameter of this name that a keyword can pass');
    else if (param.kind === 'positional_only') issue('param_keyword', pointer, '仅位置参数不能用关键字传入', 'this parameter is positional-only and is not passed by keyword');
    else if (values.some((v) => v.name === name)) issue('param_arity', pointer, '同一参数重复传入', 'this parameter is passed twice');
    else values.push({ name, value, pointer });
  }
  for (const param of method.parameters) {
    // A required parameter the executor supplies (the previous step's return) is not the plan's to provide.
    if (supplied > 0 && param.required && !executorProvided.has(param.name) && !values.some((v) => v.name === param.name) && !Object.hasOwn(step.keywords, param.name)) issue('param_arity', at, `缺必填参数 ${param.name}`, `the required parameter ${param.name} is missing`);
    if (param.redacted) for (const value of values.filter((v) => v.name === param.name)) issue('param_sensitive', value.pointer, '脱敏凭据参数不许出现在自动化用例里', 'this parameter is a masked credential and must not stand in a plan');
  }
  for (const v of values) {
    const selection = cellSelectionPosition(step, v.pointer, at);
    if (selection !== null) { const problem = cellSelectionValueProblem(selection, v.value, method.cellFormats); if (problem !== null) issue('param_value', v.pointer, problem.message, problem.english); continue; }
    if (typeof v.value === 'number') { if (!Number.isSafeInteger(v.value) || v.value < 0) issue('param_value', v.pointer, '整数关键字必须是安全非负整数', 'an integer keyword has to be a safe integer, 0 or more'); }
    else if (!(step.restore_for!==undefined&&step.input_register!==undefined&&v.pointer===at+'/args/0'&&v.value==='{}')&&!(cellInput(step)&&v.pointer===at+'/args/0'&&cellTemplate(v.value)&&hasSingleLineValue(cellSyntax(v.value)))&&!hasSingleLineValue(v.value)) issue('param_value', v.pointer, '参数值必须是有效单行原文，首尾无空白、不以 = 开头、没有 {} 或 {0}', 'a value is one valid line without blanks at its ends; it does not begin with = and holds no {} or {0}');
  }
  return { values, problems };
}

/** POSIX-subset command syntax only, or product lexical rules when `lexer` is provided; the caller must establish a command role before using this lexer. */
export function hasBalancedCommandText(text: string, lexer?: { quote_chars?: readonly ('"' | "'")[]; backslash_escape?: boolean }): boolean {
  const quotes = lexer?.quote_chars ?? ['"', "'"];
  const backslashEscape = lexer?.backslash_escape ?? true;
  if (backslashEscape && text.endsWith('\\')) return false;
  let quote: string | null = null; let escaped = false;
  for (const char of text) {
    if (escaped) { escaped = false; continue; }
    if (backslashEscape && char === '\\' && quote !== "'") { escaped = true; continue; }
    if (quote !== null) { if (char === quote) quote = null; }
    else if (quotes.includes(char as '"' | "'")) quote = char;
  }
  return quote === null;
}

/** Shared cell-format policy; literal assertions do not use the ordinary command quote lexer. */
export function hasSingleLineValue(value: unknown): value is string {
  return cellSafeText(value) && value.trim() === value && !/\{(?:0)?\}/.test(value) && !value.startsWith('=');
}

/** POSIX expansions are active outside single quotes; glob and control syntax only outside quotes. */
export function hostProgramLine(programs:readonly {program:string;addressPrefix?:string}[]|undefined,line:string,input=false):{addresses:string[];unknown_addresses?:string[]}|null{
  if(!programs?.length||hasShellDynamicSyntax(input?cellSyntax(line):line))return null;
  const words=line.trim().split(/\s+/),declared=programs.find(row=>row.program===words[0]);
  if(!declared)return null;
  const prefix=declared.addressPrefix;
  const declaredAddresses=prefix===undefined?[]:words.slice(1).filter(word=>word.startsWith(prefix)).map(word=>word.slice(prefix.length));
  const deferred=(address:string)=>input&&(address.includes('{}')||address.includes('{0}'));
  const unknown_addresses=declaredAddresses.filter(deferred),addresses=declaredAddresses.filter(address=>!deferred(address));
  return addresses.every(address=>addressKey(address)!==null)?{addresses,...(unknown_addresses.length?{unknown_addresses}:{})}:null;
}
export function hasShellDynamicSyntax(text:string):boolean {
  let quote:string|null=null;
  for(let i=0;i<text.length;i++){
    const char=text[i];
    if(quote==="'"){if(char==="'")quote=null;continue;}
    if(char==='\\'){
      const next=text[i+1];if(next===undefined)return true;
      if(quote==='"'&&!['$','`','"','\\','\n'].includes(next))continue;
      i++;continue;
    }
    if(char==='"'){quote=quote==='"'?null:'"';continue;}
    if(char==="'"&&quote===null){quote="'";continue;}
    if(char==='$'||char==='`')return true;
    if(quote===null&&'*?[]{}~;|&<>'.includes(char))return true;
  }
  return false;
}
