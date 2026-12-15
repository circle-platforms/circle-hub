// A bound impact view must be limited to the command catalogue (catalog=commands@1, decision 11). A view with no catalogue, or with another one, is refused at projection,
// not merely hinted. A view with catalog=commands@1 projects as before. The catalog field is checked as name@major.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { projectItems } from './test-support.ts';
import { buildImpact, SOURCE } from './test-support.ts';

const input = (model: unknown): unknown => ({ slot: 'impact', external: null, sha256: SOURCE, media_type: 'application/json', parser: 'json@1', model, meta: null });
const tryProject = (view: { [key: string]: unknown }) => projectItems({ inputs: [input(view)], parameters: {}, context: {} }) as { groups?: Array<{ kind: string }>; error?: { code: string; message: string; fix: string } };

describe("the catalog a view is bound to", () => {
  it("a view with no catalog field is refused by the projection, and the refusal names the correction", () => {
    const out = tryProject(buildImpact([], { catalog: null }));
    assert.equal(out.error?.code, 'maintenance-sweep.catalog');
    assert.match(out.error?.message ?? '', /catalog=commands@1/);
    assert.match(out.error?.fix ?? '', /catalog=commands@1/);
  });

  it("a view that names another catalog is refused by the projection", () => {
    const out = tryProject(buildImpact([], { catalog: 'behaviour@1' }));
    assert.equal(out.error?.code, 'maintenance-sweep.catalog');
    assert.match(out.error?.message ?? '', /commands@1/);
  });

  it("a view with catalog=commands@1 projects as usual and has no catalog-hint", () => {
    const out = tryProject(buildImpact([], { catalog: 'commands@1' }));
    assert.equal(out.error, undefined, JSON.stringify(out.error));
    assert.equal((out.groups ?? []).some((group) => group.kind === 'catalog-hint'), false, JSON.stringify(out.groups));
  });

  it("a catalog field that is not a catalog name is refused as a bad view", () => {
    const out = tryProject(buildImpact([], { catalog: 'not a catalog' }));
    assert.equal(out.error?.code, 'maintenance-sweep.not_a_view');
    assert.match(out.error?.message ?? '', /目录/);
  });
});
