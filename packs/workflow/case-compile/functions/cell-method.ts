import TABLE from '../tables/blocks-format.json' with { type: 'json' };
import { CELL_SELECTION_KEYWORDS } from './cell-selection.ts';
import { runtimeMethod, sourceDocument, type RuntimeContract } from './runtime-contract.ts';
import { isRecord } from './text.ts';
import type { AllowedCall } from './profile.ts';

export function cellMethod(contract: RuntimeContract, object: string, method: string): AllowedCall | null {
  const runtime = sourceDocument(contract)?.runtime;
  const cap = isRecord(runtime) && isRecord(runtime.block_model) ? runtime.block_model : null;
  const matches = (v: unknown) => isRecord(v) && v.object === object && v.method === method;
  if (cap?.schema !== TABLE.runtime_schema || cap.capture_registers !== true || cap.cell_inputs !== true ||
      !Array.isArray(cap.cell_methods) || cap.cell_methods.filter(matches).length !== 1 || !Array.isArray(cap.output_methods)) return null;
  const outputs = cap.output_methods.filter(matches);
  if (outputs.length !== 1 || outputs[0].output !== 'cell_text') return null;
  const entry = runtimeMethod(contract, object, method);
  if (!entry?.authority || entry.dispatch !== 'direct_method_call' || entry.parameters.some(p => p.redacted)) return null;
  if (entry.authority.effects.some(effect => effect.id !== 'cell_selection' || effect.budget < 1 || effect.commands?.length ||
      effect.command_scope?.length || effect.allowed_literals.length || effect.allowed_programs?.length || effect.command_roles.length)) return null;
  const [source, conditions, ...selectors] = entry.parameters;
  if (!source?.required || !['positional_only', 'positional_or_keyword'].includes(source.kind) ||
      conditions?.kind !== 'var_positional' || conditions.required ||
      selectors.length !== CELL_SELECTION_KEYWORDS.length || !CELL_SELECTION_KEYWORDS.every(name => selectors.some(p => p.name === name && p.kind === 'keyword_only'))) return null;
  const parameters: Record<string, string> = {};
  for (const parameter of entry.parameters) {
    if (parameter.kind === 'keyword_only' && parameter.required !== (parameter.name === 'separator' || parameter.name === 'columns' || parameter.name === 'column')) return null;
    const declared = entry.authority.parameters[parameter.name];
    const role = parameter === source ? 'cell_source' : 'cell_selection';
    const type = parameter === source || parameter === conditions || parameter.name === 'separator' || parameter.name === 'format' ? 'string' : 'int';
    if (declared?.role !== role || declared.type.declaration.catalog_type !== type) return null;
    parameters[parameter.name] = role;
  }
  return { object, method, parameters };
}

// Only explicit operator approval may turn a closed entry into an opening. Reading the declaration never adds it to a profile.
export function cellSelectionPolicy(contract: RuntimeContract, object: string, method: string) {
  const document = sourceDocument(contract);
  const entry = Array.isArray(document?.entries) ? document.entries.find(e => isRecord(e) && e.e === object && e.f === method) : null;
  const effect = isRecord(entry) && isRecord(entry.cell_effect) ? entry.cell_effect : null;
  const policy = effect?.value_policy;
  if (effect?.device_calls !== false || !isRecord(policy) || policy.schema !== 'ascii-cell-value@1' ||
      typeof policy.characters !== 'string' || !/^[!-~]+$/u.test(policy.characters) ||
      typeof policy.min_length !== 'number' || typeof policy.max_length !== 'number' ||
      !Number.isSafeInteger(policy.min_length) || !Number.isSafeInteger(policy.max_length) ||
      policy.min_length < 1 || policy.max_length < policy.min_length) return null;
  return { characters: policy.characters, minimum: policy.min_length, maximum: policy.max_length };
}
