// Acceptance test 33: T1-1 Knowledge QA (知识问答)
// - Precondition: Knowledge root for line L is synced.
// - Step 1: Circle calls get_nodes to read command and manual nodes of line L.
// - Step 2: Circle quotes verbatim command text / tree reference in its answer; calls resolve_reference to verify.
// - Step 3: Counter-example 1: quote tampered by a single character / unknown command -> resolution: 'unresolved'.
// - Step 4: Counter-example 2: reference from another product line's root -> rejected / unresolved.
// Then what a client asks of the public space without a run, in the shapes of a session recorded on 2026-12-02: several paths of a
// version line in one call, a search kept to a version, a command looked up with the root that a search gives. Nothing that was not
// read is told as absent.
//
// Synthetic fixtures only: product FAMX/FAMY (two-name) and lumen-api (one-name).
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { DOCUMENTS } from '../fixtures/agile/index.ts';
import { openBed, type Bed } from './support/hub.ts';
import type { Knowledge } from '../../hub/knowledge/api.ts';
import type { Answer, McpClient, Outputs } from './support/mcp.ts';

let postgres: TemporaryPostgres;
let bed: Bed;
let client: McpClient;
let adminClient: McpClient;

before(async () => {
  postgres = await startPostgres();
  // This scenario keeps originals administrator-only; a readable product tree grants no original bytes.
  bed = await openBed({ postgres, plm: false });
  client = await bed.connect(bed.reviewer, 'session-knowledge-qa');
  adminClient = await bed.connect(bed.hub.admin, 'session-admin');
});

after(async () => {
  await adminClient?.close().catch(() => undefined);
  await client?.close().catch(() => undefined);
  await bed?.close().catch(() => undefined);
  await postgres?.stop().catch(() => undefined);
});

