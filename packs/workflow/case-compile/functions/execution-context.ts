import { isRecord } from './text.ts';

export interface ExecutionContext { segment: string | null; identity: string }
export interface PathClaim {
  segment: string | null | { named: false };
  identity?: string | { from_plan: true };
  depth: number;
  quote: string;
  identity_depth?: number;
  identity_quote?: string;
}

export function unnamedSegment(value: unknown): value is { named: false } {
  return isRecord(value) && Object.keys(value).length === 1 && value.named === false;
}

export function actorFromPlan(value: unknown): value is { from_plan: true } {
  return isRecord(value) && Object.keys(value).length === 1 && value.from_plan === true;
}

export function citesContext(path: unknown, claim: PathClaim): boolean {
  const { segment, identity, depth, quote, identity_depth, identity_quote } = claim;
  if (!Array.isArray(path) || (segment !== null && !unnamedSegment(segment) && !contextName(segment)) ||
      !Number.isSafeInteger(depth) || depth < 0 || typeof quote !== 'string' || path[depth] !== quote ||
      !quote || (typeof segment === 'string' && !quote.includes(segment))) return false;
  if (identity === undefined || actorFromPlan(identity)) return identity_depth === undefined && identity_quote === undefined;
  if (!contextName(identity)) return false;
  if (identity_depth === undefined && identity_quote === undefined) return quote.includes(identity);
  return typeof identity_depth === 'number' && Number.isSafeInteger(identity_depth) && identity_depth >= 0 &&
    typeof identity_quote === 'string' && path[identity_depth] === identity_quote && identity_quote.includes(identity);
}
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
  return isRecord(value) && Object.keys(value).length === 2 && (value.segment === null || contextName(value.segment)) && contextName(value.identity);
}

export function sameContext(a: ExecutionContext, b: ExecutionContext): boolean {
  return a.segment === b.segment && a.identity === b.identity;
}

export function sameScope(a: ExecutionScope, b: ExecutionScope): boolean {
  if (!Array.isArray(a)) return !Array.isArray(b) && sameContext(a, b);
  return Array.isArray(b) && a.length === b.length && a.every((part, index) =>
    part.atom_id === b[index].atom_id && sameContext(part, b[index]));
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
    let selected: ExecutionScope | undefined;
    const visited = new Set<number>();
    for (let at: number | undefined = node; at !== undefined; at = parents.get(at)) {
      const current = nodes[at];
      if (!isRecord(current) || visited.has(at)) return { execution_context: null };
      visited.add(at);
      const data = current.data;
      if (!isRecord(data) || !Object.hasOwn(data, 'execution_context')) continue;
      const declaration = data.execution_context;
      if (!(validContext(declaration) || validParts(declaration)) || (selected && !sameScope(selected, declaration))) return { execution_context: null };
      selected = declaration;
    }
    return selected ? { execution_context: selected } : {};
  };
}
