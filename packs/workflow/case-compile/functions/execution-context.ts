import { isRecord } from './text.ts';

export interface ExecutionContext { segment: string; identity: string }
export interface ExecutionPart extends ExecutionContext { atom_id: string }
export type ExecutionScope = ExecutionContext | ExecutionPart[];
export interface AuthoredContext { execution_context?: ExecutionScope | null }

export function validParts(value: unknown): value is ExecutionPart[] {
  if (!Array.isArray(value) || value.length < 2) return false;
  const seen = new Set<string>();
  for (const part of value) {
    if (!isRecord(part) || Object.keys(part).length !== 3 || !contextName(part.atom_id) ||
      !validContext({ segment: part.segment, identity: part.identity })) return false;
    const key = JSON.stringify([part.atom_id, part.segment, part.identity]);
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

export function contextName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value === value.trim() && !/[\x00-\x1f\x7f-\x9f\u2028\u2029]/u.test(value);
}

export function validContext(value: unknown): value is ExecutionContext {
  return isRecord(value) && Object.keys(value).length === 2 && contextName(value.segment) && contextName(value.identity);
}

export function sameContext(a: ExecutionContext, b: ExecutionContext): boolean {
  return a.segment === b.segment && a.identity === b.identity;
}

// An absent declaration is distinct from an unreadable or conflicting one. Only the former permits an independent claim.
export function executionContextsOf(model: unknown): (node: number) => AuthoredContext {
  const nodes: unknown[] = isRecord(model) && Array.isArray(model.nodes) ? model.nodes : [];
  const parents = new Map<number, number>();
  for (const [index, node] of nodes.entries()) {
    if (!isRecord(node) || !Array.isArray(node.children)) continue;
    for (const child of node.children) if (Number.isInteger(child)) parents.set(child, parents.has(child) ? -1 : index);
  }
  return (node) => {
    let selected: ExecutionContext | undefined;
    const visited = new Set<number>();
    for (let at: number | undefined = node; at !== undefined; at = parents.get(at)) {
      const current = nodes[at];
      if (!isRecord(current) || visited.has(at)) return { execution_context: null };
      visited.add(at);
      const data = current.data;
      if (!isRecord(data) || !Object.hasOwn(data, 'execution_context')) continue;
      const declaration = data.execution_context;
      if (!validContext(declaration) || (selected && !sameContext(selected, declaration))) return { execution_context: null };
      selected = declaration;
    }
    return selected ? { execution_context: selected } : {};
  };
}