describe("T1-1 end-to-end acceptance of a knowledge question", () => {
  it('reads command nodes via get_nodes and resolves verbatim citations in standalone root mode without a run', async () => {
    const sync = bed.syncs.two;
    assert.ok(sync && sync.builds.length > 0, 'two-name product is synced');
    const produced = sync.builds.find((b) => b.outcome === 'produced' && b.root !== null);
    assert.ok(produced?.root, 'has a produced root on line L');
    const rootL = produced.root;

    // 1. Circle calls get_nodes to read commands and manual sections on line L
    const nodesAnswer = await client.call('get_nodes', {
      root: rootL,
      paths: ['/commands'],
      depth: 2,
    });
    assert.equal(nodesAnswer.isError, false, nodesAnswer.text);
    const nodes = nodesAnswer.out.nodes as Array<{
      path: string;
      name: string;
      reference: string;
      entries: Array<{ statement: string; reference: string; kind: string; data?: { words?: string[] } }>;
    }>;
    assert.ok(nodes.length > 0, 'returned nodes from knowledge root');

    // Find a command entry with words
    const commandNode = nodes.find((n) => n.entries?.some((e) => Array.isArray(e.data?.words) && e.data.words.length > 0));
    assert.ok(commandNode, 'found a command node with entries');
    const entry = commandNode.entries[0];
    const commandWords = (entry.data?.words ?? ['show', 'health']).join(' ');

    // 2. Root mode: Command literal resolves to /commands node
    const resolveCmd = await client.call('resolve_reference', {
      root: rootL,
      text: commandWords,
      expect: 'command',
    });
    assert.equal(resolveCmd.isError, false, resolveCmd.text);
    assert.equal(resolveCmd.out.call_result, 'ok');
    assert.equal(resolveCmd.out.resolution, 'resolved', 'command literal resolves to node');
    assert.ok(resolveCmd.out.references.length > 0);
    assert.ok(resolveCmd.out.references.some((r: any) => r.reference.startsWith(`tree:${rootL}/commands/`)));

    // Second root has manual documents (endpoints-2.1.0.md)
    const secondSync = bed.syncs.one;
    assert.ok(secondSync && secondSync.builds.length > 0, 'second product is synced');
    const secondRoot = secondSync.builds.find((b) => b.root !== null)?.root;
    assert.ok(secondRoot && secondRoot !== rootL, 'second product has distinct root');

    // 3. Root mode: Manual quotation resolves to src: fragment
    const manualQuote = '列出池，按名称排序。';
    const resolveManual = await adminClient.call('resolve_reference', {
      root: secondRoot,
      text: manualQuote,
      expect: 'quotation',
    });
    assert.equal(resolveManual.isError, false, resolveManual.text);
    assert.equal(resolveManual.out.call_result, 'ok');
    assert.equal(resolveManual.out.resolution, 'resolved', 'manual quotation resolves to src: fragment');
    assert.ok(resolveManual.out.references.some((r: any) => r.reference.startsWith('src:')));

    // 4. Counter-example 1: Single character alteration fails resolution
    const tamperedQuote = '列出池，按名称排序！';
    const resolveTampered = await adminClient.call('resolve_reference', {
      root: secondRoot,
      text: tamperedQuote,
      expect: 'quotation',
    });
    assert.equal(resolveTampered.isError, false);
    assert.equal(resolveTampered.out.call_result, 'ok');
    assert.equal(resolveTampered.out.resolution, 'unresolved', 'single character alteration fails resolution');

    // 5. Counter-example 2: Words from another version line's root are not found
    const resolveAlienWords = await adminClient.call('resolve_reference', {
      root: rootL,
      text: manualQuote,
      expect: 'quotation',
    });
    assert.equal(resolveAlienWords.isError, false);
    assert.equal(resolveAlienWords.out.call_result, 'ok');
    assert.equal(resolveAlienWords.out.resolution, 'unresolved', 'words from another version line root are unresolved');

    const alienReference = `tree:${secondRoot}/commands/alien@${'0'.repeat(64)}`;
    const resolveAlien = await client.call('resolve_reference', {
      root: rootL,
      text: alienReference,
      expect: 'reference',
    });
    assert.equal(resolveAlien.isError, false);
    assert.equal(resolveAlien.out.call_result, 'ok');
    assert.equal(resolveAlien.out.resolution, 'unresolved', 'alien tree root reference is unresolved');

    // 6. rec: reference in root mode is rejected with exit remedy
    const recRef = await client.call('resolve_reference', {
      root: rootL,
      text: `rec:${'a'.repeat(64)}`,
    });
    assert.equal(recRef.isError, true);
    assert.equal(recRef.out.call_result, 'error');
    assert.equal(recRef.out.errors[0].code, 'REFERENCE_UNRESOLVED');
    assert.ok(recRef.out.errors[0].fix?.includes('start_run'), 'fix explains how to open run with start_run');

    // 7. 3 parameter error cases
    // a) Neither run nor root
    const neither = await client.call('resolve_reference', {
      text: commandWords,
    });
    assert.equal(neither.isError, true);
    assert.equal(neither.out.call_result, 'error');
    assert.equal(neither.out.errors[0].code, 'SUBMISSION_SCHEMA_VIOLATION');

    // b) Both run and root
    const both = await client.call('resolve_reference', {
      run: 'run-12345678',
      root: rootL,
      text: commandWords,
    });
    assert.equal(both.isError, true);
    assert.equal(both.out.call_result, 'error');
    assert.equal(both.out.errors[0].code, 'SUBMISSION_SCHEMA_VIOLATION');

    // c) Malformed root
    const malformed = await client.call('resolve_reference', {
      root: 'not-a-sha256-hex',
      text: commandWords,
    });
    assert.equal(malformed.isError, true);
    assert.equal(malformed.out.call_result, 'error');
    assert.equal(malformed.out.errors[0].code, 'SUBMISSION_SCHEMA_VIOLATION');

    // 8. Unavailable root and unreadable source give identical refusal shape to get_nodes
    const unavailableRoot = '0'.repeat(64);
    const getNodesUnavailable = await client.call('get_nodes', {
      root: unavailableRoot,
      paths: ['/'],
    });
    assert.equal(getNodesUnavailable.isError, true);
    assert.equal(getNodesUnavailable.out.call_result, 'error');
    assert.equal(getNodesUnavailable.out.errors[0].code, 'SOURCE_ABSENT');

    const resolveUnavailable = await client.call('resolve_reference', {
      root: unavailableRoot,
      text: commandWords,
    });
    assert.equal(resolveUnavailable.isError, true);
    assert.equal(resolveUnavailable.out.call_result, 'error');
    assert.equal(resolveUnavailable.out.errors[0].code, 'SOURCE_ABSENT');
    assert.equal(resolveUnavailable.out.errors[0].message, getNodesUnavailable.out.errors[0].message);
    assert.equal(resolveUnavailable.out.errors[0].fix, getNodesUnavailable.out.errors[0].fix);

    // Unreadable source artifact outside a run gives identical refusal shape to get_nodes
    const srcRef = resolveManual.out.references[0].reference;
    const getNodesUnauth = await client.call('get_nodes', { reference: srcRef });
    assert.equal(getNodesUnauth.isError, true);
    assert.equal(getNodesUnauth.out.errors[0].code, 'SOURCE_NOT_PERMITTED');

    const resolveUnauth = await client.call('resolve_reference', {
      root: secondRoot,
      text: srcRef,
      expect: 'reference',
    });
    assert.equal(resolveUnauth.isError, true);
    assert.equal(resolveUnauth.out.errors[0].code, 'SOURCE_NOT_PERMITTED');
    assert.equal(resolveUnauth.out.errors[0].message, getNodesUnauth.out.errors[0].message);
    assert.equal(resolveUnauth.out.errors[0].fix, getNodesUnauth.out.errors[0].fix);

    // 9. Run mode continues to pass as before
    const startResult = await client.call('start_run', {
      pack: 'case-location',
      product: 'FAMX',
      inputs: {
        documents: [{ external: `agile:mindmap:${DOCUMENTS.review}` }],
      },
    });
    assert.equal(startResult.isError, false, startResult.text);
    assert.equal(startResult.out.call_result, 'ok');
    const runId = startResult.out.run!.run;
    assert.equal(startResult.out.run!.root, rootL, 'run locked to root L');

    const resolveRunCmd = await client.call('resolve_reference', {
      run: runId,
      text: commandWords,
      expect: 'command',
    });
    assert.equal(resolveRunCmd.isError, false);
    assert.equal(resolveRunCmd.out.call_result, 'ok');
    assert.equal(resolveRunCmd.out.resolution, 'resolved');

    // 10. This workflow loads no catalog, and the root of its run has a command tree: a command that was not looked up says nothing of the tree
    const notLookedUp = await client.call('resolve_reference', { run: runId, text: 'show nosuch', expect: 'command' });
    assert.deepEqual([notLookedUp.out.resolution, notLookedUp.out.command_check], ['unresolved', undefined]);
    assert.doesNotMatch(notLookedUp.text, /has no command tree|not have this command/);
  });
});

