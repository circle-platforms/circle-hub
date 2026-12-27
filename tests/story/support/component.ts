// The component that runs the workbooks behind the stand-in gateway of the compile stories (compile.ts), and the package that brings another one there. A real environment has a component of a release, with a rule of its
// own: it takes the workbooks that were made for this rule and no others, and is replaced by an installation that the Hub sends with a signed package. The stand-in had no component, took every workbook, and so no story
// could tell an old one from a new one.
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto';
import { unzipSync } from 'fflate';
import CASE_COMPILE_PACK from '../../../packs/workflow/case-compile/pack.json' with { type: 'json' };
import { contractCanonical, interfaceDigest, runtimeDigest, stripAdditions } from '../../../packs/workflow/case-compile/functions/runtime-contract.ts';

type Document = Record<string, any>;
const sha256 = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex');
const base64 = (value: string | Uint8Array): string => Buffer.from(value).toString('base64');
/** The two keys of whoever releases components: the environment has the public one alone, and so has the stand-in. */
const release = generateKeyPairSync('ec', { namedCurve: 'P-256' });
export const FAMILY = 'synthetic-runner';
/** The end of the log of an installation. */
export const INSTALL_END = 'COMPONENT_TASK_END';

/** Declares the rule of the component inside the document that the Hub registers, as the export of a component does: its identity, its bytes, and the identity of its interface alone. */
export function declareOriginal<T extends Document>(document: T): T {
  const original = stripAdditions(document)!;
  original.contract_sha256 = runtimeDigest(original);
  Object.assign(document, { original: { contract_sha256: original.contract_sha256, sha256: sha256(contractCanonical(original)), interface_sha256: interfaceDigest(original) } });
  Object.assign(document, { contract_sha256: runtimeDigest(document) });
  return document;
}

/** A package as an administrator puts it in use at the Hub: its files, and the signature over what the package says of itself. */
export interface Kit { document: string; file: Buffer; sha256: string; release: string }
function kitOf(document: string, says: Document, files: Record<string, Buffer>): Kit {
  const kit = Buffer.from(JSON.stringify({ schema: 'component-kit@1', ...says }));
  return { document, file: Buffer.from(JSON.stringify({ schema: 'component-kit-file@1', kit_b64: base64(kit), sig_b64: base64(sign('sha256', kit, release.privateKey)), files: Object.fromEntries(Object.entries(files).map(([path, bytes]) => [path, base64(bytes)])) })), sha256: sha256(kit), release: says.release };
}
const listed = (path: string, bytes: Buffer) => ({ path, sha256: sha256(bytes), size: bytes.length });
/** `needs`: the oldest version of the workflow that works with it. */
export function componentKit(name: string, needs: Record<'case-compile', string> = { 'case-compile': CASE_COMPILE_PACK.version }): Kit {
  const program = Buffer.from('# synthetic runner ' + name + '\n');
  return kitOf('kit-component-' + FAMILY, { kind: 'component', family: FAMILY, release: name, needs, files: [listed('runner.py', program)], cleanup: [] }, { 'runner.py': program });
}
/** A set of Python packages for the test hosts. */
export function librariesKit(set: string, name: string, packages: readonly string[]): Kit {
  const files = Object.fromEntries(packages.map((one) => [one + '-1.0-py3-none-any.whl', Buffer.from('synthetic package ' + one)]));
  return kitOf('kit-libraries-' + set, { kind: 'libraries', name: set, release: name, python: '3.8', files: packages.map((one) => ({ ...listed(one + '-1.0-py3-none-any.whl', files[one + '-1.0-py3-none-any.whl']!), package: one, version: '1.0' })) }, files);
}

export interface Installation { attempt: number; kit: string; digest: string; answer: Document }

export class StandInComponent {
  release = '20300101-1';
  /** Null: a person installed it, and no package. */
  kit: string | null = null;
  contract: string;
  readonly interface: string;
  readonly installations: Installation[] = [];
  /** An installation that has begun is not over yet. */
  working = false;
  /** The test hosts, and what cannot be installed on one of them at present. */
  readonly hosts = ['client0', 'server0'];
  readonly lacks = new Map<string, string[]>();
  readonly #libraries = new Map<string, { release: string; kit_sha256: string; state: string }>();

  constructor(registered: Document) {
    this.contract = registered.original.contract_sha256;
    // A rule without a declared interface is known by its whole identity.
    this.interface = registered.original.interface_sha256 ?? registered.original.contract_sha256;
  }

