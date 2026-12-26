// Names that a Python script of a plan takes from a package of its test host and that the package does not have. Of 37 first plans that failed in one trial, 25 failed by their own scripts
// and 10 of these by such a name: h2.events.RemoteSettingsChangedEvent, H2Connection.data_received(), grpc.unary_stream_rpc_method_handler(servicer=...). In a compile each costs a device
// round. The script is read as the tree that Python makes of it and never run. What is not certain is not said: a name is missing only where the script settles what it is taken from.
import { parentOf, Packages, type ClassNames, type Named, type PythonClasses, type PythonHost } from './package-names.ts';

/**
 * What check-plan.ts has Python do with a script that uses a package: print its tree as JSON, and the public names of the classes of Python that a class of a package may be made from. dir() of an
 * enumeration lists its members alone before Python 3.11, and the names that a method uses are those it may set on its object: UserDict.data.
 */
export const PYTHON_TREE = `import abc, ast, builtins, collections, collections.abc, enum, json, sys, threading, typing
def tree(node):
    if isinstance(node, ast.AST): return {'_': type(node).__name__, 'line': getattr(node, 'lineno', 0), **{field: tree(getattr(node, field, None)) for field in node._fields}}
    return [tree(one) for one in node] if isinstance(node, list) else node if node is None or isinstance(node, (str, int)) else True
def names(kind): return sorted({name for one in kind.__mro__ for key, value in vars(one).items() for name in (key, *getattr(getattr(value, '__code__', None), 'co_names', ())) if name[0] != '_'})
own = {f'{module.__name__}.{name}': names(kind) for module in (abc, builtins, collections, collections.abc, enum, threading, typing) for name, kind in vars(module).items() if isinstance(kind, type) and name not in ('NamedTuple', 'TypedDict')}
print(json.dumps({'version': sys.version_info[:2], 'own': own, 'tree': tree(ast.parse(sys.stdin.read()))}))`;
export interface Tree { _: string; line: number; [field: string]: unknown }
export type ReadScript = PythonClasses & { tree: Tree };

/** A name that is not there: the lines of the script that take it, what they take it from, the package, and up to three names that are there, or all the arguments of a call. */
export interface MissingName { lines: number[]; says: string; package: string; near: string[]; takes: boolean }
/** The same for the model that wrote the script. */
export const missingText = ({ lines, says, package: from, near, takes }: MissingName, script: string, hosts: readonly string[]): string =>
  `${script}, line${lines.length > 1 ? 's' : ''} ${listed(lines.map(String), 'and')}: ${says} in ${from || 'its package'} on ${listed(hosts, 'and')}${near.length ? `; it ${takes ? 'takes' : 'has'} ${near.join(', ')}` : ''}`;

type Value = Exclude<Named, { kind: 'class' }> | { kind: 'class'; made: ClassNames } | { kind: 'object'; made: ClassNames[]; /** isinstance found it, so it may be of a class made from this one. */ tested: boolean } | { kind: 'none' };
/** What a name is bound to: a value, an import, or something that is not looked at. */
interface Binding { value?: Tree; from?: { module: string; name?: string } }
interface Scope { kind: 'script' | 'class' | 'function' | 'comprehension'; above: Scope | null; names: Map<string, Binding[]>; elsewhere: Map<string, 'Global' | 'Nonlocal'> }
/** Where a part of the script stands: the errors it handles there, and what isinstance has found out about a name. */
interface Place { scope: Scope; handled: ReadonlySet<string>; tested: ReadonlyMap<string, Tree[]> }

