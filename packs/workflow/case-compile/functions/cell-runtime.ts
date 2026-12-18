// A runner calls the returned function with a physical workbook row only. The output reader belongs to the runner,
// and returns the unmodified text of a successfully completed row of this execution, or null before it completes.
import { bindArguments, hasBalancedCommandText, hasShellDynamicSyntax, hasSingleLineValue } from './binding.ts';
import { blockMeta, sourcePlan } from './blocks.ts';
import { canonicalJson } from './canonical-json.ts';
import { commandTemplate } from './cell-commands.ts';
import { cellSelectionPolicy } from './cell-method.ts';
import { cellInput, cellTemplate, type CellSelection } from './cell-selection.ts';
import { volumeOrder } from './channels.ts';
import { commandDefinitions, definitionKey } from './command-obligations.ts';
import { generateWorkbookSet, type GenerationInput } from './generate.ts';
import { credentialIn, readCommandPolicy } from './generated/skills/command-tools/command-check/command-policy.ts';
import { commandIdentity, compileGrammar } from './generated/skills/command-tools/command-check/grammar.ts';
import { readValueDomainClaims } from './generated/skills/command-tools/command-check/value-domain.ts';
import { pythonTrim } from './generated/skills/runner-workbook/workbook-writer/g-syntax.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { accessRefusal, valueDomainMessages, type CommandCatalog } from './plan-commands.ts';
import { allowedCall } from './profile.ts';
import { runtimeMethod, scopeAllows } from './runtime-contract.ts';
import { addressValue } from './manifest.ts';
import { readSlots, type PlanSlots } from './slots.ts';
import { identityKey, identityOf, valueProblem } from './typed-contract.ts';
import { readWorkbook, type ReadExecution } from './workbook.ts';

export interface BoundCommand {
  template: string;
  rendered: string;
  input?: { register: string; source_row: number; source_sha256: string; selected_sha256: string; consumed_sha256: string };
}
export type CellRuntime = (row: number) => BoundCommand | null;
export interface CellRuntimeOptions {
  recipes: GenerationInput[];
  workbook: { model: unknown; sha256: string };
  autoid: string;
  readOutput: (row: number) => string | null;
}

// Cross-check the selector's return against the captured bytes. Never substitute a locally computed result for a missing return.
function selectedCell(source: string, selection: CellSelection): string | null {
  const unescape = (text: string) => text.replaceAll('{{', '{').replaceAll('}}', '}');
  const { table, select, column } = selection, separator = unescape(table.separator);
  let header = table.header, index = 0, result: string | null = null;
  for (const line of source.split(/\r\n|[\r\n\v\f\u001c-\u001e\u0085\u2028\u2029]/u)) {
    if (!pythonTrim(line)) continue;
    const split = line.indexOf(separator);
    const cells = table.format === 'key_value'
      ? split < 0 ? [] : [line.slice(0, split), line.slice(split + separator.length)]
      : separator ? line.split(separator) : [line];
    if (cells.length !== table.columns) continue;
    if (header) { header = false; continue; }
    index++;
    if (select.where ? !select.where.every(c => cells[c.column - 1] === unescape(c.value)) : index !== select.row) continue;
    if (result !== null) return null;
    result = cells[column - 1];
  }
  return result;
}

const fill = (template: string, value: string) => template.split('{}').join(value).split('{0}').join(value);

// The concrete line must parse to the same locked signature, argument positions and types as the authorized template.
function commandGuard(recipe: GenerationInput, row: ReadExecution, template: string, register: string) {
  const { contract, profile } = recipe, catalog = recipe.fields.command_catalog as CommandCatalog;
  const policy = readCommandPolicy(catalog?.policy);
  const lexer = policy?.lexer, grammarOptions = lexer ? { lexer } : undefined;
  const definitions = commandDefinitions(catalog);
  const expected = commandTemplate(definitions, template, register, contract.cellOutputType, grammarOptions);
  if (!policy || !expected || credentialIn(policy, expected)) return null;
  const grammar = compileGrammar(definitions), claims = readValueDomainClaims(catalog.value_domains);
  const authority = runtimeMethod(contract, row.object, row.method)?.authority;
  if (!authority) return null;
  return (value: string, rendered: string) => {
    const actual = identityOf(commandIdentity(grammar, rendered, grammarOptions), lexer);
    if (!actual || credentialIn(policy, actual) || definitionKey(actual) !== definitionKey(expected) ||
        actual.parameters.length !== expected.parameters.length || accessRefusal(contract, profile, catalog, actual, row.object, row.method) ||
        valueDomainMessages(actual, claims).length) return false;
    if (!authority.effects.some(effect => effect.roles.includes('device_cli') && scopeAllows(contract, effect, actual.path) &&
        (!effect.commands || effect.commands.some(c => identityKey(c) === identityKey(actual))))) return false;
    return actual.parameters.every((p, i) => {
      const original = expected.parameters[i];
      if (p.position !== original.position || p.name !== original.name || canonicalJson(p.type) !== canonicalJson(original.type)) return false;
      if (original.parsed.kind !== 'runtime_cell') return p.raw === original.raw;
      if (p.parsed.kind === 'address') {
        const roles = authority.effects.flatMap(e => e.command_roles.filter(r => r.signature === actual.signature && r.position === p.position));
        if (!roles.length || !roles.every(r => authority.roles[r.role]?.bed_member === false)) return false;
      }
      return original.parsed.register === register && p.raw === fill(original.raw, value);
    });
  };
}

