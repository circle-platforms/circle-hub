// Built-in skills are available to authenticated callers from the files shipped with the Hub.
import { readFileSync } from 'node:fs';
import { PackManifest } from '../../contracts/src/pack.ts';
import type { PackSummary } from '../../contracts/src/run.ts';
import { PACK_ENGLISH, PackEnglish } from '../../contracts/src/sentences.ts';
import { canonicalBytes, sha256Hex } from '../records/api.ts';
import { learnEnglish } from './english/catalogue.ts';

export interface BundledSkillFile {
  pack: string;
  path: string;
  sha256: string;
  text: string;
}

export interface BundledSkill {
  summary: PackSummary;
  readFile: (path?: string) => BundledSkillFile | null;
}

function loadBundledSkill(skillDirectory: URL): BundledSkill {
  const manifest = PackManifest.parse(JSON.parse(readFileSync(new URL('pack.json', skillDirectory), 'utf8')));
  const files = new Map(
    manifest.files.map(({ path, sha256, size }) => {
      const bytes = readFileSync(new URL(path, skillDirectory));
      if (bytes.length !== size || sha256Hex(bytes) !== sha256) {
        throw new Error(`Bundled skill file failed verification: ${path}`);
      }
      return [path, { path, sha256, text: bytes.toString('utf8') }];
    }),
  );

  const english = files.get(PACK_ENGLISH);
  if (english !== undefined) learnEnglish(manifest.id, PackEnglish.parse(JSON.parse(english.text)).sentences);

  const summary: PackSummary = {
    id: manifest.id,
    pack: `${manifest.id}@${manifest.version}`,
    version: manifest.version,
    kind: manifest.kind,
    title: manifest.title,
    description: manifest.description,
    digest: sha256Hex(canonicalBytes(manifest)),
    products: [],
    inputs: [],
    parameters: [],
    requirements: [],
    ...(manifest.engines !== undefined ? { engines: structuredClone(manifest.engines) } : {}),
  };

  return {
    summary,
    readFile: (path = 'SKILL.md') => {
      const file = files.get(path);
      return file ? { pack: summary.pack, ...file } : null;
    },
  };
}

// Keep explicit package literals so core-names-no-pack verifies every bundled pack against .github/checks/exceptions.json.
const docBundle = loadBundledSkill(new URL('../../packs/skill/hub-doc/', import.meta.url));
export const observabilityBundle = loadBundledSkill(new URL('../../packs/skill/hub-observability/', import.meta.url));
const messageWritingBundle = loadBundledSkill(new URL('../../packs/skill/write-agent-messages/', import.meta.url));

export const BUNDLED_SKILLS: readonly BundledSkill[] = [docBundle, observabilityBundle, messageWritingBundle];
export const BUNDLED_SKILL_SUMMARIES: readonly PackSummary[] = BUNDLED_SKILLS.map((bundle) => bundle.summary);

export function findBundledSkill(packRef: string): BundledSkill | null {
  return BUNDLED_SKILLS.find((bundle) => bundle.summary.id === packRef || bundle.summary.pack === packRef) ?? null;
}

export function isBundledSkillId(packId: string): boolean {
  return BUNDLED_SKILLS.some((bundle) => bundle.summary.id === packId);
}
