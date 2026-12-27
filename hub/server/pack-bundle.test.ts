import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test, type TestContext } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { sha256Hex } from '../records/api.ts';
import { DEFAULT_PACK_LIMITS, createPackRegistry, type PackRegistry } from '../runs/api.ts';
import { signPack, temporaryDirectory, workflowPack, writePack } from '../runs/packs/testing/builder.ts';
import { openTestRecords, type TestRecordsKit } from '../testing/records.ts';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import type { ServerDeps } from './api.ts';
import { createApp } from './app.ts';
import { packCommand } from './cli-pack.ts';
import type { Session } from './cli-session.ts';
import { createCommandBridge } from './command-bridge.ts';
import { CliError } from './errors.ts';
import {
  discoverPackBundle,
  formatMissingDependencies,
  planPackBundle,
} from './pack-bundle.ts';
import { issueSetupCode } from './setup-code.ts';
import { testConsoleCredentials } from './testing.ts';

function skillFiles(modules: Array<{ id: string; file: string; content: string }> = []) {
  const files: Record<string, string | Record<string, unknown>> = {
    'SKILL.md': '# 合成技能\n\n仅用于测试。\n',
    'skill.json': {
      schema: 'skill@1',
      parsers: [],
      ...(modules.length > 0
        ? { modules: modules.map((m) => ({ id: m.id, title: m.id, family: 'synthetic' })) }
        : {}),
    },
  };
  for (const mod of modules) {
    files[`functions/modules/${mod.id}/${mod.file}`] = mod.content;
  }
  return files;
}

async function writeBundleSkill(
  dir: string,
  options: {
    id: string;
    version?: string;
    dependencies?: Array<{ pack: string; version?: string }>;
    modules?: Array<{ id: string; file: string; content: string }>;
  },
) {
  await writePack(dir, {
    id: options.id,
    version: options.version ?? '1.0.0',
    kind: 'skill',
    title: `合成技能 ${options.id}`,
    description: '合成测试技能',
    ...(options.dependencies ? { dependencies: options.dependencies } : {}),
    files: skillFiles(options.modules),
  });
}

