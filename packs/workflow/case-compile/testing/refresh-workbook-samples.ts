// The files of this pack that follow its version or its texts besides pack.json: the workbook inside the four typed samples, the
// digest of the golden workbook of the generation test, and the brief the two samples of the scenario audit answer. The first two
// come from the generator named in tables/workbook-format.json, which pack-files.ts rewrites from the pack's version first; the
// brief holds the rules of the audit, so a changed rule makes the samples stale, and the Hub refuses a pack with a stale sample.
// pack-files.ts --write runs this with --write and
// pack-files.ts --check runs it with --check, so a version change is one edit and one command:
//   node packs/workflow/case-compile/testing/refresh-workbook-samples.ts --write | --check
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fidelityBrief } from '../functions/fidelity.ts';
import { parseManifest } from '../functions/manifest.ts';
import { parseProfile } from '../functions/profile.ts';
import { parseRuntimeContract } from '../functions/runtime-contract.ts';
import { objectDocsFromSources } from '../functions/test-support.ts';
import { canonicalJson } from '../functions/canonical-json.ts';
import { isPacked, packed, unpacked } from '../functions/packed.ts';
import { readObjectByRef } from '../functions/text.ts';
import { generateWorkbook, GENERATOR } from '../functions/generate.ts';
import { generationFixture } from './workbook.ts';
import { coreModel } from './workbook-model.ts';

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const samplePath = (polarity: string, check: string) => new URL(`../samples/${polarity}/typed-${check}.json`, import.meta.url);
export const GOLDEN_WORKBOOK = new URL('./golden-workbook.json', import.meta.url);

/** Another build of Node may pack the same value into other bytes: a text that holds the value stays as it is. */
const repacked = (held: unknown, value: unknown): unknown => isPacked(held) && canonicalJson(unpacked(held)) === canonicalJson(value) ? held : packed(value);

/** Every derived file with the text it must hold for the generator of this version, as [location, text]. */
export function derivedFiles(): Array<[URL, string]> {
  const read = (polarity: string, check: string) => JSON.parse(readFileSync(samplePath(polarity, check), 'utf8'));
  const first = read('positive', 'workbook_verified'), base = first.subject, objects = objectDocsFromSources(first.sources);
  const contract = parseRuntimeContract(readObjectByRef(objects, base.contract)), manifest = parseManifest(readObjectByRef(objects, base.manifest));
  if (!contract.ok || !manifest.ok) throw new Error('invalid sample inputs');
  const profile = parseProfile(readObjectByRef(objects, base.profile), contract.contract, manifest.beds);
  if (!profile.ok) throw new Error('invalid sample profile');
  const generation = { ...base.generation, generator: GENERATOR };
  const bytes = generateWorkbook({ slots: base.data, fields: base.fields, contract: contract.contract, profile: profile.profile, ...generation });
  const workbook = { model: coreModel(bytes), sha256: sha256(bytes) };
  // The samples of dispatch_policy carry the workbook as the projection of a merge run freezes it, so a Hub has read this form before it takes the pack.
  const { command_catalog, command_identities, ...fields } = base.fields, contents = { model: workbook.model, plan_set: [{ item: base.item, fields, plan: base.data, command_catalog, command_identities }] };
  const files: Array<[URL, string]> = [];
  for (const check of ['workbook_verified', 'dispatch_policy']) for (const polarity of ['positive', 'negative']) {
    const sample = read(polarity, check);
    sample.subject.generation = generation;
    const carried = check === 'dispatch_policy' ? { contents: repacked(sample.subject.workbook.contents, contents), sha256: workbook.sha256 } : workbook;
    sample.subject.workbook = polarity === 'positive' ? carried : { ...carried, sha256: 'f'.repeat(64) };
    files.push([samplePath(polarity, check), `${JSON.stringify(sample, null, 2)}\n`]);
  }
  for (const polarity of ['positive', 'negative']) {
    const sample = read(polarity, 'scenario_fidelity'), { fidelity, ...plan } = sample.subject.data;
    const brief = fidelityBrief(sample.subject.item, sample.subject.recomposition.record, plan);
    if (brief === null) throw new Error('invalid audit sample');
    fidelity.brief_sha256 = brief.brief_sha256;
    files.push([samplePath(polarity, 'scenario_fidelity'), `${JSON.stringify(sample, null, 2)}\n`]);
  }
  files.push([GOLDEN_WORKBOOK, `${JSON.stringify({ generator: GENERATOR, sha256: sha256(generateWorkbook(generationFixture())) }, null, 2)}\n`]);
  return files;
}

const current = (location: URL): string | null => { try { return readFileSync(location, 'utf8'); } catch { return null; } };
const nameOf = (location: URL): string => location.pathname.slice(location.pathname.indexOf('/case-compile/') + '/case-compile/'.length);

if (process.argv[1] !== undefined && process.argv[1].endsWith('refresh-workbook-samples.ts')) {
  const mode = process.argv[2];
  if (mode !== '--write' && mode !== '--check') throw new Error('usage: refresh-workbook-samples.ts --write | --check');
  const stale = derivedFiles().filter(([location, text]) => current(location) !== text);
  if (mode === '--write') {
    for (const [location, text] of stale) writeFileSync(location, text);
    console.log(`${stale.length} of the files that follow the version rewritten for ${GENERATOR}`);
  } else if (stale.length > 0) {
    console.error(`not written for ${GENERATOR}: ${stale.map(([location]) => nameOf(location)).join(', ')}`);
    process.exit(1);
  } else console.log(`the files that follow the version are written for ${GENERATOR}`);
}
