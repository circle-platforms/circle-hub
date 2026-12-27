// The inputs of a batch as text. The inputs of one evaluation hold the same large members (the frozen groups of the run, a parsed
// workbook, the text of a source), once for every case: such a member is handed to the child once. The child puts the text of each
// input together again and parses it for that one call, so a function is given exactly the value it is given without this, and
// nothing that another call was given or has changed.

/** A member whose text is at least this long stands apart from the text of its input. */
const APART_CHARS = 4096;

/** The JSON text of one input, cut where a large member of it, or of one of its members, stands: own[0] + apart[0] + own[1] + … */
export interface InputText {
  own: string[];
  apart: string[];
}

const isPlain = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return (prototype === Object.prototype || prototype === null) && typeof (value as { toJSON?: unknown }).toJSON !== 'function';
};

/**
 * The text JSON.stringify gives an input, in pieces; undefined where it gives none. `known` keeps the text of an object by its
 * identity: inputs that hold the same object are written out once.
 */
export function inputText(input: unknown, known = new WeakMap<object, string>()): InputText | undefined {
  const own: string[] = [], apart: string[] = [];
  let open = '';
  const textOf = (value: unknown): string | undefined => {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    const before = known.get(value);
    if (before !== undefined) return before;
    const text = JSON.stringify(value) as string | undefined;
    if (text !== undefined) known.set(value, text);
    return text;
  };
  /** False when JSON leaves the member out (undefined, a function). */
  const write = (value: unknown, depth: number): boolean => {
    if (depth < 2 && isPlain(value)) {
      let between = '{';
      for (const key of Object.keys(value)) {
        const at = open;
        open += `${between}${JSON.stringify(key)}:`;
        if (write(value[key], depth + 1)) between = ',';
        else open = at;
      }
      open += between === '{' ? '{}' : '}';
      return true;
    }
    const text = textOf(value);
    if (text === undefined) return false;
    if (text.length < APART_CHARS) open += text;
    else { own.push(open); apart.push(text); open = ''; }
    return true;
  };
  if (!write(input, 0)) return undefined;
  own.push(open);
  return { own, apart };
}

/** What a child's request holds of its input, as JSON text. */
export interface BatchInput {
  /** The inputs; with `parts` each of them is the row of its pieces, where a number stands for the part at that position. */
  input: string;
  /** The texts of the large members the inputs hold, each once. Absent when no two inputs hold one alike. */
  parts?: string;
}

export function batchInput(inputs: readonly unknown[]): BatchInput {
  const known = new WeakMap<object, string>(), parts = new Map<string, number>();
  let alike = false;
  const rows = inputs.map((input) => {
    // As an element of an array, what JSON has no text for is null.
    const { own, apart } = inputText(input, known) ?? { own: ['null'], apart: [] };
    const row: Array<string | number> = [own[0]];
    for (const [n, text] of apart.entries()) {
      const before = parts.get(text), at = before ?? parts.size;
      if (before === undefined) parts.set(text, at); else alike = true;
      row.push(at, own[n + 1]);
    }
    return row;
  });
  const texts = [...parts.keys()];
  if (alike) return { input: JSON.stringify(rows), parts: JSON.stringify(texts) };
  return { input: `[${rows.map((row) => row.map((piece) => (typeof piece === 'number' ? texts[piece] : piece)).join('')).join(',')}]` };
}