async function writeBundleWorkflow(
  dir: string,
  options: {
    id: string;
    version?: string;
    dependencies?: Array<{ pack: string; version?: string }>;
    embeds?: Array<{ pack: string; version: string; module: string; files: Record<string, string> }>;
    fromRuns?: string;
  },
) {
  const base = workflowPack({ id: options.id, version: options.version ?? '1.0.0', title: `合成工作流 ${options.id}` });
  const files: Record<string, unknown> = { ...base.files };
  if (options.fromRuns !== undefined) {
    const wf = structuredClone(files['workflow.json']) as { inputs: Array<Record<string, unknown>> };
    wf.inputs.push({
      slot: 'prior',
      role: 'expected',
      description: '前置工作流运行结果',
      accepts: ['application/json'],
      required: false,
      many: false,
      from_runs: { pack: options.fromRuns },
    });
    files['workflow.json'] = wf;
  }
  for (const emb of options.embeds ?? []) {
    for (const [rel, body] of Object.entries(emb.files)) {
      files[`functions/generated/skills/${emb.pack}/${emb.module}/${rel}`] = body;
    }
  }
  await writePack(dir, {
    id: base.id,
    version: base.version,
    kind: base.kind,
    title: base.title,
    description: base.description,
    ...(options.dependencies ? { dependencies: options.dependencies } : {}),
    files: files as Record<string, string | Record<string, unknown>>,
  });
  if (options.embeds?.length) {
    const manifest = JSON.parse(await readFile(join(dir, 'pack.json'), 'utf8')) as Record<string, unknown>;
    manifest.embeds = options.embeds.map((e) => ({ pack: e.pack, version: e.version, module: e.module }));
    await writeFile(join(dir, 'pack.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  }
}

describe('pack bundle discovery, dependency closure and topological ordering', () => {
  test('collects missing dependencies, embeds, and from_runs and rejects incomplete uploads immediately', async (t: TestContext) => {
    const root = await mkdtemp(join(tmpdir(), 'circle-hub-bundle-pure-'));
    t.after(() => rm(root, { recursive: true, force: true }));

    await writeBundleSkill(join(root, 'skills', 'skill-leaf'), {
      id: 'skill-leaf',
      dependencies: [{ pack: 'skill-missing-transitive', version: '2.0.0' }],
    });
    await writeBundleWorkflow(join(root, 'workflows', 'main-flow'), {
      id: 'main-flow',
      dependencies: [{ pack: 'skill-leaf', version: '1.0.0' }],
      embeds: [{ pack: 'skill-missing-embed', version: '1.1.0', module: 'helper', files: { 'index.ts': 'export default 1;\n' } }],
      fromRuns: 'missing-upstream-flow',
    });

    const discovered = await discoverPackBundle(root);
    assert.ok(discovered && discovered.mode === 'bundle');
    const plan = planPackBundle(discovered, []);
    assert.equal(plan.duplicate, null);
    assert.equal(plan.cycle, null);
    assert.deepEqual(
      plan.missing.map((m) => [m.ref, m.via]).sort(),
      [
        ['missing-upstream-flow', 'from_runs'],
        ['skill-missing-embed@1.1.0', 'embeds'],
        ['skill-missing-transitive@2.0.0', 'dependencies'],
      ],
    );
    const text = formatMissingDependencies(plan.missing);
    assert.match(text, /skill-missing-transitive@2\.0\.0/);
    assert.match(text, /skill-missing-embed@1\.1\.0/);
    assert.match(text, /missing-upstream-flow/);
  });

  test('orders bundles topologically using (uploaded ∪ already-published) and refuses cycles and duplicates', async (t: TestContext) => {
    const root = await mkdtemp(join(tmpdir(), 'circle-hub-bundle-topo-'));
    t.after(() => rm(root, { recursive: true, force: true }));

    await writeBundleSkill(join(root, 'a-base'), { id: 'skill-base' });
    await writeBundleSkill(join(root, 'b-mid'), {
      id: 'skill-mid',
      dependencies: [{ pack: 'skill-base', version: '1.0.0' }, { pack: 'skill-on-hub', version: '3.0.0' }],
    });
    await writeBundleWorkflow(join(root, 'c-upstream'), { id: 'flow-upstream' });
    await writeBundleWorkflow(join(root, 'd-root'), {
      id: 'flow-root',
      dependencies: [{ pack: 'skill-mid', version: '1.0.0' }],
      fromRuns: 'flow-upstream',
    });

    const discovered = await discoverPackBundle(root);
    assert.ok(discovered && discovered.mode === 'bundle');
    // Missing when Hub doesn't have skill-on-hub or when it's withdrawn.
    assert.equal(planPackBundle(discovered, [{ id: 'skill-on-hub', version: '3.0.0', kind: 'skill', digest: 'a'.repeat(64), withdrawn: true }]).missing.length, 1);
    const ok = planPackBundle(discovered, [{ id: 'skill-on-hub', version: '3.0.0', kind: 'skill', digest: 'a'.repeat(64), withdrawn: false }]);
    assert.equal(ok.missing.length, 0);
    const index = (id: string) => ok.ordered.findIndex((p) => p.id === id);
    assert.ok(index('skill-base') < index('skill-mid'));
    assert.ok(index('skill-mid') < index('flow-root'));
    assert.ok(index('flow-upstream') < index('flow-root'));

    // Duplicate detection inside the same bundle
    const dupRoot = await mkdtemp(join(tmpdir(), 'circle-hub-bundle-dup-'));
    t.after(() => rm(dupRoot, { recursive: true, force: true }));
    await writeBundleSkill(join(dupRoot, 'one'), { id: 'dup-pack' });
    await writeBundleSkill(join(dupRoot, 'two'), { id: 'dup-pack' });
    const dupPlan = planPackBundle((await discoverPackBundle(dupRoot))!, []);
    assert.match(dupPlan.duplicate ?? '', /重复包含了 dup-pack@1\.0\.0/);

    // Cycle detection
    const cycRoot = await mkdtemp(join(tmpdir(), 'circle-hub-bundle-cyc-'));
    t.after(() => rm(cycRoot, { recursive: true, force: true }));
    await writeBundleSkill(join(cycRoot, 'a'), { id: 'cyc-a', dependencies: [{ pack: 'cyc-b' }] });
    await writeBundleSkill(join(cycRoot, 'b'), { id: 'cyc-b', dependencies: [{ pack: 'cyc-a' }] });
    const cycPlan = planPackBundle((await discoverPackBundle(cycRoot))!, []);
    assert.match(cycPlan.cycle ?? '', /包依赖存在循环：.*cyc-a.*cyc-b/);
  });
});

describe('CLI pack publish with bundled dependencies and real registry', () => {
  let pg: TemporaryPostgres | undefined;
  let kit: TestRecordsKit | undefined;
  let rootDir: Awaited<ReturnType<typeof temporaryDirectory>> | undefined;
  let root: string;
  let registry: PackRegistry;
  let admin: { id: string; name: string; role: 'admin' };

  before(async () => {
    pg = await startPostgres();
    rootDir = await temporaryDirectory('circle-hub-cli-bundle-');
    root = rootDir.path;
    kit = await openTestRecords({ postgres: pg });
    const boot = await kit.principals.bootstrapAdmin('组合包管理员');
    admin = { id: boot.user.id, name: boot.user.name, role: 'admin' };
    await kit.authorizations.grantPublishRight(admin, admin.id, '测试授予发布权');
    registry = createPackRegistry({
      records: kit,
      extractDir: join(root, 'extracted'),
      sandbox: { requireOsIsolation: false },
    });
  });

  after(async () => {
    await kit?.close();
    await pg?.stop();
    await rootDir?.remove();
  });

  function cliSession(out: string[], err: string[]): Session {
    const hub = { registry, connectors: { refresh: () => {} } };
    return {
      ctx: { io: { stdout: (l: string) => out.push(l), stderr: (l: string) => err.push(l), env: {}, cwd: root } },
      admin: async () => admin,
      hub: async () => hub,
      out: (line: string) => out.push(line),
      err: (line: string) => err.push(line),
    } as unknown as Session;
  }

  test('CLI checks closure, validates embeds in dry-run, publishes topologically, tolerates published same content, and preserves T02 conflicts', async (t: TestContext) => {
    const bundleDir = join(root, 'bundle-ok');
    const modCode = 'export function greet(): string { return "ok"; }\n';
    await writeBundleSkill(join(bundleDir, '1-embed-skill'), {
      id: 'embed-skill',
      modules: [{ id: 'mod-a', file: 'index.ts', content: modCode }],
    });
    await writeBundleSkill(join(bundleDir, '2-dep-skill'), { id: 'dep-skill' });
    await writeBundleWorkflow(join(bundleDir, '3-upstream'), { id: 'upstream-flow' });
    await writeBundleWorkflow(join(bundleDir, '4-main'), {
      id: 'main-flow',
      dependencies: [{ pack: 'dep-skill', version: '1.0.0' }],
      embeds: [{ pack: 'embed-skill', version: '1.0.0', module: 'mod-a', files: { 'index.ts': modCode } }],
      fromRuns: 'upstream-flow',
    });

    // Dry-run succeeds even though embed-skill@1.0.0 is only inside the uploaded bundle and not published yet!
    const dryOut: string[] = [], dryErr: string[] = [];
    assert.equal(await packCommand(cliSession(dryOut, dryErr), ['publish', bundleDir, '--dry-run']), 0);
    assert.ok(dryErr.every((line) => line.includes('publish.author_samples_only')), dryErr.join('\n'));
    assert.ok(dryOut.some((line) => line.includes('发布校验通过：embed-skill@1.0.0')));
    assert.ok(dryOut.some((line) => line.includes('发布校验通过：main-flow@1.0.0')));
    assert.equal(await registry.getVersion('embed-skill', '1.0.0'), null, 'dry-run stored nothing');

    // Actual publish writes all four in topological order cleanly
    const pubOut: string[] = [], pubErr: string[] = [];
    assert.equal(await packCommand(cliSession(pubOut, pubErr), ['publish', bundleDir]), 0);
    assert.ok(await registry.getVersion('embed-skill', '1.0.0'));
    assert.ok(await registry.getVersion('dep-skill', '1.0.0'));
    assert.ok(await registry.getVersion('upstream-flow', '1.0.0'));
    assert.ok(await registry.getVersion('main-flow', '1.0.0'));

    // Re-running with an identical published dependency + new workflow succeeds cleanly
    const followDir = join(root, 'bundle-with-existing-dep');
    await writeBundleSkill(join(followDir, 'dep'), { id: 'dep-skill' });
    await writeBundleWorkflow(join(followDir, 'next'), {
      id: 'follow-flow',
      dependencies: [{ pack: 'dep-skill', version: '1.0.0' }],
    });
    const reOut: string[] = [], reErr: string[] = [];
    assert.equal(await packCommand(cliSession(reOut, reErr), ['publish', followDir]), 0);
    assert.ok(reOut.some((line) => line.includes('dep-skill@1.0.0 已经以同样的内容发布过')));
    assert.ok(reOut.some((line) => line.includes('已发布 follow-flow@1.0.0')));

    // Missing dependency fails immediately on CLI naming exact missing pack
    const badDir = join(root, 'bundle-incomplete');
    await writeBundleWorkflow(join(badDir, 'broken'), {
      id: 'incomplete-flow',
      dependencies: [{ pack: 'absent-skill', version: '9.9.9' }],
      fromRuns: 'absent-flow',
    });
    await assert.rejects(
      packCommand(cliSession([], []), ['publish', badDir]),
      (err: unknown) => err instanceof CliError && err.message.includes('absent-skill@9.9.9') && err.message.includes('absent-flow'),
    );

    // T02 invariant: modifying content of an already-published version still fails publish.version_reused
    const modifiedDir = join(root, 'bundle-modified-dep');
    await writeBundleSkill(join(modifiedDir, 'dep'), { id: 'dep-skill', modules: [{ id: 'extra', file: 'a.ts', content: 'export const x = 1;\n' }] });
    await writeBundleWorkflow(join(modifiedDir, 'next'), { id: 'follow-flow-2', dependencies: [{ pack: 'dep-skill', version: '1.0.0' }] });
    const modErr: string[] = [];
    await assert.rejects(packCommand(cliSession([], modErr), ['publish', modifiedDir]), CliError);
    assert.match(modErr.join('\n'), /publish\.version_reused/);
  });

  test('refuses multi-pack publish atomically when a workflow or skill pack is incomplete, naming both pack and missing file without loading any pack', async () => {
    const publicationsBefore = (await registry.publications()).length;

    // 1. Incomplete workflow pack after a complete dependency skill pack
    const wfBrokenBundle = join(root, 'bundle-missing-workflow-file');
    await writeBundleSkill(join(wfBrokenBundle, '1-skill'), {
      id: 'atomic-sk-ok',
      modules: [{ id: 'mod-a', file: 'index.ts', content: 'export const ok = 1;\n' }],
    });
    await writeBundleWorkflow(join(wfBrokenBundle, '2-workflow'), {
      id: 'atomic-wf-broken',
      dependencies: [{ pack: 'atomic-sk-ok', version: '1.0.0' }],
    });
    await rm(join(wfBrokenBundle, '2-workflow', 'SKILL.md'));

    for (const extraArgs of [[], ['--stage']] as const) {
      const err: string[] = [];
      await assert.rejects(
        packCommand(cliSession([], err), ['publish', wfBrokenBundle, ...extraArgs]),
        (error: unknown) => {
          if (!(error instanceof CliError)) return false;
          const combined = `${err.join('\n')}\n${error.message}`;
          return combined.includes('atomic-wf-broken@1.0.0') && combined.includes('SKILL.md');
        },
      );
      assert.equal((await registry.publications()).length, publicationsBefore, 'incomplete workflow bundle writes zero packs');
      assert.equal(await registry.getVersion('atomic-sk-ok', '1.0.0'), null);
      assert.equal(await registry.getVersion('atomic-wf-broken', '1.0.0'), null);
    }

    // Two files are missing: the command names both, each on a line of its own (with --stage it stops at the first).
    const twoMissing = join(root, 'pack-missing-two-files');
    await writeBundleWorkflow(twoMissing, { id: 'atomic-wf-two' });
    for (const file of ['functions/util.ts', 'tables/codes.json']) await rm(join(twoMissing, file));
    const said: string[] = [];
    await assert.rejects(packCommand(cliSession(said, said), ['publish', twoMissing]), (error: unknown) => {
      if (!(error instanceof CliError)) return false;
      const lines = `${said.join('\n')}\n${error.message}`.split('\n');
      const [first, second] = ['functions/util.ts', 'tables/codes.json'].map((file) => lines.findIndex((line) => line.includes(file)));
      assert.ok(first! >= 0 && second! >= 0 && first !== second, lines.join('\n'));
      return true;
    });
    assert.equal((await registry.publications()).length, publicationsBefore, 'nothing of it is loaded');

    // 2. Incomplete skill pack after complete peer workflow & prerequisite skill packs
    const skBrokenBundle = join(root, 'bundle-missing-skill-file');
    await writeBundleSkill(join(skBrokenBundle, '1-prereq'), { id: 'atomic-prereq-sk' });
    await writeBundleWorkflow(join(skBrokenBundle, '2-independent-wf'), { id: 'atomic-wf-good' });
    await writeBundleSkill(join(skBrokenBundle, '3-broken-skill'), {
      id: 'atomic-sk-broken',
      dependencies: [{ pack: 'atomic-prereq-sk', version: '1.0.0' }],
      modules: [{ id: 'mod-broken', file: 'index.ts', content: 'export const x = 1;\n' }],
    });
    await rm(join(skBrokenBundle, '3-broken-skill', 'functions/modules/mod-broken/index.ts'));

    for (const extraArgs of [[], ['--stage']] as const) {
      const err: string[] = [];
      await assert.rejects(
        packCommand(cliSession([], err), ['publish', skBrokenBundle, ...extraArgs]),
        (error: unknown) => {
          if (!(error instanceof CliError)) return false;
          const combined = `${err.join('\n')}\n${error.message}`;
          return combined.includes('atomic-sk-broken@1.0.0') && combined.includes('functions/modules/mod-broken/index.ts');
        },
      );
      assert.equal((await registry.publications()).length, publicationsBefore, 'incomplete skill bundle writes zero packs');
      assert.equal(await registry.getVersion('atomic-prereq-sk', '1.0.0'), null);
      assert.equal(await registry.getVersion('atomic-wf-good', '1.0.0'), null);
      assert.equal(await registry.getVersion('atomic-sk-broken', '1.0.0'), null);
    }

    // 3. Complete bundle with dependencies, embeds, and from_runs passes precheck and publishes with --stage
    const completeBundle = join(root, 'bundle-complete-staged');
    const stageModCode = 'export function staged(): string { return "ok"; }\n';
    await writeBundleSkill(join(completeBundle, '1-embed'), {
      id: 'atomic-stage-embed',
      modules: [{ id: 'mod-s', file: 'index.ts', content: stageModCode }],
    });
    await writeBundleSkill(join(completeBundle, '2-dep'), { id: 'atomic-stage-dep' });
    await writeBundleWorkflow(join(completeBundle, '3-upstream'), { id: 'atomic-stage-upstream' });
    await writeBundleWorkflow(join(completeBundle, '4-main'), {
      id: 'atomic-stage-main',
      dependencies: [{ pack: 'atomic-stage-dep', version: '1.0.0' }],
      embeds: [{ pack: 'atomic-stage-embed', version: '1.0.0', module: 'mod-s', files: { 'index.ts': stageModCode } }],
      fromRuns: 'atomic-stage-upstream',
    });
    const okOut: string[] = [];
    assert.equal(await packCommand(cliSession(okOut, []), ['publish', completeBundle, '--stage']), 0);
    assert.ok(await registry.getVersion('atomic-stage-embed', '1.0.0'));
    assert.ok(await registry.getVersion('atomic-stage-dep', '1.0.0'));
    assert.ok(await registry.getVersion('atomic-stage-upstream', '1.0.0'));
    assert.ok(await registry.getVersion('atomic-stage-main', '1.0.0'));
  });
});

describe('web console pack-stage and pack-publish with multi-pack bundle zip', () => {
  test('web upload rejects missing dependencies before bridge, stages complete bundle in order, and publishes on confirmation', async (t: TestContext) => {
    const dataDir = await mkdtemp(join(tmpdir(), 'circle-hub-console-bundle-'));
    t.after(() => rm(dataDir, { recursive: true, force: true }));
    const users = [{ id: 'usr_admin', name: 'root', role: 'admin' as const, disabled: false, created_at: '2026-11-27T00:00:00.000Z' }];
    const passwords = new Map([['usr_admin', { password: 'synthetic-console-password', mustChange: false, revision: 1 }]]);
    const sessions = new Map<string, string>();
    const bridgeCalls: string[][] = [];
    const listedPacks: Array<Record<string, unknown>> = [];

    const deps = {
      config: { dataDir, host: '127.0.0.1', port: 0, limits: { maxRequestBytes: 1024 * 1024, maxUploadBytes: 4 * 1024 * 1024 } },
      records: {
        principals: {
          list: async () => users,
          verifyPassword: async (name: string, pw: string) => {
            const u = users.find((x) => x.name === name);
            const s = u ? passwords.get(u.id) : undefined;
            return u && s?.password === pw ? { user: u, revision: s.revision, mustChange: false } : null;
          },
          openConsoleSession: async (uid: string) => {
            const token = `tok_${sessions.size + 1}`;
            sessions.set(token, uid);
            return { id: token, token };
          },
          passwordState: async () => ({ configured: true, mustChange: false, revision: 1 }),
          authenticateConsoleSession: async (hdr: string | undefined) => {
            const uid = sessions.get(String(hdr).replace(/^Bearer /, ''));
            return users.find((u) => u.id === uid) ?? null;
          },
          authenticate: async () => null,
        },
        authorizations: { canPublish: async () => true, teamsOf: async () => ({ all: false, teams: [] }), usersOf: async () => [] },
        teams: { list: async () => [] },
        runs: {},
      },
      packs: { list: async () => listedPacks },
      workflows: { byDigest: async () => null },
      knowledge: {},
      resources: { list: async () => [] },
      runs: { listRuns: async () => ({ items: [], next: null }) },
    } as unknown as ServerDeps;

    const app = createApp(deps, {
      bridge: {
        async run(argv) {
          bridgeCalls.push([...argv]);
          return { code: 0, stdout: ['组合包处理通过'], stderr: [] };
        },
      },
      log: () => {},
    });
    const info = await app.listen();
    t.after(() => app.close());

    const send = (method: string, path: string, headers: Record<string, string> = {}, body?: Buffer | string) =>
      new Promise<{ status: number; location: string | undefined; cookies: string[]; body: string }>((resolve, reject) => {
        const req = request({ host: '127.0.0.1', port: info.port, path, method, headers: { origin: info.url, ...headers }, agent: false }, (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, location: res.headers.location, cookies: res.headers['set-cookie'] ?? [], body: Buffer.concat(chunks).toString('utf8') }));
        });
        req.on('error', reject);
        if (body !== undefined) req.write(body);
        req.end();
      });

    await issueSetupCode(dataDir);
    const loginPage = await send('GET', '/console/login');
    const loginCookie = loginPage.cookies.find((c) => c.startsWith('circle_hub_login='))!.split(';')[0];
    const loginCsrf = /name="csrf" value="([^"]+)"/.exec(loginPage.body)![1];
    const signed = await send(
      'POST',
      '/console/login',
      { cookie: loginCookie, 'content-type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({ username: 'root', password: 'synthetic-console-password', csrf: loginCsrf }).toString(),
    );
    assert.equal(signed.status, 303);
    const cookie = signed.cookies.find((c) => c.startsWith('circle_hub_session='))!.split(';')[0];
    const opsPage = await send('GET', '/console/operations/pack', { cookie });
    assert.equal(opsPage.status, 200);
    assert.match(opsPage.body, /把它依赖的包一起放进同一个 zip/);
    const csrf = /name="csrf" value="([^"]+)"/.exec(opsPage.body)![1];

    const uploadZip = (entries: Record<string, string>) => {
      const zip = Buffer.from(zipSync(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, strToU8(v)]))));
      const boundary = 'synthetic-bundle-boundary';
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="csrf"\r\n\r\n${csrf}\r\n`),
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="archive"; filename="bundle.zip"\r\nContent-Type: application/zip\r\n\r\n`),
        zip,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      return send('POST', '/console/admin/do/pack-stage', { cookie, 'content-type': `multipart/form-data; boundary=${boundary}` }, body);
    };

    const mWorkflowMissing = { schema: 'pack@1', id: 'wf-need', version: '1.0.0', kind: 'workflow', title: 'W', description: 'D', dependencies: [{ pack: 'sk-absent', version: '1.0.0' }], files: [] };
    const mWorkflowBadFromRuns = { schema: 'workflow@1', inputs: [{ slot: 'in', role: 'expected', description: 'D', accepts: ['application/json'], required: false, many: false, from_runs: { pack: 'wf-absent' } }], parameters: [], product: { catalogs: [] }, subject: 'in', projection: { module: 'f.ts' } };
    const refused = await uploadZip({
      'bundle/wf-need/pack.json': JSON.stringify(mWorkflowMissing),
      'bundle/wf-need/workflow.json': JSON.stringify(mWorkflowBadFromRuns),
    });
    assert.equal(refused.status, 409);
    assert.match(refused.body, /sk-absent@1\.0\.0/);
    assert.match(refused.body, /wf-absent/);
    assert.equal(bridgeCalls.length, 0, 'missing dependency closure refuses before bridge runs');

    // Complete bundle (skill + dependent workflow)
    const mSkill = { schema: 'pack@1', id: 'sk-ok', version: '1.0.0', kind: 'skill', title: 'S', description: 'D', files: [] };
    const mWf = { schema: 'pack@1', id: 'wf-ok', version: '1.0.0', kind: 'workflow', title: 'W', description: 'D', dependencies: [{ pack: 'sk-ok', version: '1.0.0' }], files: [] };
    const staged = await uploadZip({
      'my-bundle/sk-ok/pack.json': JSON.stringify(mSkill),
      'my-bundle/wf-ok/pack.json': JSON.stringify(mWf),
    });
    assert.equal(staged.status, 200, staged.body);
    assert.equal(bridgeCalls.length, 1);
    const stageId = /name="stage" value="([^"]+)"/.exec(staged.body)![1];
    assert.ok(staged.body.indexOf('sk-ok@1.0.0') < staged.body.indexOf('wf-ok@1.0.0'), 'bundle renders in topological order');
    const stagedDir = bridgeCalls[0][2];
    await access(stagedDir);

    const published = await send(
      'POST',
      '/console/admin/do/pack-publish',
      { cookie, 'content-type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({ csrf, stage: stageId }).toString(),
    );
    assert.equal(published.status, 200, published.body);
    assert.deepEqual(bridgeCalls[1], ['pack', 'publish', stagedDir, '--stage']);
    await assert.rejects(access(stagedDir), 'bundle directory removed after publish');
  });

  test('web pack-stage through real command bridge rejects incomplete workflow or skill bundle, naming both pack and missing file without loading any pack', async (t: TestContext) => {
    const pg = await startPostgres();
    t.after(() => pg.stop());
    const kit = await openTestRecords({ postgres: pg });
    t.after(() => kit.close());
    const boot = await kit.principals.bootstrapAdmin('root');
    const admin = { id: boot.user.id, name: boot.user.name, role: 'admin' as const };
    await kit.authorizations.grantPublishRight(admin, admin.id, '测试授予发布权');
    const extractDir = await mkdtemp(join(tmpdir(), 'circle-hub-console-real-extract-'));
    t.after(() => rm(extractDir, { recursive: true, force: true }));
    const registry = createPackRegistry({
      records: kit,
      extractDir,
      sandbox: { requireOsIsolation: false },
    });

    const dataDir = await mkdtemp(join(tmpdir(), 'circle-hub-console-real-bundle-'));
    t.after(() => rm(dataDir, { recursive: true, force: true }));
    const users = [{ id: admin.id, name: 'root', role: 'admin' as const, disabled: false, created_at: '2026-11-27T00:00:00.000Z' }];
    const passwords = new Map([[admin.id, { password: 'synthetic-console-password', mustChange: false, revision: 1 }]]);
    const sessions = new Map<string, string>();
    const listedPacks = async () =>
      (await registry.publications()).map((p) => ({
        id: p.id,
        version: p.version,
        kind: p.kind,
        title: p.title,
        owner: p.owner,
        digest: p.digest,
        published_at: p.published_at,
        withdrawn: p.withdrawn,
        active: false,
        samples: p.samples,
        assigned_to: [],
      }));

    const deps = {
      config: { dataDir, host: '127.0.0.1', port: 0, limits: { maxRequestBytes: 1024 * 1024, maxUploadBytes: 4 * 1024 * 1024 } },
      records: {
        principals: {
          list: async () => users,
          verifyPassword: async (name: string, pw: string) => {
            const u = users.find((x) => x.name === name);
            const s = u ? passwords.get(u.id) : undefined;
            return u && s?.password === pw ? { user: u, revision: s.revision, mustChange: false } : null;
          },
          openConsoleSession: async (uid: string) => {
            const token = `tok_${sessions.size + 1}`;
            sessions.set(token, uid);
            return { id: token, token };
          },
          passwordState: async () => ({ configured: true, mustChange: false, revision: 1 }),
          authenticateConsoleSession: async (hdr: string | undefined) => {
            const uid = sessions.get(String(hdr).replace(/^Bearer /, ''));
            return users.find((u) => u.id === uid) ?? null;
          },
          authenticate: async () => null,
        },
        authorizations: { canPublish: async () => true, teamsOf: async () => ({ all: false, teams: [] }), usersOf: async () => [] },
        teams: { list: async () => [] },
        runs: {},
      },
      packs: { list: listedPacks },
      workflows: { byDigest: async () => null },
      knowledge: {},
      resources: { list: async () => [] },
      runs: { listRuns: async () => ({ items: [], next: null }) },
    } as unknown as ServerDeps;

    const bridge = createCommandBridge({
      env: {},
      cwd: dataDir,
      adminCommands: () => [
        {
          name: 'pack',
          summary: '管理工作流包',
          run: async (argv, ctx) =>
            packCommand(
              {
                ctx,
                admin: async () => admin,
                hub: async () => ({ registry, connectors: { refresh: () => {} } }),
                out: (line: string) => ctx.io.stdout(line),
                err: (line: string) => ctx.io.stderr(line),
              } as unknown as Session,
              argv,
            ),
        },
      ],
      assembly: async () => ({
        assemble: () => {
          throw new Error('unused');
        },
      }),
    });

    const app = createApp(deps, { bridge, log: () => {} });
    const info = await app.listen();
    t.after(() => app.close());

    const send = (method: string, path: string, headers: Record<string, string> = {}, body?: Buffer | string) =>
      new Promise<{ status: number; location: string | undefined; cookies: string[]; body: string }>((resolve, reject) => {
        const req = request({ host: '127.0.0.1', port: info.port, path, method, headers: { origin: info.url, ...headers }, agent: false }, (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, location: res.headers.location, cookies: res.headers['set-cookie'] ?? [], body: Buffer.concat(chunks).toString('utf8') }));
        });
        req.on('error', reject);
        if (body !== undefined) req.write(body);
        req.end();
      });

    await issueSetupCode(dataDir);
    const loginPage = await send('GET', '/console/login');
    const loginCookie = loginPage.cookies.find((c) => c.startsWith('circle_hub_login='))!.split(';')[0];
    const loginCsrf = /name="csrf" value="([^"]+)"/.exec(loginPage.body)![1];
    const signed = await send(
      'POST',
      '/console/login',
      { cookie: loginCookie, 'content-type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({ username: 'root', password: 'synthetic-console-password', csrf: loginCsrf }).toString(),
    );
    assert.equal(signed.status, 303);
    const cookie = signed.cookies.find((c) => c.startsWith('circle_hub_session='))!.split(';')[0];
    const opsPage = await send('GET', '/console/operations/pack', { cookie });
    assert.equal(opsPage.status, 200);
    const csrf = /name="csrf" value="([^"]+)"/.exec(opsPage.body)![1];

    const collectZip = async (rootDir: string, prefix = ''): Promise<Record<string, Uint8Array>> => {
      const entries: Record<string, Uint8Array> = {};
      for (const entry of await readdir(rootDir, { withFileTypes: true })) {
        const full = join(rootDir, entry.name);
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) Object.assign(entries, await collectZip(full, rel));
        else if (entry.isFile()) entries[rel] = new Uint8Array(await readFile(full));
      }
      return entries;
    };

    const uploadZipDir = async (dir: string) => {
      const zip = Buffer.from(zipSync(await collectZip(dir)));
      const boundary = 'synthetic-real-bundle-boundary';
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="csrf"\r\n\r\n${csrf}\r\n`),
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="archive"; filename="bundle.zip"\r\nContent-Type: application/zip\r\n\r\n`),
        zip,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      return send('POST', '/console/admin/do/pack-stage', { cookie, 'content-type': `multipart/form-data; boundary=${boundary}` }, body);
    };

    // 1. Bundle with incomplete workflow (listed SKILL.md omitted)
    const wfStageRoot = await mkdtemp(join(tmpdir(), 'circle-hub-web-wf-broken-'));
    t.after(() => rm(wfStageRoot, { recursive: true, force: true }));
    await writeBundleSkill(join(wfStageRoot, '1-skill'), { id: 'web-sk-ok' });
    await writeBundleWorkflow(join(wfStageRoot, '2-workflow'), {
      id: 'web-wf-broken',
      dependencies: [{ pack: 'web-sk-ok', version: '1.0.0' }],
    });
    await rm(join(wfStageRoot, '2-workflow', 'SKILL.md'));
    const wfRes = await uploadZipDir(wfStageRoot);
    assert.equal(wfRes.status, 409, wfRes.body);
    assert.match(wfRes.body, /web-wf-broken@1\.0\.0/);
    assert.match(wfRes.body, /\[manifest\.missing_file\][^\n]*SKILL\.md/);
    assert.doesNotMatch(wfRes.body, /action="\/console\/admin\/do\/pack-publish"/);
    assert.deepEqual(await registry.publications(), []);

    // 2. Bundle with incomplete skill (listed module source omitted)
    const skStageRoot = await mkdtemp(join(tmpdir(), 'circle-hub-web-sk-broken-'));
    t.after(() => rm(skStageRoot, { recursive: true, force: true }));
    await writeBundleSkill(join(skStageRoot, '1-skill'), {
      id: 'web-sk-broken',
      modules: [{ id: 'mod-web', file: 'index.ts', content: 'export const x = 1;\n' }],
    });
    await writeBundleWorkflow(join(skStageRoot, '2-workflow'), {
      id: 'web-wf-ok',
      dependencies: [{ pack: 'web-sk-broken', version: '1.0.0' }],
    });
    await rm(join(skStageRoot, '1-skill', 'functions/modules/mod-web/index.ts'));
    const skRes = await uploadZipDir(skStageRoot);
    assert.equal(skRes.status, 409, skRes.body);
    assert.match(skRes.body, /web-sk-broken@1\.0\.0/);
    assert.match(skRes.body, /\[manifest\.missing_file\][^\n]*functions\/modules\/mod-web\/index\.ts/);
    assert.doesNotMatch(skRes.body, /action="\/console\/admin\/do\/pack-publish"/);
    assert.deepEqual(await registry.publications(), []);

    // 3. Bundle where readPackDirectory fails (digest mismatch on skill SKILL.md) still names pack & file
    const tamperedRoot = await mkdtemp(join(tmpdir(), 'circle-hub-web-tampered-'));
    t.after(() => rm(tamperedRoot, { recursive: true, force: true }));
    await writeBundleSkill(join(tamperedRoot, '1-skill'), { id: 'web-sk-tampered' });
    await writeBundleWorkflow(join(tamperedRoot, '2-workflow'), { id: 'web-wf-peer' });
    const origSkillMd = await readFile(join(tamperedRoot, '1-skill', 'SKILL.md'), 'utf8');
    await writeFile(join(tamperedRoot, '1-skill', 'SKILL.md'), origSkillMd.replace('测', '改'));
    const tamperedRes = await uploadZipDir(tamperedRoot);
    assert.equal(tamperedRes.status, 409, tamperedRes.body);
    assert.match(tamperedRes.body, /web-sk-tampered@1\.0\.0/);
    assert.match(tamperedRes.body, /SKILL\.md/);
    assert.doesNotMatch(tamperedRes.body, /action="\/console\/admin\/do\/pack-publish"/);
    assert.deepEqual(await registry.publications(), []);

    // 4. One pack with two changed files: neither problem hides the other
    const twoChangedRoot = await mkdtemp(join(tmpdir(), 'circle-hub-web-two-changed-'));
    t.after(() => rm(twoChangedRoot, { recursive: true, force: true }));
    await writeBundleWorkflow(join(twoChangedRoot, 'pack'), { id: 'web-wf-two' });
    await writeFile(join(twoChangedRoot, 'pack', 'SKILL.md'), '改过的规程\n');
    await writeFile(join(twoChangedRoot, 'pack', 'functions/util.ts'), 'export function itemsOf(_input: unknown): unknown[] {\n  return [1];\n}\n');
    const twoChanged = await uploadZipDir(twoChangedRoot);
    assert.match(twoChanged.body, /SKILL\.md/);
    assert.match(twoChanged.body, /functions\/util\.ts/);
    assert.doesNotMatch(twoChanged.body, /pack-publish/);
    assert.deepEqual(await registry.publications(), []);
  });
});
