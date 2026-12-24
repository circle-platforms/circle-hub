// A synthetic runner with a method that reads again. Its name and those of the methods it sends through are its own: nothing in the pack may lean on the names of a real one.
import { fixture } from './blocks.ts';
import { entry, profileDocument } from './runtime.ts';
import { signTypedRuntime } from './typed-fixtures.ts';
import { parseRuntimeContract } from '../functions/runtime-contract.ts';
import { parseProfile } from '../functions/profile.ts';
import { parseManifest } from '../functions/manifest.ts';

type Doc = Record<string, any>;
export const AGAIN = 'watch', BOUNDS = { times: [2, 10], pause: [1, 30], timeout: [1, 60], seconds: 60 };
const OPTIONS: Array<[name: string, type: string, value: string | null]> = [['by', 'again_by', null], ['times', 'again_times', '10'], ['pause', 'again_pause', '2'], ['timeout', 'again_timeout', '15']];
/**
 * fixture() with a method of the device that takes a timeout and one that reads again through it, and the same for the test host. change edits the declaration before it is signed. opened: the objects whose method that reads
 * again the profile lists.
 */
export function repeatFixture(change: (document: Doc) => void = () => {}, opened: readonly string[] = ['ORBIT_0'], managed = false) {
  const f = fixture(), doc = structuredClone(f.contractDoc) as Doc & { runtime: { minimum_version: string; [name: string]: any } }, source = doc.types.text.declaration.declaration.replace(/\/types\/text$/, '');
  const type = (name: string, catalog_type: string, more: Doc): void => { doc.types[name] = { declaration: { name, catalog_type, declaration: `${source}/types/${name}`, grammar: 'synthetic-types@1' }, ...more }; };
  type('again_by', 'enum', { values: ['command', 'shell'] }); type('again_times', 'int', { minimum: 2, maximum: 10 }); type('again_pause', 'int', { minimum: 1, maximum: 30 }); type('again_timeout', 'int', { minimum: 1, maximum: 600 });
  doc.roles.runner_option = { source: `${source}/roles/runner_option` }; doc.effects.command.roles.push('runner_option'); doc.effects.host.roles.push('runner_option');
  if (managed) { type('session', 'enum', { values: ['front'] }); doc.roles.execution_context = { source: `${source}/roles/execution_context` }; doc.effects.command.roles.push('execution_context'); }
  const context = managed ? [{ name: 'context', kind: 'keyword_only', required: true, default: null }] : [], session = managed ? { context: { type: 'session', role: 'execution_context' } } : {};
  for (const [object, by, command, role, effect] of [['ORBIT_0', 'command', 'line', 'device_cli', 'command'], ['client', 'shell', 'command', 'host_shell', 'host']] as const) {
    const device = role === 'device_cli', reads = doc.entries.find((row: Doc) => row.e === object && row.f === by), own = device ? [...context] : [], roles = device ? session : {};
    reads.signature = entry(object, by, [...reads.signature.parameters, { name: 'timeout', kind: 'positional_or_keyword', required: false, default: '10' }, { name: 'prompt', kind: 'positional_or_keyword', required: false, default: 'None' }, ...own]).signature;
    Object.assign(reads.typed_authority.parameters, { timeout: { type: 'again_timeout', role: 'runner_option' }, prompt: { type: 'text', role: 'runner_option' }, ...roles });
    const parameters = [{ name: command, kind: 'positional_or_keyword', required: true, default: null }, { name: 'until', kind: 'var_positional', required: false, default: null }, ...OPTIONS.map(([name, , value]) => ({ name, kind: 'keyword_only', required: value === null, default: value })), ...own];
    doc.entries.push({ ...entry(object, AGAIN, parameters), dispatch: 'direct_method_call', repeat_effect: { by: [by], ...structuredClone(BOUNDS) }, typed_authority: { source: `${source}/methods/${AGAIN}`, parameters: { [command]: { type: 'text', role }, until: { type: 'text', role: 'runner_option' }, ...Object.fromEntries(OPTIONS.map(([name, kind]) => [name, { type: kind, role: 'runner_option' }])), ...roles }, effects: [effect] } });
    doc.runtime.block_model.output_methods.push({ object, method: AGAIN, output: 'raw_text' });
  }
  doc.runtime.block_model.repeat_methods = [{ object: 'ORBIT_0', method: AGAIN, by: ['command'] }, { object: 'client', method: AGAIN, by: ['shell'] }];
  change(doc);
  const contractDoc = signTypedRuntime(doc), profileDoc = structuredClone(f.profileDoc) as Doc;
  profileDoc.workbook.template = (profileDocument(contractDoc) as Doc).workbook.template;
  const rolesOf = (object: string, method: string): Doc => Object.fromEntries(Object.entries(doc.entries.find((row: Doc) => row.e === object && row.f === method).typed_authority.parameters as Doc).map(([name, one]) => [name, one.role]));
  for (const [object, by] of [['ORBIT_0', 'command'], ['client', 'shell']] as const) profileDoc.allowed.find((row: Doc) => row.object === object && row.method === by).parameters = rolesOf(object, by);
  for (const object of opened) profileDoc.allowed.push({ object, method: AGAIN, reviewed: true, parameters: rolesOf(object, AGAIN) });
  if (managed) profileDoc.execution_contexts = [{ id: 'front', object: 'ORBIT_0', method: 'command', segment: null, identity: 'operator' }];
  const contract = parseRuntimeContract(contractDoc), beds = parseManifest(f.inventory);
  if (!contract.ok || !beds.ok) throw new Error(JSON.stringify(contract.ok ? 'synthetic inventory invalid' : contract.problems));
  const profile = parseProfile(profileDoc, contract.contract, beds.beds);
  if (!profile.ok) throw new Error(JSON.stringify(profile.problems));
  return { ...f, contractDoc, profileDoc, contract: contract.contract, profile: profile.profile, subject: (data: unknown, extra: Record<string, unknown> = {}) => f.subject(data, { contract: contractDoc, profile: profileDoc, ...extra }) };
}

/** What such a method returns and logs, by its interface: outputs are what the device prints at each read. The reads end with the first output that has every pattern, or with the last one, and that output alone is returned. */
export function runRepeat({ args, keywords }: { args: readonly string[]; keywords: Readonly<Record<string, string | number>> }, outputs: readonly string[], began = Date.parse('2026-12-25T10:00:05Z')): { text: string; log: string[]; session: string[] } {
  const [line, ...until] = args, times = Number(keywords.times), pause = Number(keywords.pause), log: string[] = [], session: string[] = [], stamp = (n: number): string => new Date(began + (n - 1) * pause * 1000).toISOString().slice(0, 19);
  for (let n = 1; ; n++) {
    const text = `${line}\n${outputs[Math.min(n, outputs.length) - 1]}\nORBIT#`, seen = until.flatMap((pattern, at) => (new RegExp(pattern, 's').test(text) ? [at + 1] : [])), found = until.length > 0 && seen.length === until.length;
    session.push(`ORBIT#${text.replace(/\nORBIT#$/, '')}`);
    log.push(`${stamp(n).replace('T', ' ')} 192.0.2.1 - sends command in enable: ${line}`, `${stamp(n).replace('T', ' ')} #### ${AGAIN} ${n}/${times} at=${stamp(n)} lines=${text.split('\n').length} until=${seen.join(',') || '-'}`);
    if (found || n === times) return { text, session: [...session, 'ORBIT#'], log: [...log, `${stamp(n).replace('T', ' ')} #### ${AGAIN} end=${found ? 'found' : 'times'} reads=${n} seconds=${(n - 1) * pause}`] };
  }
}
