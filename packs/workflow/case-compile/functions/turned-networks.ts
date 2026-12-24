// Where a plan turns round which addresses lie inside a network of the author. A plan may put its own addresses in the place of the author's, a network and an address of it each by itself, and both are right one by
// one. On 2026-12-24 a rule for a network of one address got the very address that the author expects in the answer as one the rule does not match. The self-check and two auditors let the plan go, and it failed on the
// device in two rounds: an auditor who reads both pairs does not compare them. That is arithmetic, so the program does it and tells the writer and the auditor. It is no refusal: a rule can also be about something
// else than the address that is compared.
import { authoredCommands, placedAddresses } from './fidelity.ts';
import { addressKey, parseInterface } from './manifest.ts';
import { isRecord } from './text.ts';

const MASKED = /\/\d{1,3}$/;
/** The network that a text writes with its mask; null for any other text. */
const networkOf = (text: string) => parseInterface('ipv4', text) ?? parseInterface('ipv6', text);
const inside = (address: string, network: string): boolean | null => {
  const net = networkOf(network), one = net && parseInterface(net.family, `${address}/${net.prefix}`);
  return net && one ? one.subnet === net.subnet : null;
};
const words = (line: string): string[] => (line.match(/"[^"]*"|\S+/g) ?? []).map((word) => word.replace(/^"|"$/g, ''));

/** What the plan has in the place of each address and each network of the author, by the words of the author. One that got several says nothing of a relation and is left out. */
function placesOf(record: unknown, data: Record<string, unknown>): Array<[string, string]> {
  const blocks = Array.isArray(data.blocks) && data.blocks.length ? data.blocks : Array.isArray(data.steps) ? data.steps : [];
  const commands = blocks.filter(isRecord).flatMap((block) => { const call = isRecord(block.call) ? block.call : block; return Array.isArray(call.args) ? call.args.filter((arg): arg is string => typeof arg === 'string') : []; });
  const used = [...new Set(commands.flatMap(words))], found = new Map<string, Map<string, string>>(), key = (text: string): string | null => networkOf(text)?.subnet ?? addressKey(text);
  const add = (from: unknown, to: unknown): void => {
    if (typeof from !== 'string' || typeof to !== 'string') return;
    // The program records the address that a network got, and the plan writes the mask behind it.
    for (const one of MASKED.test(from) && !MASKED.test(to) ? used.filter((word) => word.startsWith(`${to}/`)) : [to]) {
      const same = key(one);
      if (same !== null && same !== key(from)) found.set(from, (found.get(from) ?? new Map<string, string>()).set(same, one));
    }
  };
  for (const { from, to } of placedAddresses(authoredCommands(record), commands)) add(from, to);
  for (const row of Array.isArray(data.replacements) ? data.replacements.filter(isRecord) : []) add(row.case, row.bed);
  for (const row of isRecord(data.recomposition) && Array.isArray(data.recomposition.rebindings) ? data.recomposition.rebindings.filter(isRecord) : []) add(row.from, row.to);
  return [...found].flatMap(([from, to]) => (to.size === 1 ? [[from, [...to.values()][0]!] as [string, string]] : []));
}

/**
 * A line for each network of the author where the plan has an address on the other side of it than the author. It names every address that has a place in the plan, also those that keep their side: told of the client
 * alone, three auditors of four sent back a right plan whose rule is about the address in the answer, and told of both addresses none of six did. All eight sent back the plan that is turned round. Only where the plan changes both the network and the address: 92 of 1,089 plans of one map keep the network of the author and
 * give the client of the author the address of a test host, and there the rule is the author's own.
 */
export function turnedNetworks(record: unknown, data: unknown): string[] {
  if (!isRecord(data)) return [];
  const places = placesOf(record, data), side = (is: boolean): string => (is ? 'inside' : 'outside');
  return places.filter(([from]) => MASKED.test(from)).flatMap(([net, netHere]) => {
    const rows = places.filter(([from]) => !MASKED.test(from)).flatMap(([address, here]) => { const was = inside(address, net), is = inside(here, netHere); return was === null || is === null ? [] : [{ address, here, was, is }]; });
    const turned = rows.filter((row) => row.was !== row.is), kept = rows.filter((row) => row.was === row.is);
    return turned.length ? [[`The plan has ${netHere} in the place of the author's ${net}.`, ...[...turned, ...kept].map(({ address, here, was, is }) => `The author's ${address} lies ${side(was)} ${net}, ${was === is ? 'and' : 'but'} ${here}, which stands in its place, lies ${side(is)} ${netHere}.`)].join(' ')] : [];
  });
}
