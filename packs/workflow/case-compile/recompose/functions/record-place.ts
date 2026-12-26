import { isRecord } from './text.ts';

type Row = { [key: string]: any };
const list = (value: unknown): Row[] => (Array.isArray(value) ? value as Row[] : []);
const rowsOf = (rows: unknown, atom: unknown): number[] => list(rows).flatMap((row, index) => (isRecord(row) && (row.atom_id ?? row.atom) === atom ? [index] : []));
const rest = (keys: readonly string[]): string => keys.map((key) => (/^\d+$/.test(key) ? `[${key}]` : `.${key}`)).join('');

/**
 * Where a pointer of a check lies in the file that the recomposer wrote, as `adapted[0].commands[1]`. The checks read the full record that is built from the file,
 * and its rows stand elsewhere: one for each atom, with the rows of one atom as parts. Null for a place that the file has not, such as a row the tool filled in.
 */
export function placeInFile(pointer: string | undefined, file: Row, record: Row): string | null {
  const inside = /^(?:\/slots\/record\/0\/data|\/record\/0\/data|\/record)(\/.*)$/.exec(pointer ?? '')?.[1];
  if (inside === undefined) return null;
  const keys = inside.slice(1).split('/').map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~')), [first, second, third, ...more] = keys;
  if (first === 'open_issues' || first === 'branch_conditions' || first === 'execution_context' || first === 'execution_parts') return file[first] === undefined ? null : first + rest(keys.slice(1));
  if (first === 'expected_results' && second === 'method') return 'method' + rest(keys.slice(2));
  if (first === 'expected_results' && second === 'slots') {
    const at = rowsOf(file.slots, list(record.expected_results?.slots)[Number(third)]?.atom_id)[0];
    return at === undefined ? null : `slots[${at}]${rest(more)}`;
  }
  if (first === 'preconditions') {
    const row = list(record.preconditions)[Number(second)], own = rowsOf(file.preconditions, row?.atom_id), part = third === 'parts' ? Number(more[0]) : 0, at = own[part];
    return at === undefined ? null : `preconditions[${at}]${rest(third === 'parts' ? more.slice(1) : keys.slice(2))}`;
  }
  if (first !== 'test_inputs' || second !== 'actions') return null;
  const action = list(record.test_inputs?.actions)[Number(third)], [group, ...inner] = more;
  if (group === 'parameter_bindings') {
    const at = rowsOf(file.parameter_bindings, action?.atom_id)[Number(inner[0])];
    return at === undefined ? null : `parameter_bindings[${at}]${rest(inner.slice(1))}`;
  }
  if (group !== 'adaptation') return null;
  const own = rowsOf(file.adapted, action?.atom_id);
  if (inner[0] === 'parts') { const at = own[Number(inner[1])]; return at === undefined ? null : `adapted[${at}]${rest(inner.slice(2))}`; }
  if (inner[0] === 'commands' && inner[1] !== undefined) {
    // The commands of the rows of one atom stand one behind the other.
    let index = Number(inner[1]);
    for (const at of own) { const count = list(list(file.adapted)[at]!.commands).length; if (index < count) return `adapted[${at}].commands[${index}]`; index -= count; }
    return null;
  }
  return own.length === 1 ? `adapted[${own[0]}]${rest(inner)}` : own.length ? `adapted (atom ${action?.atom_id})${rest(inner)}` : null;
}
