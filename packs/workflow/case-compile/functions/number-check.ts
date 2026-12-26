// The check of a number that differs from run to run, such as an age in seconds: the one directly before or after a text of the output lies from min to max. No fixed text can ask that. Of two
// cases of one compile whose expected result was such an age, one looked for its unit, which every row has, and one judged it by a filter of the device that let every age through.
// The executor searches with a pattern where its contract says so (block-runtime.ts), and the program writes one that fits these numbers and no others. Python's re reads it on the executor and
// JavaScript where a plan is tried on earlier outputs, so it names ASCII characters alone: \d and \w stand for more in Python.
import { shownEnglish } from './refusal-form.ts';

export type NumberOp = 'number_before' | 'number_after';
export const isNumberOp = (op: unknown): op is NumberOp => op === 'number_before' || op === 'number_after';
export interface NumberCheck { op: NumberOp; min: number; max: number }
type RangeField = Exclude<keyof NumberCheck, 'op'>;
/** The number that a check of a plan asks for beside its text, or null where it asks for something else. The reader of a plan has refused a number op without its range. */
export function numberCheck(expect: { op?: string; operator?: string; min?: number; max?: number }): NumberCheck | null {
  const op = expect.operator ?? expect.op;
  return isNumberOp(op) ? { op, min: expect.min!, max: expect.max! } : null;
}

/** What is wrong with min and max of a check, each at its field: message for the people who read the check on the Hub, english for the model that writes the plan. */
export function rangeProblems(raw: Record<string, unknown>): Array<{ field: RangeField; message: string; english: string }> {
  const { op, min, max } = raw, fields = Object.keys({ min, max }) as RangeField[], given = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
  if (!isNumberOp(op)) return fields.filter((field) => raw[field] !== undefined).map((field) => ({ field, message: `只有 number_before 和 number_after 可以写 ${field}`, english: `${field} received ${shownEnglish(raw[field])}; it goes with op number_before and number_after only, and op received ${shownEnglish(op)}` }));
  if (given(min) && given(max)) return min <= max ? [] : [{ field: 'max', message: `max 是 ${max}，小于 min 的 ${min}`, english: `max received ${max}, which is less than min, ${min}` }];
  return fields.filter((field) => !given(raw[field])).map((field) => ({ field, message: `${op} 要写 min 和 max，都是从 0 起的整数`, english: `${field} received ${shownEnglish(raw[field])}; op ${op} takes min and max, whole numbers from 0` }));
}

/** Whether the two ends of a range stand in a sentence as numbers. True for a check without a range. */
export const rangeStandsIn = (sentence: string, { min, max }: { min?: unknown; max?: unknown }): boolean => [min, max].every((end) => typeof end !== 'number' || new RegExp(`(?<![0-9]|[0-9]\\.)${end}(?!\\.?[0-9])`).test(sentence));

const either = (parts: readonly string[]): string => (parts.length === 1 ? parts[0]! : `(?:${parts.join('|')})`), digits = (n: number): string => (n === 1 ? '[0-9]' : `[0-9]{${n}}`);
const zeros = (text: string): boolean => /^0+$/.test(text), nines = (text: string): boolean => /^9+$/.test(text);
/** The whole numbers from one to another that is written with as many digits. */
function alike(from: string, to: string): string[] {
  if (zeros(from) && nines(to)) return [digits(from.length)];
  const low = Number(from[0]), high = Number(to[0]), more = from.length - 1, [lows, highs] = [from.slice(1), to.slice(1)];
  if (!more) return [low === high ? `${low}` : `[${low}-${high}]`];
  if (low === high) return [`${low}${either(alike(lows, highs))}`];
  const first = zeros(lows) ? low : low + 1, last = nines(highs) ? high : high - 1;
  return [...(zeros(lows) ? [] : [`${low}${either(alike(lows, '9'.repeat(more)))}`]), ...(first > last ? [] : [`${first === last ? first : `[${first}-${last}]`}${digits(more)}`]),
    ...(nines(highs) ? [] : [`${high}${either(alike('0'.repeat(more), highs))}`])];
}
function wholeNumbers(min: number, max: number): string[] {
  const from = `${min}`, to = `${max}`, least = from.length, most = to.length - 2;
  if (from.length === to.length) return alike(from, to);
  return [...alike(from, '9'.repeat(from.length)), ...(least > most ? [] : [`[1-9]${least === most ? digits(least) : `[0-9]{${least},${most}}`}`]), ...alike(`1${'0'.repeat(to.length - 1)}`, to)];
}
/** A number from min to max as it is printed, zeros in front and decimals included: 45.5 lies from 45 to 60, and 60.5 does not. */
const inRange = ({ min, max }: Pick<NumberCheck, 'min' | 'max'>): string => `0*${either([...(min < max ? [`${either(wholeNumbers(min, max - 1))}(?:\\.[0-9]+)?`] : []), `${max}(?:\\.0+)?`])}`;
/** Any number, taken out of the line by the pattern. */
const ANY_NUMBER = '([0-9]+(?:\\.[0-9]+)?)';
/**
 * A number directly before or after a text, both given as patterns, with blanks between them or none. It is one that stands alone: 158, x58, -58, 5.58 and 12:58 do not end in the number 58, and
 * 58:30, 58-60, 58ab1 and 0x58 do not begin with one. A unit may follow it at once.
 */
const beside = (op: NumberOp, text: string, number: string): string => (op === 'number_before'
  ? `(?<![0-9A-Za-z_.+-])(?<![0-9]:)${number}(?![0-9])[ \\t]*${text}`
  : `${text}[ \\t]*(?<![0-9A-Za-z_])${number}(?![0-9A-Za-z_.:+-]*[0-9]|[xX][A-Fa-f])`);
/** The numbers that stand so beside a text in an output, as they are printed: those that a check compares with its range. */
export const numbersBeside = (op: NumberOp, text: string, output: string): string[] => [...output.matchAll(new RegExp(beside(op, text, ANY_NUMBER), 'g'))].map((hit) => hit[1]!);
/** The pattern of a check, made from the one of its text. */
export const numberPattern = (check: NumberCheck, text: string): string => beside(check.op, text, inRange(check));

/** What the check asks for, for the people who read the report. The text comes with its quotation marks. */
export const numberSaid = ({ op, min, max }: NumberCheck, text: string): string => `${text}${op === 'number_before' ? '前面' : '后面'}的数${min === max ? `是 ${min}` : `在 ${min} 到 ${max} 之间（含 ${min} 和 ${max}）`}`;
/** The same for a model. */
export const numberSaidEnglish = ({ op, min, max }: NumberCheck, text: string): string => `${min === max ? `the number ${min}` : `a number from ${min} to ${max}`} directly ${op === 'number_before' ? 'before' : 'after'} ${text}`;
