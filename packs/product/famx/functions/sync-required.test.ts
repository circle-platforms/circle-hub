// Builds the Hub requires of the sync plan (the reserved plan option required_builds: the build a run asked for on demand, and the bases
// that listed aliases rest on). On any read page of the lines asked for, mainline or opted-in, an entry whose build name or whose device
// display spelling (the pack's naming declaration: every `_` becomes `.`) equals a required name exactly is listed as a build of its own
// tree, released or not, newest or not, with its sources, its base and its device spelling as an alias. A required name no read page lists
// adds nothing and is reported in the note. Equality is exact: no case folding, no partial separator handling, no prefixes. All names
// and pages here are synthetic (platform zx-u, lines 10.8 and 10.9); addresses are in 192.0.2.0/24.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SyncPlanOutput } from '../../../../contracts/src/product.ts';
import { html, latin1 } from '../testing/test-support.ts';
import { INDEX_ID } from './sources.ts';
import { planBuilds } from './sync.ts';

type Read = { ok: boolean; media_type: string | null; parser: string | null; model: unknown; reason: string | null };
type Output = ReturnType<typeof planBuilds>;
const HTML_TYPE = 'text/html; charset=ISO-8859-1';

/** The synthetic index: one link to each of the given listing pages. */
const indexOf = (...pages: string[]) =>
  html(latin1(`<html><body>${pages.map((name) => `<A HREF=http://192.0.2.10/builds/${name}.html>${name} builds</A><BR>`).join('')}</body></html>`));

const treeOf = (name: string): string[] => [`/builds/command_tree-${name}.xml`];
const links = (hrefs: string[]): string => hrefs.map((href) => `<A href=${href}>http://192.0.2.10${href}</A>`).join('<BR>');

/** One red released entry of a listing page, with the links the page states and the build it is based on, when it is based on one. */
const released = (name: string, built: string, date: string, hrefs: string[], basedOn = ''): string =>
  `<font color=red>${name} (build on  ${built} ):${basedOn === '' ? '' : ` based on ${basedOn}`} Released on ${date} </font> </br> <BLOCKQUOTE> ${links(hrefs)}<BR></BLOCKQUOTE>`;

/** One unreleased entry (no red font, no release date), with the links the page states and the build it is based on, when it is based on one. */
const unreleased = (name: string, built: string, hrefs: string[], basedOn = ''): string =>
  `${name} (build on  ${built} )${basedOn === '' ? '' : `: based on ${basedOn}`} </br> <BLOCKQUOTE> ${links(hrefs)}<BR></BLOCKQUOTE>`;

const page = (body: string): Read => ({ ok: true, media_type: HTML_TYPE, parser: 'html@1', model: html(latin1(`<html><body>${body}</body></html>`)), reason: null });

/** Runs the plan the way the knowledge sync does: answer what it asks for, until it is done. */
function runSync(index: unknown, pages: Record<string, string>, options: Record<string, unknown>): Output {
  const read: Record<string, Read> = { [INDEX_ID]: { ok: true, media_type: HTML_TYPE, parser: 'html@1', model: index, reason: null } };
  for (let round = 1; round <= 4; round++) {
    const output = planBuilds({ round, options, read, known: [] });
    assert.ok(SyncPlanOutput.safeParse(output).success, `round ${round}: ${JSON.stringify(SyncPlanOutput.safeParse(output).error?.issues.slice(0, 3))}`);
    if (output.done) return output;
    for (const id of output.fetch) {
      const body = pages[id.slice('buildsite:listing:'.length)];
      read[id] = body === undefined ? { ok: false, media_type: null, parser: null, model: null, reason: 'HTTP 404' } : page(body);
    }
  }
  assert.fail('the plan did not finish in 4 rounds');
}

const namesOf = (output: Output): string[] => output.builds.map((build) => build.name);
/** The builds of an output but the given names: what a requirement must leave as it was. */
const without = (output: Output, names: string[]): Output['builds'] => output.builds.filter((build) => !names.includes(build.name));

// ---------------------------------------------------------------- opted-in pages

/** Two opted-in platform pages, one per line, each with a released build, the newest unreleased build and an older unreleased one. */
const PLATFORM_INDEX = indexOf('rel_famx_zx_u_10_8', 'rel_famx_zx_u_10_9');
const PLATFORM_PAGES = {
  rel_famx_zx_u_10_8: [
    released('Beta_FAMX-ZX-U_10_8_0_901', '2026-09-28 10:00:00', '2026-10-01', treeOf('Beta_FAMX-ZX-U_10_8_0_901')).trim(),
    unreleased('Beta_FAMX-ZX-U_10_8_0_902', '2026-10-25 10:00:00', treeOf('Beta_FAMX-ZX-U_10_8_0_902')).trim(),
    unreleased('Beta_FAMX-ZX-U_10_8_0_903', '2026-10-20 09:00:00', treeOf('Beta_FAMX-ZX-U_10_8_0_903')).trim(),
  ].join('\n'),
  rel_famx_zx_u_10_9: [
    released('Beta_FAMX-ZX-U_10_9_0_801', '2026-10-28 10:00:00', '2026-11-01', treeOf('Beta_FAMX-ZX-U_10_9_0_801')).trim(),
    unreleased('Beta_FAMX-ZX-U_10_9_0_802', '2026-11-10 10:00:00', treeOf('Beta_FAMX-ZX-U_10_9_0_802')).trim(),
    unreleased('Beta_FAMX-ZX-U_10_9_0_803', '2026-11-05 09:00:00', treeOf('Beta_FAMX-ZX-U_10_9_0_803')).trim(),
  ].join('\n'),
};
const INCLUDE = { include: ['rel_famx_zx_u_*'] };
/** Neither released nor the newest of its line: no other rule lists it. */
const OLDER = 'Beta_FAMX-ZX-U_10_8_0_903';
const OLDER_ON_DEVICE = 'Beta.FAMX-ZX-U.10.8.0.903';
const OLDER_OF_NEXT_LINE = 'Beta_FAMX-ZX-U_10_9_0_803';

describe('a required build of an opted-in page is listed with its sources and its device spelling, released or not, newest or not', () => {
  const plain = runSync(PLATFORM_INDEX, PLATFORM_PAGES, INCLUDE);
  const byName = runSync(PLATFORM_INDEX, PLATFORM_PAGES, { ...INCLUDE, required_builds: [OLDER] });
  const bySpelling = runSync(PLATFORM_INDEX, PLATFORM_PAGES, { ...INCLUDE, required_builds: [OLDER_ON_DEVICE] });

  it('does not list the older unreleased build, nor its device spelling, when nothing requires it', () => {
    assert.ok(!namesOf(plain).includes(OLDER) && !namesOf(plain).includes(OLDER_ON_DEVICE), namesOf(plain).join(','));
    assert.ok(!(plain.note ?? '').includes('要求'));
  });

  it('lists it with the command tree its page declares when its page name is required', () => {
    const row = byName.builds.find((build) => build.name === OLDER);
    assert.deepEqual(row, {
      name: OLDER,
      family: 'FAMX',
      line: '10.8',
      base: OLDER,
      platform: 'zx-u',
      built_at: '2026-10-20T09:00:00Z',
      released_at: null,
      sources: { tree: `buildsite:file:/builds/command_tree-${OLDER}.xml` },
    });
  });

  it('lists its device spelling as a name-only alias of it', () => {
    const alias = byName.builds.find((build) => build.name === OLDER_ON_DEVICE);
    assert.deepEqual(alias, {
      name: OLDER_ON_DEVICE,
      family: 'FAMX',
      line: '10.8',
      base: OLDER,
      platform: 'zx-u',
      built_at: '2026-10-20T09:00:00Z',
      released_at: null,
      sources: {},
    });
  });

  it('lists the same builds when the device spelling is what is required', () => {
    assert.ok(namesOf(bySpelling).includes(OLDER) && namesOf(bySpelling).includes(OLDER_ON_DEVICE), namesOf(bySpelling).join(','));
    assert.deepEqual(bySpelling.builds, byName.builds);
  });

  it('leaves every other build as the plan listed it without the requirement', () => {
    assert.deepEqual(without(byName, [OLDER, OLDER_ON_DEVICE]), plain.builds);
    assert.deepEqual(without(bySpelling, [OLDER, OLDER_ON_DEVICE]), plain.builds);
  });

  it('lists a build the other rules already list once, as before, whichever of its two spellings is required', () => {
    for (const name of ['Beta_FAMX-ZX-U_10_8_0_901', 'Beta.FAMX-ZX-U.10.8.0.901', 'Beta_FAMX-ZX-U_10_8_0_902', 'Beta.FAMX-ZX-U.10.8.0.902']) {
      assert.deepEqual(runSync(PLATFORM_INDEX, PLATFORM_PAGES, { ...INCLUDE, required_builds: [name] }).builds, plain.builds, name);
    }
  });

  it('ignores what is not a list of strings, and the entries of a list that are not strings', () => {
    assert.deepEqual(runSync(PLATFORM_INDEX, PLATFORM_PAGES, { ...INCLUDE, required_builds: OLDER }).builds, plain.builds);
    assert.deepEqual(runSync(PLATFORM_INDEX, PLATFORM_PAGES, { ...INCLUDE, required_builds: { name: OLDER } }).builds, plain.builds);
    const mixed = runSync(PLATFORM_INDEX, PLATFORM_PAGES, { ...INCLUDE, required_builds: [7, null, { name: OLDER }, OLDER] });
    assert.ok(namesOf(mixed).includes(OLDER), namesOf(mixed).join(','));
    assert.deepEqual(mixed.builds, byName.builds);
  });
});

describe('a required name no read page lists adds nothing', () => {
  const plain = runSync(PLATFORM_INDEX, PLATFORM_PAGES, INCLUDE);

  it('lists nothing more and says in the note which names the read pages do not have', () => {
    const absent = 'Beta_FAMX-ZX-U_10_8_0_977';
    const output = runSync(PLATFORM_INDEX, PLATFORM_PAGES, { ...INCLUDE, required_builds: [absent, 'Beta.FAMX-ZX-U.10.8.0.977'] });
    assert.deepEqual(output.builds, plain.builds);
    assert.match(output.note ?? '', /Hub 要求列出的构建 Beta_FAMX-ZX-U_10_8_0_977、Beta\.FAMX-ZX-U\.10\.8\.0\.977 在已读到的页面里没有/);
  });

  it('does not report a required name a page lists', () => {
    const output = runSync(PLATFORM_INDEX, PLATFORM_PAGES, { ...INCLUDE, required_builds: [OLDER] });
    assert.ok(!(output.note ?? '').includes('在已读到的页面里没有'), output.note);
  });

  it('is exact: a case-folded or partly converted spelling of a listed build requires nothing', () => {
    for (const spelling of ['BETA_FAMX-ZX-U_10_8_0_903', 'beta.famx-zx-u.10.8.0.903', 'Beta_FAMX-ZX-U.10.8.0.903', 'Beta.FAMX-ZX-U_10_8_0_903', 'Beta_FAMX-ZX-U_10_8_0', 'Beta.FAMX-ZX-U.10.8.0']) {
      const output = runSync(PLATFORM_INDEX, PLATFORM_PAGES, { ...INCLUDE, required_builds: [spelling] });
      assert.deepEqual(output.builds, plain.builds, spelling);
      assert.match(output.note ?? '', /在已读到的页面里没有/, spelling);
    }
  });

  it('adds nothing for a page that is not read either: a platform page no include pattern opts in', () => {
    const output = runSync(PLATFORM_INDEX, PLATFORM_PAGES, { required_builds: [OLDER, OLDER_ON_DEVICE] });
    assert.deepEqual(output.builds, []);
    assert.match(output.note ?? '', /在已读到的页面里没有/);
  });
});

describe('a required name of a line outside the lines asked for adds nothing', () => {
  const lines = { ...INCLUDE, lines: ['10.8'] };
  const plain = runSync(PLATFORM_INDEX, PLATFORM_PAGES, lines);

  it('lists nothing of the other line, by either spelling', () => {
    for (const name of [OLDER_OF_NEXT_LINE, 'Beta.FAMX-ZX-U.10.9.0.803']) {
      const output = runSync(PLATFORM_INDEX, PLATFORM_PAGES, { ...lines, required_builds: [name] });
      assert.deepEqual(output.builds, plain.builds, name);
      assert.ok(namesOf(output).every((built) => !built.includes('_10_9_') && !built.includes('.10.9.')), namesOf(output).join(','));
    }
  });

  it('lists a required build of a line asked for, and lists the other line\'s build once its line is asked for as well', () => {
    assert.ok(namesOf(runSync(PLATFORM_INDEX, PLATFORM_PAGES, { ...lines, required_builds: [OLDER] })).includes(OLDER));
    const both = runSync(PLATFORM_INDEX, PLATFORM_PAGES, { ...INCLUDE, lines: ['10.8', '10.9'], required_builds: [OLDER_OF_NEXT_LINE] });
    assert.ok(namesOf(both).includes(OLDER_OF_NEXT_LINE) && namesOf(both).includes('Beta.FAMX-ZX-U.10.9.0.803'), namesOf(both).join(','));
  });
});

// ---------------------------------------------------------------- mainline pages

/** A mainline FAMX page (a released build, an older unreleased one, the newest) and a mainline FAMY page whose builds are based on them. */
const MAINLINE_INDEX = indexOf('rel_famx_10_8', 'rel_famy_10_8');
const MAINLINE_PAGES = {
  rel_famx_10_8: [
    released('Rel_FAMX_10_8_0_921', '2026-09-30 10:00:00', '2026-10-01', treeOf('Rel_FAMX_10_8_0_921')).trim(),
    unreleased('Rel_FAMX_10_8_0_922', '2026-10-10 10:00:00', treeOf('Rel_FAMX_10_8_0_922')).trim(),
    unreleased('Rel_FAMX_10_8_0_923', '2026-10-20 10:00:00', treeOf('Rel_FAMX_10_8_0_923')).trim(),
  ].join('\n'),
  rel_famy_10_8: [
    unreleased('Rel_FAMY_10_8_0_941', '2026-10-12 10:00:00', [], 'Rel_FAMX_10_8_0_922').trim(),
    released('Rel_FAMY_10_8_0_942', '2026-10-22 10:00:00', '2026-10-23', [], 'Rel_FAMX_10_8_0_923').trim(),
  ].join('\n'),
};
const MIDDLE = 'Rel_FAMX_10_8_0_922';
const MIDDLE_ON_DEVICE = 'Rel.FAMX.10.8.0.922';
const ALIAS = 'Rel_FAMY_10_8_0_941';

describe('a required build of a mainline page is listed as a build of its own tree, where the page alone lists it by name only', () => {
  const plain = runSync(MAINLINE_INDEX, MAINLINE_PAGES, {});
  const byName = runSync(MAINLINE_INDEX, MAINLINE_PAGES, { required_builds: [MIDDLE] });
  const bySpelling = runSync(MAINLINE_INDEX, MAINLINE_PAGES, { required_builds: [MIDDLE_ON_DEVICE] });
  const row = (output: Output, name: string) => output.builds.find((build) => build.name === name);

  it('lists the build that is neither released nor the newest by name only, and without a device spelling, when nothing requires it', () => {
    assert.deepEqual([row(plain, MIDDLE)?.base, row(plain, MIDDLE)?.released_at, row(plain, MIDDLE)?.sources], [MIDDLE, null, {}]);
    assert.equal(row(plain, MIDDLE_ON_DEVICE), undefined);
  });

  it('lists it with the command tree its page declares, and its device spelling as an alias, when it is required by its name', () => {
    assert.deepEqual([row(byName, MIDDLE)?.base, row(byName, MIDDLE)?.released_at, row(byName, MIDDLE)?.sources], [
      MIDDLE, null, { tree: `buildsite:file:/builds/command_tree-${MIDDLE}.xml` },
    ]);
    assert.deepEqual([row(byName, MIDDLE_ON_DEVICE)?.base, row(byName, MIDDLE_ON_DEVICE)?.sources, row(byName, MIDDLE_ON_DEVICE)?.line], [MIDDLE, {}, '10.8']);
  });

  it('lists the same builds when it is required by its device spelling', () => {
    assert.deepEqual([row(bySpelling, MIDDLE)?.sources.tree, row(bySpelling, MIDDLE_ON_DEVICE)?.base], [`buildsite:file:/builds/command_tree-${MIDDLE}.xml`, MIDDLE]);
    assert.deepEqual(bySpelling.builds, byName.builds);
  });

  it('leaves every other build as the plan listed it without the requirement', () => {
    assert.deepEqual(without(byName, [MIDDLE, MIDDLE_ON_DEVICE]), without(plain, [MIDDLE, MIDDLE_ON_DEVICE]));
  });
});

describe('a required build that is an alias gets its base as before', () => {
  const plain = runSync(MAINLINE_INDEX, MAINLINE_PAGES, {});
  const output = runSync(MAINLINE_INDEX, MAINLINE_PAGES, { required_builds: [ALIAS] });
  const row = (name: string) => output.builds.find((build) => build.name === name);

  it('lists the alias with the build it is based on as its base and no sources of its own', () => {
    assert.deepEqual([row(ALIAS)?.family, row(ALIAS)?.base, row(ALIAS)?.released_at, row(ALIAS)?.sources], ['FAMY', MIDDLE, null, {}]);
  });

  it('lists that base as a build of its own tree with its device spelling, though no other rule lists it', () => {
    assert.deepEqual([row(MIDDLE)?.base, row(MIDDLE)?.sources], [MIDDLE, { tree: `buildsite:file:/builds/command_tree-${MIDDLE}.xml` }]);
    assert.equal(row(MIDDLE_ON_DEVICE)?.base, MIDDLE);
    assert.deepEqual([plain.builds.find((build) => build.name === MIDDLE)?.sources, plain.builds.find((build) => build.name === MIDDLE_ON_DEVICE)], [{}, undefined]);
  });

  it('leaves every other build as the plan listed it without the requirement', () => {
    assert.deepEqual(without(output, [MIDDLE, MIDDLE_ON_DEVICE]), without(plain, [MIDDLE, MIDDLE_ON_DEVICE]));
  });
});
