// One file with several packs: what a person hands to `circle-hub pack publish` or to the console's upload form when the compile
// pack comes with the packs it needs. This is the only place in the story tests that knows what such a file looks like and
// how it is handed over: today a folder that holds one pack folder per pack (the console takes the same folder as a zip), and
// two doors, the command line and the console page. When the format of the file or the way to hand it over changes, change
// writeBundle and loadBundle here and nothing else.
//
// The packs are synthetic and mirror the structure of the real compile pack: a workflow (the compile pack) that embeds a
// module of a skill pack (as case-compile embeds its skills) and takes the results of another workflow (a test environment
// pack) as one of its inputs (as it takes the results of its sub-workflows). The folders are named so that their order in the
// file is the reverse of the order the packs have to be loaded in: the Hub, not the file, puts the needed packs first.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writePack, type PackDescription } from '../../../../hub/runs/packs/testing/builder.ts';
import type { TestUser } from '../../../../hub/server/testing-real.ts';
import { flowDescription } from './packs.ts';
import { loadThroughConsole, visibleLines, type World } from './world.ts';

export type BundleRole = 'compile' | 'bed' | 'skill';

export interface BundlePack {
  role: BundleRole;
  id: string;
  version: string;
  /** The pack folder inside the file. */
  dir: string;
}

export interface Bundle {
  /** The file: a folder with one folder per pack. */
  dir: string;
  version: string;
  /** Every pack the compile pack needs and the compile pack itself, whether or not the file holds it. */
  ids: Record<BundleRole, string>;
  /** The packs the file holds. */
  packs: BundlePack[];
}

export interface BundleOptions {
  /** The file's folder name below the root (default: one per tag), so that one tag can make several files with the same pack ids. */
  folder?: string;
  /** Packs the compile pack needs but the file does not hold. */
  leaveOut?: BundleRole[];
  /** A file that the manifest of this pack lists and the folder lacks. */
  incomplete?: { role: BundleRole; file: string };
}

const MODULE = 'helper';
const MODULE_CODE = 'export function greet(): string {\n  return "ok";\n}\n';
/** Folder names in the file: the compile pack sorts first, the pack it needs last. */
const FOLDER: Record<BundleRole, string> = { compile: 'a-compile', bed: 'b-environment', skill: 'c-skill' };

/** What a pack id may be (contracts/src/common.ts): a test that makes a longer one would be refused for that, not for what it tests. */
const PACK_ID = /^[a-z][a-z0-9-]{1,40}$/;

export function bundleIds(tag: string): Record<BundleRole, string> {
  const ids = { compile: `sb-compile-${tag}`, bed: `sb-environment-${tag}`, skill: `sb-skill-${tag}` };
  for (const id of Object.values(ids)) {
    if (!PACK_ID.test(id)) throw new Error(`the tag ${tag} makes the pack id ${id}, which is no pack id: use a shorter tag`);
  }
  return ids;
}

function skillDescription(id: string, version: string): PackDescription {
  return {
    id,
    version,
    kind: 'skill',
    title: '合成技能包',
    description: '故事测试用的合成通用技能',
    files: {
      'SKILL.md': '# 合成技能\n\n仅用于测试。\n',
      'skill.json': { schema: 'skill@1', parsers: [], modules: [{ id: MODULE, title: MODULE, family: 'synthetic' }] },
      [`functions/modules/${MODULE}/index.ts`]: MODULE_CODE,
    },
  };
}

function compileDescription(ids: Record<BundleRole, string>, version: string): PackDescription {
  const description = flowDescription({ id: ids.compile, version, title: '合成编译包' });
  const workflow = structuredClone(description.files['workflow.json']) as { inputs: Array<Record<string, unknown>> };
  workflow.inputs.push({
    slot: 'environment',
    role: 'expected',
    description: '测试环境工作流的运行结果',
    accepts: ['application/json'],
    required: false,
    many: false,
    from_runs: { pack: ids.bed },
  });
  description.files['workflow.json'] = workflow;
  description.files[`functions/generated/skills/${ids.skill}/${MODULE}/index.ts`] = MODULE_CODE;
  return description;
}

/** Writes the file for the packs a compile needs: `tag` keeps the pack ids of one case apart from another's. */
export async function writeBundle(root: string, tag: string, options: BundleOptions = {}): Promise<Bundle> {
  const version = '1.0.0';
  const ids = bundleIds(tag);
  const dir = join(root, options.folder ?? `bundle-${tag}`);
  await mkdir(dir, { recursive: true });
  const descriptions: Record<BundleRole, PackDescription> = {
    compile: compileDescription(ids, version),
    bed: flowDescription({ id: ids.bed, version, title: '合成测试环境包' }),
    skill: skillDescription(ids.skill, version),
  };
  const packs: BundlePack[] = [];
  for (const role of ['compile', 'bed', 'skill'] as const) {
    if (options.leaveOut?.includes(role)) continue;
    const folder = join(dir, FOLDER[role]);
    await writePack(folder, descriptions[role]);
    if (role === 'compile') {
      const manifest = JSON.parse(await readFile(join(folder, 'pack.json'), 'utf8')) as Record<string, unknown>;
      manifest.embeds = [{ pack: ids.skill, version, module: MODULE }];
      await writeFile(join(folder, 'pack.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    }
    if (options.incomplete?.role === role) await rm(join(folder, options.incomplete.file));
    packs.push({ role, id: ids[role], version, dir: folder });
  }
  return { dir, version, ids, packs };
}

/** What a person reads after handing the file over, and which door they used. */
export interface BundleLoad {
  via: 'command' | 'console';
  /** Everything the command printed, or everything the pages said, one line at a time. */
  lines: string[];
  text: string;
  /** The command's exit code; null on the console. */
  code: number | null;
  /** Whether the check let the file through to a 发布 step that was then taken (console only). */
  offeredPublish: boolean;
}

const asLoad = (via: BundleLoad['via'], lines: string[], code: number | null, offeredPublish: boolean): BundleLoad => ({ via, lines, text: lines.join('\n'), code, offeredPublish });

/** Hands the file over on the command line: `circle-hub pack publish <file>`. */
export async function loadBundleOnCommandLine(world: World, as: TestUser, bundle: Bundle): Promise<BundleLoad> {
  const cli = await world.cli(as, ['pack', 'publish', bundle.dir]);
  return asLoad('command', cli.text.split('\n').map((line) => line.trim()).filter((line) => line !== ''), cli.code, false);
}

/** Hands the file over on the console: upload it on the 发布 page, and press 发布 when the check offers it. */
export async function loadBundleOnConsole(world: World, as: TestUser, bundle: Bundle): Promise<BundleLoad> {
  const { checked, published } = await loadThroughConsole(await world.console(as), bundle.dir);
  return asLoad('console', [checked, ...(published === null ? [] : [published])].flatMap((page) => visibleLines(page.body)), null, published !== null);
}

export const loadBundle = (world: World, as: TestUser, bundle: Bundle, via: BundleLoad['via']): Promise<BundleLoad> =>
  via === 'command' ? loadBundleOnCommandLine(world, as, bundle) : loadBundleOnConsole(world, as, bundle);
