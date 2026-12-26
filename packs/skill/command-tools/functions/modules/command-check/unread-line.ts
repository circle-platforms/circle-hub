// Why the locked command tree gives a line no one command. The grammar answers with a state; this says it to whoever has to write the line again.
import { commandIdentity, commandTokens, compileGrammar, parseCommandState, type CommandDefinition, type CommandGrammar, type CommandGrammarOptions } from './grammar.ts';

/** The definitions whose words a line begins with. */
function begun(grammar: CommandGrammar, text: string, options?: CommandGrammarOptions): CommandDefinition[] {
  const tokens = commandTokens(text, options?.lexer) ?? [];
  return ((grammar.definitions ?? []) as CommandDefinition[]).filter((definition) => definition.words.length > 0 && definition.words.every((word, i) => tokens[i]?.value === word && !tokens[i]!.quoted));
}
const only = (grammar: CommandGrammar, definition: CommandDefinition): CommandGrammar => ({ ...compileGrammar([definition]), ...(grammar.tree_root === undefined ? {} : { tree_root: grammar.tree_root }) });

/** The different ways the one command a line belongs to reads its arguments. More than one leaves the line without an identity. */
export function argumentReadings(grammar: CommandGrammar, text: string, options?: CommandGrammarOptions): string[] {
  const path = parseCommandState(grammar, text, options).path;
  if (path === null) return [];
  // Two signatures that take the same words for the same kinds of value are one way, whatever they call them.
  const ways = new Map<string, string>();
  for (const definition of begun(grammar, text, options)) if (definition.path === path) for (const signature of definition.signatures) {
    const identity = commandIdentity(only(grammar, { ...definition, signatures: [signature] }), text, options) as { parameters: Array<{ position: number; name: string; raw: string; parsed: unknown }> } | null;
    const key = identity && JSON.stringify(identity.parameters.map(({ position, raw, parsed }) => [position, raw, parsed]));
    if (identity && key !== null && !ways.has(key)) ways.set(key, identity.parameters.map((value) => `${value.name} = ${value.raw}`).join(', ') || 'no argument');
  }
  return [...ways.values()];
}

/** The required argument that a line ends before. A line that lacked one was only said to match no command of the tree. */
function missingArgument(grammar: CommandGrammar, text: string, options?: CommandGrammarOptions): string | null {
  for (const definition of begun(grammar, text, options).sort((a, b) => b.words.length - a.words.length)) for (const signature of definition.signatures) for (let kept = signature.params.length - 1; kept >= 0; kept--) {
    const next = signature.params.findIndex((param: { optional?: boolean }, at: number) => at >= kept && param.optional !== true);
    if (next >= 0 && parseCommandState(only(grammar, { ...definition, signatures: [{ ...signature, params: signature.params.slice(0, kept) }] }), text, options).status === 'parsed') return `${definition.words.join(' ')} needs argument ${next + 1}, ${signature.params[next]!.name}, and the line ends before it`;
  }
  return null;
}

/** Null where the tree says no more than that the line matches none of its commands, and where the line has one. */
export function unreadReason(grammar: CommandGrammar, text: string, options?: CommandGrammarOptions): string | null {
  const state = parseCommandState(grammar, text, options);
  if (state.status === 'not_command') return state.english ?? missingArgument(grammar, text, options);
  if (state.status === 'parameters_unchecked') {
    const at = (status: string): string[] => [...new Set(begun(grammar, text, options).filter((definition) => parseCommandState(only(grammar, definition), text, options).status === status).map((definition) => definition.path))];
    const fits = at('parsed'), untyped = at('parameters_unchecked');
    return [
      ...(fits.length > 1 ? [`it is a complete command at ${fits.length} places of the locked command tree (${fits.join(', ')})`] : []),
      ...(untyped.length ? [`the locked command tree declares no type to check an argument of it by at ${untyped.join(', ')}`] : []),
    ].join('; ') || null;
  }
  if (commandIdentity(grammar, text, options)) return null;
  const ways = argumentReadings(grammar, text, options);
  return ways.length > 1 ? `${state.path} reads its arguments in ${ways.length} ways: ${ways.join(' | ')}`
    : ways.length === 1 ? `${state.path} is declared more than once with these arguments, for different access levels`
    : `the locked command tree declares no type or reference to check ${state.path} by`;
}