const listed = (names: readonly string[], last: string): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${last} ${names.at(-1)}`);
const isTree = (value: unknown): value is Tree => typeof value === 'object' && value !== null && '_' in value;
const trees = (...values: unknown[]): Tree[] => values.flatMap((value) => (Array.isArray(value) ? trees(...value) : isTree(value) ? [value] : []));
const within = (node: Tree): Tree[] => trees(...Object.values(node));
const nameOf = (value: unknown): string | null => (isTree(value) && value._ === 'Name' ? String(value.id) : null);
const DEFINES = new Set(['FunctionDef', 'AsyncFunctionDef', 'Lambda']), COMPREHENDS = new Set(['ListComp', 'SetComp', 'DictComp', 'GeneratorExp']);
interface Alias { name: string; asname: string | null }
const aliases = (node: Tree): Alias[] => trees(node.names) as unknown as Alias[];

/** What the script binds, sets and spells, wherever it stands. */
interface Script {
  top: Scope; scopes: Map<Tree, Scope>;
  /** The values given to attributes of each name, where, and the class whose method gives it to its own object: self.connection = H2Connection(). Null for one that is not looked at. */
  attributes: Map<string, Array<{ value: Tree; scope: Scope; of: Scope | null } | null>>;
  /** The names of the attributes it sets on other objects than those of its own classes. */
  sets: Set<string>;
  texts: Set<string>; bases: Tree[];
  /** It asks for attributes by strings, or which there are. */
  byText: boolean;
  /** It runs code that it makes, sets attributes it does not spell, or says where modules come from. */
  dynamic: boolean;
}
function scriptOf(root: Tree): Script {
  const top: Scope = { kind: 'script', above: null, names: new Map(), elsewhere: new Map() };
  const script: Script = { top, scopes: new Map(), attributes: new Map(), sets: new Set(), texts: new Set(), bases: [], byText: false, dynamic: false };
  const bind = (scope: Scope, name: string, binding: Binding): void => {
    const said = scope.elsewhere.get(name);
    let home = said === 'Global' ? top : scope;
    if (said === 'Nonlocal') for (home = scope.above ?? top; home.above && !home.names.has(name);) home = home.above;
    home.names.set(name, [...home.names.get(name) ?? [], binding]);
  };
  const assign = (scope: Scope, target: Tree, value: Tree | null): void => {
    const name = nameOf(target);
    if (name !== null) bind(scope, name, value ? { value } : {});
    else if (target._ === 'Attribute') {
      const key = String(target.attr), of = nameOf(target.value) === 'self' && scope.above?.kind === 'class' ? scope.above : null;
      script.attributes.set(key, [...script.attributes.get(key) ?? [], value && { value, scope, of }]);
      if (!of) script.sets.add(key);
    }
    else if (['Tuple', 'List', 'Starred'].includes(target._)) for (const part of within(target)) assign(scope, part, null);
  };
  const elsewhereIn = (nodes: readonly Tree[], into: Scope['elsewhere']): void => {
    for (const node of nodes) if (node._ === 'Global' || node._ === 'Nonlocal') for (const name of node.names as string[]) into.set(name, node._); else if (!DEFINES.has(node._) && node._ !== 'ClassDef') elsewhereIn(within(node), into);
  };
  const enter = (node: Tree, kind: Scope['kind'], above: Scope): Scope => { const scope: Scope = { kind, above, names: new Map(), elsewhere: new Map() }; script.scopes.set(node, scope); return scope; };
  const read = (node: Tree, scope: Scope): void => {
    const all = (at: Scope, ...values: unknown[]): void => { for (const one of trees(...values)) read(one, at); };
    if (DEFINES.has(node._)) {
      if (typeof node.name === 'string') bind(scope, node.name, {});
      const args = node.args as Tree, inside = enter(node, 'function', scope);
      for (const one of trees(args.posonlyargs, args.args, args.vararg, args.kwonlyargs, args.kwarg)) bind(inside, String(one.arg), {});
      elsewhereIn(trees(node.body), inside.elsewhere);
      return all(inside, node.body), all(scope, node.decorator_list, args.defaults, args.kw_defaults);
    }
    if (node._ === 'ClassDef') { bind(scope, String(node.name), {}); script.bases.push(...trees(node.bases)); all(enter(node, 'class', scope), node.body); return all(scope, node.decorator_list, node.bases, node.keywords); }
    const name = nameOf(node);
    if (name !== null && ['exec', 'eval', 'globals'].includes(name)) script.dynamic = true;
    if (name !== null && ['getattr', 'hasattr', 'setattr', 'delattr', 'dir', 'vars'].includes(name) || node.attr === '__dict__') script.byText = true;
    switch (node._) {
      case 'Import': for (const { name, asname } of aliases(node)) bind(scope, asname ?? name.split('.')[0]!, { from: { module: asname ? name : name.split('.')[0]! } }); break;
      case 'ImportFrom': for (const { name, asname } of aliases(node)) if (name !== '*') bind(scope, asname ?? name, !node.level && typeof node.module === 'string' ? { from: { module: node.module, name } } : {}); break;
      case 'Assign': for (const target of trees(node.targets)) assign(scope, target, node.value as Tree); break;
      case 'AnnAssign': if (isTree(node.value)) assign(scope, node.target as Tree, node.value); break;
      case 'NamedExpr': { let home = scope; while (home.kind === 'comprehension') home = home.above!; assign(home, node.target as Tree, node.value as Tree); break; }
      case 'AugAssign': case 'For': case 'AsyncFor': assign(scope, node.target as Tree, null); break;
      case 'withitem': for (const target of trees(node.optional_vars)) assign(scope, target, null); break;
      case 'Delete': for (const target of trees(node.targets)) assign(scope, target, null); break;
      case 'ExceptHandler': case 'MatchAs': case 'MatchStar': if (typeof node.name === 'string') bind(scope, node.name, {}); break;
      case 'MatchMapping': if (typeof node.rest === 'string') bind(scope, node.rest, {}); break;
      case 'Call': if (nameOf(node.func) === 'setattr' && typeof trees(node.args)[1]?.value !== 'string') script.dynamic = true; break;
      case 'Constant': if (typeof node.value === 'string') script.texts.add(node.value); break;
      case 'Attribute': if (nameOf(node.value) === 'sys' && ['path', 'modules', 'meta_path', 'path_hooks'].includes(String(node.attr))) script.dynamic = true; break;
    }
    const inside = COMPREHENDS.has(node._) ? enter(node, 'comprehension', scope) : scope;
    if (inside !== scope) for (const one of trees(node.generators)) assign(inside, one.target as Tree, null);
    all(inside, ...within(node));
  };
  read(root, top);
  return script;
}

/** The names of the errors in a handler or a call. */
const errorsIn = (node: Tree): string[] => [...[node.id, node.attr].filter((one): one is string => typeof one === 'string'), ...within(node).flatMap(errorsIn)];
const ANY = 'any', isBroad = (error: string): boolean => error === 'Exception' || error === 'BaseException';
const fullName = (made: ClassNames): string => `${made.module}.${made.name}`;

const NEAR = 3, ALIKE = 0.5;
const wordsOf = (name: string): Set<string> => new Set(name.replace(/([a-z0-9])(?=[A-Z])/g, '$1_').toLowerCase().split('_').filter(Boolean));
/** How much two names have in common, from 0 to 1, by their pairs of letters. */
function likeness(a: string, b: string): number {
  const pairs = (name: string): string[] => [...name.toLowerCase().replaceAll('_', '')].flatMap((c, i, all) => (i ? [all[i - 1]! + c] : [])), left = pairs(a), right = pairs(b), count = left.length + right.length;
  return count ? 2 * left.filter((pair) => { const at = right.indexOf(pair); if (at >= 0) right.splice(at, 1); return at >= 0; }).length / count : 0;
}
/** Up to three names that are there, the nearest first: all of a short list, and of a long one those that share a word with the name, the more the rarer the word is there, or are spelled alike. */
function nearOf(name: string, names: Iterable<string>): string[] {
  const all = [...new Set(names)].filter((one) => !one.startsWith('_')), words = new Map(all.map((one) => [one, wordsOf(one)])), own = [...wordsOf(name)];
  const rated = all.map((one) => { const shared = own.filter((word) => words.get(one)!.has(word)), like = likeness(name, one); return { one, near: shared.length > 0 || like >= ALIKE, rate: like + shared.reduce((sum, word) => sum + 1 / all.filter((other) => words.get(other)!.has(word)).length, 0) }; });
  return rated.filter(({ near }) => near || all.length <= NEAR).sort((a, b) => b.rate - a.rate || (a.one < b.one ? -1 : 1)).slice(0, NEAR).map(({ one }) => one);
}

/**
 * The names a script takes from the packages of its host that are not in them, each once. `beside`: the modules of the plan, which Python finds first. Nothing is said of the modules of
 * Python itself, of a package that was not listed, of a name behind getattr or a star import, of a script that makes code or says where modules come from, nor where the script handles
 * the error or asks for the version.
 */
export function missingNames(read: ReadScript, host: PythonHost, beside: ReadonlySet<string>): MissingName[] {
  const script = scriptOf(read.tree), packages = new Packages(host, read), found = new Map<string, MissingName>(), busy = new Set<unknown>();
  if (script.dynamic) return [];
  /** Nothing where this is asked for in the course of its own answer: a = a.next. */
  const once = (key: unknown, make: () => Value | null): Value | null => { if (busy.has(key)) return null; busy.add(key); try { return make(); } finally { busy.delete(key); } };
  /** What all of these are, null where they differ. None is passed over: it has none of the names either. */
  const same = (values: ReadonlyArray<Value | null>): Value | null => {
    const [first, ...rest] = values.filter((value) => value?.kind !== 'none'), key = (value: Value | null): string => (value === null || value.kind === 'none' ? '' : value.kind === 'module' ? value.module : value.kind === 'call' ? value.name : value.kind === 'class' ? fullName(value.made) : `${value.tested} ${value.made.map(fullName)}`);
    return first && rest.every((value) => value?.kind === first.kind && key(value) === key(first)) ? first : null;
  };
  const imported = ({ module, name }: { module: string; name?: string }): Value | null => (beside.has(module.split('.')[0]!) || packages.hasModule(module.split('.')[0]!) !== true ? null : name === undefined ? { kind: 'module', module } : packages.named(module, name));
  const plain = (scope: Scope): Place => ({ scope, handled: new Set(), tested: new Map() });
  const boundTo = (bindings: readonly Binding[], scope: Scope): Array<Value | null> => bindings.map(({ from, value }) => (from ? imported(from) : value ? valueOf(value, plain(scope)) : null));
  /** What an expression is, as far as the script settles it. */
  const valueOf = (node: unknown, place: Place): Value | null => {
    if (!isTree(node)) return null;
    const name = nameOf(node), tested = name === null ? undefined : place.tested.get(name);
    if (tested) { const kinds = tested.map((one) => valueOf(one, { ...place, tested: new Map() })); return kinds.every((kind) => kind?.kind === 'class') ? { kind: 'object', made: kinds.map((kind) => (kind as { made: ClassNames }).made), tested: true } : null; }
    if (name !== null) for (let at: Scope | null = place.scope; at; at = at.above) {
      const scope = at, bindings = at.elsewhere.has(name) || at.kind === 'class' && at !== place.scope ? undefined : at.names.get(name);
      if (bindings) return once(bindings, () => same(boundTo(bindings, scope)));
    }
    if (node._ === 'Constant' && node.value === null) return { kind: 'none' };
    if (node._ === 'Attribute') {
      const of = valueOf(node.value, place), attribute = String(node.attr), given = script.attributes.get(attribute);
      if (of?.kind === 'module') return packages.named(of.module, attribute);
      if (of?.kind === 'object') { const parameters = of.tested ? null : packages.methodOf(of.made[0]!, attribute); return parameters && { kind: 'call', module: of.made[0]!.module, name: `${fullName(of.made[0]!)}.${attribute}`, parameters }; }
      // Another class of the script may have the same name from its own body, from a class of Python or from a dataclass: only a class that sets it itself says what it is there.
      let home: Scope | null = place.scope;
      while (home && home.kind !== 'class') home = home.above;
      const own = home?.names.get(attribute) ?? [];
      return of === null && home && given?.some((one) => one?.of === home) && nameOf(node.value) === 'self' ? once(given, () => same([...given.map((one) => one && valueOf(one.value, plain(one.scope))), ...boundTo(own, home!)])) : null;
    }
    if (node._ !== 'Call') return null;
    const called = valueOf(node.func, place);
    return called?.kind === 'class' && packages.makes(called.made) ? { kind: 'object', made: [called.made], tested: false } : null;
  };

  const handles = (place: Place, ...errors: string[]): boolean => [ANY, ...errors].some((error) => place.handled.has(error));
  const note = (key: string, line: number, module: string, says: string, near: string[], takes = false): void => {
    const known = found.get(key);
    if (known) known.lines.push(line); else found.set(key, { lines: [line], says, package: packages.titleOf(module), near, takes });
  };
  /** No answer is given for a private name, nor for one that the script may ask for by a string. */
  const passed = (name: string): boolean => !/^[A-Za-z][A-Za-z0-9_]*$/.test(name) || script.byText && script.texts.has(name);
  const checkAttribute = (node: Tree, place: Place): void => {
    const name = String(node.attr), of = (node.ctx as Tree)._ !== 'Load' || passed(name) || script.sets.has(name) || handles(place, 'AttributeError') ? null : valueOf(node.value, place);
    if (of?.kind === 'module') {
      const names = packages.namesOf(of.module);
      if (names && !names.has(name) && packages.hasModule(`${of.module}.${name}`) === false) note(`${of.module}.${name}`, node.line, of.module, `${of.module} has no ${name}`, nearOf(name, packages.shownIn(of.module)));
    } else if (of?.kind === 'class' || of?.kind === 'object') {
      const kinds = of.kind === 'class' ? [of.made] : of.made, tested = of.kind === 'object' && of.tested;
      // The script may make a class of its own from this one, and give it more. A class, and not its objects, also has what its metaclass has: register().
      if (tested && script.bases.some((base) => valueOf(base, plain(script.top))?.kind === 'class') || of.kind === 'class' && read.own['abc.ABCMeta']?.includes(name)) return;
      if (kinds.some((made) => packages.membersOf(made, tested)?.has(name) !== false)) return;
      const what = nameOf(node.value), kind = listed(kinds.map(fullName), 'or');
      note(`${kind}.${name}`, node.line, kinds[0]!.module, of.kind === 'object' && what !== null ? `${what} is an object of ${kind}, which has no ${name}` : `${kind} has no ${name}`, nearOf(name, kinds.flatMap((made) => packages.shownOf(made))));
    }
  };
  const checkCall = (node: Tree, place: Place): void => {
    const given = trees(node.keywords).filter((one) => typeof one.arg === 'string'), called = given.length && !handles(place, 'TypeError') ? valueOf(node.func, place) : null;
    const takes = called?.kind === 'call' ? called.parameters : called?.kind === 'class' && packages.makes(called.made) ? packages.methodOf(called.made, '__init__') : null;
    if (!takes || takes.any) return;
    const [name, module] = called?.kind === 'call' ? [called.name, called.module] : called?.kind === 'class' ? [fullName(called.made), called.made.module] : ['', ''];
    for (const { arg, line } of given) if (!takes.names.includes(String(arg))) note(`${name}(${arg})`, line || node.line, module, `${name} takes no argument ${arg}`, takes.names.filter((one) => one !== 'self' && one !== 'cls'), true);
  };
  const checkImport = (node: Tree, place: Place): void => {
    if (handles(place, 'ImportError', 'ModuleNotFoundError')) return;
    const paths = node._ === 'Import' ? aliases(node).map((one) => one.name) : !node.level && typeof node.module === 'string' ? [node.module] : [];
    for (const path of paths.filter((one) => !beside.has(one.split('.')[0]!))) {
      const steps = path.split('.').map((_, i, all) => all.slice(0, i + 1).join('.')), missing = steps.find((step) => parentOf(step) && packages.hasModule(step) === false);
      if (missing) { const parent = parentOf(missing), name = missing.slice(parent.length + 1); note(missing, node.line, parent, `${parent} has no module ${name}`, nearOf(name, packages.modulesIn(parent))); continue; }
      const names = node._ === 'ImportFrom' ? packages.namesOf(path) : null;
      for (const { name } of names ? aliases(node) : []) if (!passed(name) && !names!.has(name) && packages.hasModule(`${path}.${name}`) === false) note(`${path}.${name}`, node.line, path, `${path} has no ${name}`, nearOf(name, packages.shownIn(path)));
    }
  };

  /** What is known of a name where a test holds: isinstance(event, h2.events.DataReceived). */
  const testedBy = (test: Tree): Array<[string, Tree[]]> => {
    if (test._ === 'BoolOp' && (test.op as Tree)._ === 'And') return trees(test.values).flatMap(testedBy);
    const [subject, kinds] = test._ === 'Call' && nameOf(test.func) === 'isinstance' ? trees(test.args) : [], name = nameOf(subject);
    return name !== null && kinds ? [[name, kinds._ === 'Tuple' ? trees(kinds.elts) : [kinds]]] : [];
  };
  /** The names that are bound anywhere in these parts. */
  const boundIn = (nodes: readonly Tree[]): string[] => nodes.flatMap((node) => [...(['Store', 'Del'].includes(String((node.ctx as Tree | undefined)?._)) ? [nameOf(node) ?? ''] : []),
    ...(['FunctionDef', 'AsyncFunctionDef', 'ClassDef', 'ExceptHandler', 'MatchAs', 'MatchStar'].includes(node._) ? [String(node.name)] : []), ...(node._ === 'Import' || node._ === 'ImportFrom' ? aliases(node).map((one) => one.asname ?? one.name.split('.')[0]!) : []), ...boundIn(within(node))]);
  /** The same place where a test holds, for these parts of the script. A name that is bound again in them is no longer what was tested. */
  const where = (place: Place, test: Tree, nodes: readonly Tree[]): Place => {
    const again = new Set(boundIn(nodes));
    return { ...place, tested: new Map([...place.tested, ...testedBy(test)].filter(([name]) => !again.has(name))) };
  };
  const also = (place: Place, errors: readonly string[]): Place => ({ ...place, handled: new Set([...place.handled, ...errors]) });
  /** A test of what the package has, or of its version: the script knows what it does behind it. */
  const asks = (test: Tree): boolean => [test.id, test.attr].some((name) => typeof name === 'string' && /^hasattr$|version/i.test(name)) || within(test).some(asks);
  const check = (node: Tree, place: Place): void => {
    const each = (at: Place, ...values: unknown[]): void => { for (const one of trees(...values)) check(one, at); };
    if (node._ === 'Import' || node._ === 'ImportFrom') return checkImport(node, place);
    if (node._ === 'Attribute') checkAttribute(node, place);
    if (node._ === 'Call') checkCall(node, place);
    if (DEFINES.has(node._) || node._ === 'ClassDef') {
      const args = isTree(node.args) ? node.args : null, scope = script.scopes.get(node)!;
      each(place, node.decorator_list, node.bases, node.keywords, args?.defaults, args?.kw_defaults);
      // A function runs later, when a name that was tested may stand for something else.
      return each(node._ === 'ClassDef' ? { ...place, scope } : plain(scope), node.body);
    }
    if (COMPREHENDS.has(node._)) {
      let at: Place = where({ ...place, scope: script.scopes.get(node)! }, node, trees(node.generators));
      for (const one of trees(node.generators)) { each(at, one.iter); for (const test of trees(one.ifs)) { check(test, at); at = where(at, test, []); } }
      return each(at, node.elt, node.key, node.value);
    }
    if (node._ === 'AnnAssign') return each(place, node.target, node.value);
    if (node._ === 'Try' || node._ === 'TryStar') {
      // A name that the script gave to errors may stand for any.
      const handlers = trees(node.handlers), errors = (one: Tree): string[] => (isTree(one.type) ? errorsIn(one.type).map((error) => (script.top.names.get(error)?.some(({ value }) => value) ? ANY : error)) : ['Exception']), at = also(place, handlers.flatMap(errors).filter((error) => !isBroad(error)));
      each(at, node.body, node.orelse);
      each(place, ...handlers.map((one) => one.type));
      // What a script does after any error at all may be its other way to the same end.
      for (const one of handlers) each(errors(one).some(isBroad) ? also(at, [ANY]) : at, one.body);
      return each(place, node.finalbody);
    }
    if (node._ === 'With' || node._ === 'AsyncWith') {
      const quiet = trees(node.items).map((one) => one.context_expr as Tree).filter((one) => one._ === 'Call' && [(one.func as Tree).id, (one.func as Tree).attr].includes('suppress')).flatMap((one) => trees(one.args).flatMap(errorsIn));
      each(place, node.items);
      return each(also(place, quiet.map((error) => (isBroad(error) ? ANY : error))), node.body);
    }
    if (node._ === 'If' || node._ === 'IfExp' || node._ === 'While') {
      const test = node.test as Tree, at = asks(test) ? also(place, [ANY]) : place;
      check(test, at); each(where(at, test, trees(node.body)), node.body);
      return each(at, node.orelse);
    }
    if (node._ === 'BoolOp' && (node.op as Tree)._ === 'And') {
      let at = asks(node) ? also(place, [ANY]) : place;
      for (const one of trees(node.values)) { check(one, at); at = where(at, one, []); }
      return;
    }
    each(place, ...within(node));
  };
  check(read.tree, plain(script.top));
  return [...found.values()].map((one) => ({ ...one, lines: [...new Set(one.lines)].sort((a, b) => a - b) })).sort((a, b) => a.lines[0]! - b.lines[0]!);
}