  report(): Document {
    return { schema: 'component-state@1', family: FAMILY, release: this.release, gateway_release: '20300101-1', kit_sha256: this.kit, mode: 'cell', contract_sha256: this.contract, interface_sha256: this.interface, libraries: [...this.#libraries].map(([name, one]) => ({ name, ...one })), install: { kinds: ['component', 'libraries'] } };
  }

  /** The first row of a workbook names the rule that it was made for. */
  takes(workbook: Uint8Array): boolean {
    const sheet = Buffer.from(unzipSync(workbook, { filter: ({ name }) => name === 'xl/worksheets/sheet1.xml' })['xl/worksheets/sheet1.xml'] ?? []).toString('utf8');
    return /<c r="C1"[^>]*><is><t[^>]*>([^<]*)<\/t>/.exec(sheet)?.[1] === this.interface;
  }

  /** Installs what the Hub sent, or says at which stage it does not. */
  install(request: Buffer): { refused: string } | Installation {
    const sent = JSON.parse(request.toString('utf8')) as Document, kit = Buffer.from(sent.kit_b64, 'base64');
    if (!verify('sha256', kit, release.publicKey, Buffer.from(sent.sig_b64, 'base64'))) return { refused: 'signature_invalid' };
    const says = JSON.parse(kit.toString('utf8')) as Document, members = Object.keys(says).filter((key) => key !== 'cleanup').sort().join();
    // As the program of a real gateway: no member more, and none less.
    if (members !== (says.kind === 'libraries' ? 'files,kind,name,python,release,schema' : 'family,files,kind,needs,release,schema') || says.kind === 'component' && Object.keys(says.needs).join() !== 'case-compile') return { refused: 'kit_malformed' };
    const files = Object.fromEntries(Object.entries(sent.files as Record<string, string>).map(([path, text]) => [path, Buffer.from(text, 'base64')]));
    if (says.files.length !== Object.keys(files).length || says.files.some((one: Document) => files[one.path] === undefined || sha256(files[one.path]!) !== one.sha256)) return { refused: 'digest_mismatch' };
    const done = (id: string, passed: boolean, facts: Document, more: Document): Installation => {
      const made = { attempt: sent.attempt as number, kit: sha256(kit), digest: sha256(request), answer: { ownership: 'component_journal', complete: true, rows: [{ id, outcome: passed ? 'good' : 'bad', stale: false, log: JSON.stringify(facts) + '\n' + INSTALL_END }], ...more } };
      this.installations.push(made);
      return made;
    };
    if (says.kind === 'libraries') {
      const packages = (says.files as Document[]).map((one) => one.package as string), there = this.#libraries.get(says.name)?.kit_sha256 === sha256(kit);
      const hosts = this.hosts.map((host) => { const missing = packages.filter((one) => this.lacks.get(host)?.includes(one)); return { host, state: missing.length ? 'failed' : there ? 'already' : 'complete', changed: [], missing, unconfirmed: [], reason: missing.length ? '合成：已有别的版本，原样保留' : null }; });
      const libraries = { name: says.name, release: says.release, state: hosts.some((one) => one.state === 'failed') ? 'partial' : 'complete', hosts };
      this.#libraries.set(says.name, { release: says.release, kit_sha256: sha256(kit), state: libraries.state });
      return done('libraries', libraries.state !== 'partial', { libraries }, { libraries });
    }
    if (says.family !== FAMILY) return { refused: 'family_other' };
    // The rule names the program by its digest. The interface stays, and what the Hub added to the rule is kept.
    const base = sent.registered_rule as Document, rule = structuredClone(base), program = says.files[0].sha256 as string, source = rule.runtime.runner_source as string;
    rule.runtime.runner_sha256 = program; rule.source_hashes[source] = program;
    declareOriginal(rule);
    const same = this.kit === sha256(kit), before = this.release;
    this.release = says.release; this.kit = sha256(kit); this.contract = rule.original.contract_sha256;
    const facts = { state: same ? 'already' : 'installed', step: 'verified', reason: null, release: { before, now: this.release } };
    const patch = [
      { op: 'replace', path: '/runtime/runner_sha256', value: program },
      { op: 'replace', path: '/source_hashes/' + source.replaceAll('~', '~0').replaceAll('/', '~1'), value: program },
      { op: 'replace', path: '/original', value: rule.original },
    ];
    return done('component', true, { component: facts }, { component: { ...facts, rule: { base_contract_sha256: base.contract_sha256, contract_sha256: rule.contract_sha256, patch } } });
  }
}