function prepare(options: CellRuntimeOptions): CellRuntime | null {
  const { autoid, workbook, readOutput } = options;
  const recipes = options.recipes.map(r => ({ ...r, slots: structuredClone(sourcePlan(r.slots)) as PlanSlots }));
  const read = readWorkbook(workbook.model, recipes);
  if (!read.ok || sha256(generateWorkbookSet(recipes)) !== workbook.sha256) return null;
  const ordered = volumeOrder(recipes).ordered, index = read.autoids.indexOf(autoid);
  if (index < 0 || ordered[index]?.fields.autoid !== autoid) return null;
  const original = ordered[index];
  const { contract, profile, fields } = structuredClone(original);
  const recipe = { ...original, contract, profile, fields };
  let offset = profile.certification?.initialization_sha256 ? 0 : profile.preparation?.length ?? 0;
  for (const earlier of ordered.slice(0, index)) {
    const parsed = readSlots(earlier.slots);
    if (!parsed.ok) return null;
    offset += parsed.slots.steps.length + parsed.slots.expects.length;
  }
  const parsed = readSlots(recipe.slots);
  if (!parsed.ok) return null;
  const { slots } = parsed;
  const rows = read.executions.slice(offset, offset + slots.steps.length + slots.expects.length).filter(r => !r.assertion);
  const bindings = new Map<number, () => BoundCommand | null>();
  const captured = new Map<number, string>();
  for (const [i, row] of rows.entries()) {
    const step = slots.steps[i], entry = runtimeMethod(contract, row.object, row.method);
    const allowed = allowedCall(profile, row.object, row.method);
    if (!entry?.authority || !allowed) continue;
    const bound = bindArguments(entry, step, '');
    const commands = bound.values.filter(v => allowed.parameters[v.name] === 'device_cli');
    if (bound.problems.length || commands.length !== 1) continue;
    const { name, value: template, pointer } = commands[0];
    const target = entry.authority.parameters[name];
    if (target?.role !== 'device_cli' || typeof template !== 'string') continue;
    if (!row.i) {
      bindings.set(row.row, () => ({ template, rendered: template }));
      continue;
    }
    if (!cellInput(step) || !cellTemplate(template) || pointer !== '/args/0') continue;
    const register = row.i, registers = blockMeta(slots)?.registers;
    const cell = registers?.get(register);
    if (!cell?.cell) return null;
    const selector = rows[cell.step - 1], capture = selector.i && registers?.get(selector.i);
    if (!capture || capture.cell) return null;
    const source = rows[capture.step - 1];
    if (source.row >= selector.row || selector.row >= row.row || source.h !== selector.i || selector.h !== register) return null;
    const block = slots.blocks.find(b => b.id === cell.block);
    const policy = cellSelectionPolicy(original.contract, selector.object, selector.method);
    const permits = commandGuard(recipe, row, template, register);
    if (!policy || !permits || block?.kind !== 'SELECT_CELL') return null;
    bindings.set(row.row, () => {
      const raw = readOutput(source.row), selected = readOutput(selector.row);
      if (typeof raw !== 'string' || !raw.isWellFormed() || typeof selected !== 'string' || selected.length < policy.minimum ||
          selected.length > policy.maximum || ![...selected].every(char => policy.characters.includes(char)) ||
          !hasBalancedCommandText(selected) || hasShellDynamicSyntax(selected) || /["'\\]/u.test(selected)) return null;
      const sourceValue = selectedCell(raw, block as CellSelection);
      if (sourceValue === null) return null;
      const consumed = contract.cellOutputType ? sourceValue.replace(/^[ \t]+|[ \t]+$/g, '') : sourceValue;
      if (contract.cellOutputType && addressValue(contract.cellOutputType, consumed) === null) return null;
      if (consumed !== selected) return null;
      const rendered = fill(template, consumed);
      if (!hasSingleLineValue(rendered) || valueProblem(target.type, rendered) || !permits(consumed, rendered)) return null;
      const source_sha256 = sha256(raw), selected_sha256 = sha256(selected);
      if ((captured.has(source.row) && captured.get(source.row) !== source_sha256) ||
          (captured.has(selector.row) && captured.get(selector.row) !== selected_sha256)) return null;
      captured.set(source.row, source_sha256);
      captured.set(selector.row, selected_sha256);
      return { template, rendered, input: { register, source_row: source.row, source_sha256, selected_sha256, consumed_sha256: sha256(consumed) } };
    });
  }
  return row => { try { return bindings.get(row)?.() ?? null; } catch { return null; } };
}

// Neither malformed inputs nor runner errors may copy actual parameter values into a refusal.
export function createCellRuntime(options: CellRuntimeOptions): CellRuntime | null {
  try { return prepare(options); } catch { return null; }
}