describe('what a client reads and searches in the public space without a run', () => {
  type Nodes = Answer<Outputs['get_nodes']>;
  const COMMANDS = ['/commands/show/health', '/commands/widget/fetch', '/commands/relay'], ENDPOINT = '/endpoints/GET/v1/pools';
  const WORDS = '列出池';
  /** The version lines: one with a command tree, two of the other product with its manual. */
  let tree: string, older: string, newer: string, team: string;
  const limits = () => (bed.hub.hub.knowledge as Knowledge).__context.limits;
  const pathsOf = (answer: Nodes): string[] => (answer.out.nodes ?? []).map((node) => node.path);
  /** Every page of a call, each with a cursor of the one before. */
  const pages = async (args: Record<string, unknown>, by = client): Promise<Nodes[]> => {
    const out: Nodes[] = [];
    for (let cursor: string | null | undefined; cursor !== null; ) {
      const page: Nodes = await by.call('get_nodes', { ...args, ...(cursor ? { cursor } : {}) });
      assert.equal(page.isError, false, page.text);
      out.push(page);
      cursor = page.out.next ?? null;
      assert.ok(out.length < 100, 'the pages come to an end');
    }
    return out;
  };

  before(async () => {
    const spaces = bed.hub.hub.knowledge.spaces!;
    const lines = (await spaces.ensure(bed.reviewer.principal, 'team')).body.products.map((line) => line.path);
    assert.equal(lines.length, 3, lines.join());
    [tree, older, newer] = lines as [string, string, string];
    team = (await spaces.current('team'))!.root;
    const built = await spaces.indexRound();
    assert.deepEqual([built.failed, built.refused], [0, 0]);
  });

  it('reads every path of a call, whatever version line it is in and however many pages it takes, and each node once', async () => {
    const paths = [...COMMANDS.map((path) => tree + path), older + ENDPOINT, newer + ENDPOINT, tree + COMMANDS[0]], call = { space: 'team', paths, depth: 3 };
    const alone: string[] = [];
    for (const path of new Set(paths)) alone.push(...pathsOf(await client.call('get_nodes', { ...call, paths: [path] })));
    assert.ok(alone.length > 5);
    const whole = await client.call('get_nodes', call);
    assert.deepEqual(pathsOf(whole).sort(), [...alone].sort());
    assert.deepEqual(whole.out.coverage, { complete: true, examined: alone.length, total: alone.length });
    const { pageNodes } = limits();
    try {
      limits().pageNodes = 2;
      const parts = await pages(call);
      assert.ok(parts.length > 2 && parts.every((part) => pathsOf(part).length <= 2));
      assert.deepEqual(parts.flatMap(pathsOf), pathsOf(whole));
      assert.deepEqual(parts.map((part) => part.out.coverage?.complete), parts.map((_, at) => at === parts.length - 1));
      assert.equal(parts.at(-1)!.out.coverage?.total, alone.length);
    } finally {
      limits().pageNodes = pageNodes;
    }
  });

  it('names a path that is not there, with the level that is missing, and calls no other path absent', async () => {
    const paths = [tree + COMMANDS[0], tree + '/commands/nosuch/word', newer + '/commands/show/health', tree.replace(/[^/]+$/, '9.9') + '/manual'];
    const answer = await client.call('get_nodes', { space: 'team', paths, depth: 0 });
    assert.deepEqual(pathsOf(answer), [paths[0]]);
    assert.equal(answer.out.coverage?.complete, false);
    assert.deepEqual(answer.out.warnings?.map(({ code, path }) => [code, path]), [['SOURCE_ABSENT', '/paths/1'], ['SOURCE_ABSENT', '/paths/2'], ['SOURCE_ABSENT', '/paths/3']]);
    // The other product has no command tree: that is what is missing, and not the command.
    for (const [at, level] of [tree + '/commands/nosuch', newer + '/commands', tree.replace(/[^/]+$/, '9.9')].entries()) assert.ok(answer.out.warnings![at]!.message.includes(`no “${level}”`), answer.out.warnings![at]!.message);
    // A version line that the account may not read is there, by its paths and by a reference.
    const other = await bed.connect(await bed.user('synthetic-reader-of-no-line', []), 'session-no-line');
    for (const asked of [{ space: 'team', paths: paths.slice(0, 2) }, { reference: `tree:${team}${paths[0]}` }]) {
      const denied = await other.call('get_nodes', asked);
      assert.equal(denied.out.errors[0]?.code, 'SOURCE_NOT_PERMITTED', denied.text);
    }
  });

  it('keeps a search to the paths it is given, and says how much there is in all, in each version line and after this page', async () => {
    const all = await client.call('get_nodes', { search: WORDS }), total = all.out.coverage?.total ?? 0, found = all.out.matches ?? [];
    const within = (line: string) => found.filter((hit) => hit.path.startsWith(line + '/')).length;
    assert.ok(within(older) > 0 && within(newer) > 0 && total === found.length, all.text);
    for (const line of [tree, older, newer]) assert.ok(all.out.coverage?.note?.includes(`“${line}” ${within(line)}`), all.out.coverage?.note);
    const kept = await client.call('get_nodes', { search: WORDS, paths: [newer] });
    assert.deepEqual(kept.out.matches?.map((hit) => hit.reference), found.filter((hit) => hit.path.startsWith(newer + '/')).map((hit) => hit.reference));
    assert.deepEqual([kept.out.coverage?.complete, kept.out.coverage?.total], [true, within(newer)]);
    assert.ok(!kept.out.coverage?.note?.includes(older), 'what is not named was not searched');
    assert.deepEqual((await client.call('get_nodes', { search: WORDS, paths: [] })).out.matches, found, 'an empty list is no list');
    const { pageBytes } = limits();
    try {
      limits().pageBytes = 700;
      const parts = await pages({ search: WORDS });
      assert.ok(parts.length > 1);
      assert.deepEqual(parts.flatMap((part) => (part.out.matches ?? []).map((hit) => hit.reference)), found.map((hit) => hit.reference));
      assert.deepEqual(parts.map((part) => [part.out.coverage?.complete, part.out.coverage?.total]), parts.map((_, at) => [at === parts.length - 1, total]));
      // What the first page could not search is not searched on the last page either: a knowledge base that is only read when it is used
      const keeper = await bed.user('synthetic-keeper', ['case-review']), own = await bed.connect(keeper, 'session-keeper');
      await bed.hub.hub.knowledge.flows!.register(keeper.principal, { schema: 'knowledge-flow@1', id: 'kb-synthetic', title: '合成知识库', maintainer: keeper.principal.id, visibility: 'personal', format: 'markdown', index_mode: 'direct_on_demand', source: { kind: 'mcp_platform', platform: 'doc', locators: ['synthetic'] } });
      const left = await pages({ search: WORDS }, own);
      assert.ok(left.length > 1 && left[0]!.out.warnings?.length === 1);
      assert.ok(left.every((part) => part.out.coverage?.complete === false));
    } finally {
      limits().pageBytes = pageBytes;
    }
  });

  it('refuses a search below a path that is not there or not readable, with the version lines that are, and no mode beside it', async () => {
    const gone = tree.replace(/[^/]+$/, '9.9'), refused = await client.call('get_nodes', { search: WORDS, paths: [gone + '/manual'] });
    assert.deepEqual(refused.out.errors.map(({ code, path }) => [code, path]), [['SOURCE_ABSENT', '/paths/0']]);
    assert.ok([tree, older, newer].every((line) => refused.text.includes(line)), refused.text);
    const partly = await client.call('get_nodes', { search: WORDS, paths: [gone, newer] });
    assert.ok((partly.out.matches?.length ?? 0) > 0 && partly.out.coverage?.complete === false, partly.text);
    assert.deepEqual(partly.out.warnings?.map(({ code, path }) => [code, path]), [['SOURCE_ABSENT', '/paths/0']]);
    const other = await bed.connect(await bed.user('synthetic-searcher-of-no-line', []), 'session-search-no-line'), nothing = await other.call('get_nodes', { search: WORDS });
    assert.deepEqual(nothing.out.matches, []);
    assert.match(nothing.out.coverage?.note ?? '', /may read no version line/, 'nothing found is not said of what the account may not read');
    assert.equal((await other.call('get_nodes', { search: WORDS, paths: [newer] })).out.errors[0]?.code, 'SOURCE_NOT_PERMITTED');
    assert.equal((await client.call('get_nodes', { search: WORDS, paths: [newer], run: 'run_00000000000000000000000001' })).out.errors[0]?.code, 'SPACE_SEARCH_IN_RUN');
    for (const beside of [{ root: team }, { space: 'team' }, { depth: 1 }, { reference: `tree:${team}${newer}` }]) assert.equal((await client.call('get_nodes', { search: WORDS, paths: [newer], ...beside })).out.errors[0]?.path, '/search');
  });

  it('says of a command and of a quotation that they were not looked up, where the root has no command tree or no source can be read', async () => {
    const command = await client.call('resolve_reference', { root: team, text: 'show health', expect: 'command' });
    assert.deepEqual([command.out.resolution, command.out.command_check?.evidence_status], ['unresolved', 'tree_absent']);
    // The member reads the tree and not the originals (above): the same words resolve for the administrator.
    const root = bed.syncs.one!.builds.find((build) => build.root !== null)!.root!;
    const quotation = await client.call('resolve_reference', { root, text: WORDS, expect: 'quotation' });
    assert.equal((await adminClient.call('resolve_reference', { root, text: WORDS, expect: 'quotation' })).out.resolution, 'resolved');
    assert.equal(quotation.out.resolution, 'unresolved');
    for (const answer of [command, quotation]) assert.doesNotMatch(answer.text + JSON.stringify(answer.out.diagnostics), /not have (?:this|it)|no such command|not found/i);
  });
});
