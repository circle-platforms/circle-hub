// The assembly and the components the Hub hosts (D06 R[8]): the installed set is hosted by default and handed the services it keeps its
// state in, a test or a command assembly can have none or its own, one that cannot start is left out with a line in the operator's
// log, and what was started is closed with the Hub. Over a real Hub on a temporary PostgreSQL; the components of the unit cases are fakes.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { HostedComponent, HostedComponentAttempt, HostedComponentDeps } from '../../ports.ts';
import { startPostgres, type TemporaryPostgres } from '../../testing/postgres.ts';
import { createTestHub } from '../testing-real.ts';
import { openAssemblyRuntimeRecords } from './testing-runtime-records.ts';
import { assembleHub } from './hub.ts';
import { INSTALLED_COMPONENTS, closeComponents, declaredComponents, startComponents, type HostedComponentFactory } from './components.ts';
import { createComponentRuns } from './component-runs.ts';

const options = { repositoryPacks: false, stubs: false, mindmapSkill: false, workbookSkill: false, xmlSkill: false, htmlSkill: false };
let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

/** A component that does nothing but record how it was started and closed. */
function spy(id: string, order: string[] = []): { factory: HostedComponentFactory; started: HostedComponentDeps[]; closed: number } {
  const state = { started: [] as HostedComponentDeps[], closed: 0 };
  const component = (deps: HostedComponentDeps): HostedComponent => ({
    id,
    title: '合成组件 ' + id,
    async serverFor() {
      return new Server({ name: id, version: '1.0.0' }, { capabilities: { tools: {} } });
    },
    async close() {
      state.closed += 1;
      order.push('close ' + id);
    },
  });
  return {
    factory: (deps) => {
      state.started.push(deps);
      order.push('start ' + id);
      return component(deps);
    },
    get started() { return state.started; },
    get closed() { return state.closed; },
  };
}

describe('startComponents and closeComponents', () => {
  const deps = { records: {}, leases: {}, dispatch: {}, now: () => new Date(0), log: () => {} } as unknown as HostedComponentDeps;

  test('the factories start one after the other with the same services, in order', async () => {
    const order: string[] = [];
    const [a, b] = [spy('first-one', order), spy('second-one', order)];
    const started = await startComponents(deps, [a.factory, b.factory]);
    assert.deepEqual(started.map((component) => component.id), ['first-one', 'second-one']);
    assert.deepEqual(order, ['start first-one', 'start second-one']);
    assert.equal(a.started[0], deps);
    assert.equal(b.started[0], deps);
    assert.deepEqual(await startComponents(deps, []), []);
  });

  test('a component that declared a grant is handed a run port of its own over the engine; one without a grant keeps what the caller gave', async () => {
    const calls: Array<{ pack: string; authority: unknown }> = [];
    const engine = {
      async startRun(_user: unknown, input: { pack: string }, context: { authority?: unknown }) {
        calls.push({ pack: input.pack, authority: context.authority });
        return { call_result: 'ok', errors: [] } as never;
      },
      async getRun() { return null; },
    };
    const given = { ...deps, runs: createComponentRuns(undefined, undefined) } as HostedComponentDeps;
    const [granted, plain] = [spy('granted-one'), spy('plain-one')];
    const factory: HostedComponentFactory = Object.assign(granted.factory, { grant: { pack: 'some-flow', parameter: 'action', values: ['acquire'] } });
    await startComponents(given, [factory, plain.factory], { engine });
    const member = { id: 'usr_0123456789abcdefghjkmnpqrs', name: '合成', role: 'user' } as const;
    await granted.started[0]!.runs.startRun(member, { pack: 'some-flow', parameters: { action: 'acquire' } } as never);
    assert.deepEqual(calls, [{ pack: 'some-flow', authority: { pack: 'some-flow' } }]);
    await assert.rejects(granted.started[0]!.runs.startRun(member, { pack: 'other-flow', parameters: { action: 'acquire' } } as never), /没有这项权限/);
    assert.equal(plain.started[0], given, 'what the caller gave, untouched');
    await assert.rejects(plain.started[0]!.runs.startRun(member, { pack: 'some-flow', parameters: { action: 'acquire' } } as never), /没有这项权限/);
    assert.equal(calls.length, 1);
    assert.equal(granted.started[0]!.records, deps.records, 'the other services are the ones it was given');
  });

  test('a component that cannot start is left out and the operator is told its place in the list, not its name; the others start', async () => {
    const lines: string[] = [];
    const good = spy('good-one');
    const started = await startComponents({ ...deps, log: (line) => lines.push(line) }, [() => { throw new TypeError('synthetic failure secret-detail'); }, good.factory, async () => { throw new Error('later failure'); }]);
    assert.deepEqual(started.map((component) => component.id), ['good-one']);
    assert.equal(lines.length, 2);
    assert.match(lines[0]!, /第 1 个托管组件没有启动.*TypeError/);
    assert.match(lines[1]!, /第 3 个托管组件没有启动.*Error/);
    assert.equal(lines.join('\n').includes('secret-detail'), false, 'what the error said is not written to the log');
  });

  test('every started component is closed, whatever one of them does when it closes', async () => {
    const lines: string[] = [];
    const first = spy('first-one');
    const failing: HostedComponent = { id: 'failing-one', title: '合成', serverFor: async () => new Server({ name: 'x', version: '1' }, { capabilities: { tools: {} } }), close: async () => { throw new RangeError('synthetic'); } };
    const last = spy('last-one');
    const components = [...(await startComponents(deps, [first.factory])), failing, ...(await startComponents(deps, [last.factory]))];
    await closeComponents(components, (line) => lines.push(line));
    assert.equal(first.closed, 1);
    assert.equal(last.closed, 1);
    assert.match(lines.join('\n'), /托管组件「failing-one」关闭时出错.*RangeError/);
    await closeComponents([{ id: 'no-close', title: 'x', serverFor: async () => new Server({ name: 'x', version: '1' }, { capabilities: { tools: {} } }) }], () => assert.fail('a component with nothing to release is not an error'));
  });

  test('the installed set is the one component an installed Hub brings up', () => {
    assert.equal(INSTALLED_COMPONENTS.length, 1);
  });

  test('the installed component starts runs under one grant: booking, releasing and force-releasing with the booking workflow', () => {
    const first = INSTALLED_COMPONENTS[0]!;
    assert.deepEqual((typeof first === 'function' ? first : first.start).grant, { pack: 'test-bed', parameter: 'action', values: ['acquire', 'release', 'force_release'] });
  });
});

describe('assembleHub', () => {
  test('an installed Hub hosts the component by default, in its deps, and nothing was started by the test', async (t) => {
    const hub = await createTestHub({ ...options, postgres });
    t.after(() => hub.close());
    assert.deepEqual(hub.deps.components?.map((component) => component.id), ['automation-platform']);
    assert.deepEqual(hub.hub.components.map((component) => component.id), ['automation-platform']);
    assert.equal(hub.deps.components?.[0]?.title, '自动化环境管理');
  });

  test('a component is handed the Hub\'s own services: its records, the lease service the engine uses, the dispatch service, the clock and the operator\'s log', async (t) => {
    const fake = spy('handed-one');
    const hub = await createTestHub({ ...options, postgres, components: [fake.factory] });
    t.after(() => hub.close());
    assert.equal(fake.started.length, 1);
    const given = fake.started[0]!;
    assert.equal(given.records, hub.records);
    assert.equal(given.leases, hub.hub.leases);
    assert.equal(given.leases, hub.leases);
    assert.equal(given.dispatch, hub.hub.dispatch);
    assert.ok(given.now() instanceof Date);
    given.log('synthetic line from a component');
    assert.ok(hub.logs.includes('synthetic line from a component'), 'it writes to the operator\'s log');
    assert.deepEqual(hub.deps.components?.map((component) => component.id), ['handed-one']);
  });

  test('false, or an empty list, hosts none: the deps have no components member', async (t) => {
    const none = await createTestHub({ ...options, postgres, components: false });
    t.after(() => none.close());
    const empty = await createTestHub({ ...options, postgres, components: [] });
    t.after(() => empty.close());
    for (const hub of [none, empty]) {
      assert.equal(hub.deps.components, undefined);
      assert.deepEqual(hub.hub.components, []);
    }
  });

  test('a command assembly serves nobody and hosts none, whatever it is given; one that has no leases hosts none either', async (t) => {
    const records = await openAssemblyRuntimeRecords({ postgres });
    t.after(() => records.close());
    const config = { dataDir: records.dataDir, logDir: records.dataDir + '/logs', host: '127.0.0.1', port: 0, database: records.database, limits: { ...records.config.limits } };
    const fake = spy('never-started');
    const forCommand = await assembleHub(config, records, { command: true, requireVaultKey: false, requireOsIsolation: false, components: [fake.factory], log: () => {} });
    t.after(() => forCommand.deps.close?.());
    assert.deepEqual(forCommand.components, []);
    assert.equal(forCommand.deps.components, undefined);
    const withoutLeases = await assembleHub(config, records, { requireVaultKey: false, requireOsIsolation: false, leases: null, components: [fake.factory], log: () => {} });
    assert.deepEqual(withoutLeases.components, []);
    assert.equal(fake.started.length, 0, 'the factory was never called');
  });

  test('a component that cannot start does not stop the Hub: the others are hosted and the operator reads one line', async (t) => {
    const good = spy('good-one');
    const hub = await createTestHub({ ...options, postgres, components: [() => { throw new Error('synthetic'); }, good.factory] });
    t.after(() => hub.close());
    assert.deepEqual(hub.deps.components?.map((component) => component.id), ['good-one']);
    assert.ok(hub.logs.some((line) => /第 1 个托管组件没有启动/.test(line)), hub.logs.join('\n'));
  });

  test('closing the assembly closes the components once, and the Hub\'s own close of dispatch still happens', async (t) => {
    const order: string[] = [];
    const [a, b] = [spy('first-one', order), spy('second-one', order)];
    const hub = await createTestHub({ ...options, postgres, components: [a.factory, b.factory] });
    t.after(() => hub.close());
    await hub.deps.close?.();
    assert.deepEqual(order, ['start first-one', 'start second-one', 'close first-one', 'close second-one']);
    assert.equal(a.closed, 1);
    assert.equal(b.closed, 1);
  });
});

describe('what the assembly tried and how it went, for the console\'s page of components', () => {
  const deps = { records: {}, leases: {}, dispatch: {}, now: () => new Date(0), log: () => {} } as unknown as HostedComponentDeps;

  test('one entry for each entry of the list, in its order: the one that started with its own name, the ones that did not with what the assembly declared and the line the operator\'s log got', async () => {
    const lines: string[] = [];
    const good = spy('good-one');
    const attempts: HostedComponentAttempt[] = [];
    const declaredFailure = { id: 'declared-one', title: '合成声明过的组件', start: () => { throw new TypeError('synthetic failure secret-detail'); } };
    const declaredGood = { id: 'declared-good', title: '这个标题以组件自己的为准', start: good.factory };
    const started = await startComponents({ ...deps, log: (line) => lines.push(line) }, [declaredFailure, declaredGood, async () => { throw new RangeError('synthetic'); }, good.factory], { attempts });
    assert.deepEqual(started.map((component) => component.id), ['good-one', 'good-one']);
    assert.deepEqual(attempts, [
      { place: 1, id: 'declared-one', title: '合成声明过的组件', started: false, log: lines[0] },
      { place: 2, id: 'good-one', title: '合成组件 good-one', started: true, log: null },
      { place: 3, id: null, title: null, started: false, log: lines[1] },
      { place: 4, id: 'good-one', title: '合成组件 good-one', started: true, log: null },
    ]);
    assert.equal(lines.length, 2);
    assert.match(lines[0]!, /^第 1 个托管组件没有启动，Hub 的其余部分照常服务：TypeError$/);
    assert.match(lines[1]!, /^第 3 个托管组件没有启动，Hub 的其余部分照常服务：RangeError$/);
    assert.equal(JSON.stringify(attempts).includes('secret-detail'), false, 'what the error said is in neither the log nor the attempts');
  });

  test('without a place to put them the attempts change nothing: the started components and the log lines are what they were', async () => {
    const lines: string[] = [];
    const good = spy('good-one');
    const started = await startComponents({ ...deps, log: (line) => lines.push(line) }, [{ id: 'x-one', title: 'x', start: () => { throw new Error('synthetic'); } }, good.factory]);
    assert.deepEqual(started.map((component) => component.id), ['good-one']);
    assert.deepEqual(lines, ['第 1 个托管组件没有启动，Hub 的其余部分照常服务：Error']);
  });

  test('the installed set declares each component by the id and title the component calls itself, so that one that does not start is listed by its name', async () => {
    const declared = declaredComponents();
    assert.deepEqual(declared, [{ place: 1, id: 'automation-platform', title: '自动化环境管理' }]);
    assert.deepEqual(declaredComponents([async () => { throw new Error('x'); }, { id: 'a-one', title: 'A', start: () => { throw new Error('x'); } }]), [{ place: 1, id: null, title: null }, { place: 2, id: 'a-one', title: 'A' }]);
    // The component, started over the Hub's services, is named as the assembly declares it.
    const hub = await createTestHub({ ...options, postgres });
    try {
      assert.deepEqual(hub.deps.components?.map((component) => ({ id: component.id, title: component.title })), declared.map(({ id, title }) => ({ id, title })));
      assert.deepEqual(hub.deps.componentAttempts, [{ place: 1, id: 'automation-platform', title: '自动化环境管理', started: true, log: null }]);
    } finally {
      await hub.close();
    }
  });

  test('the Hub hands the attempts to the server; a Hub that hosts none, or a command assembly, hands none', async (t) => {
    const broken = await createTestHub({ ...options, postgres, components: [{ id: 'broken-one', title: '合成', start: () => { throw new Error('synthetic'); } }, spy('good-one').factory] });
    t.after(() => broken.close());
    assert.deepEqual(broken.deps.componentAttempts?.map((attempt) => [attempt.place, attempt.id, attempt.started]), [[1, 'broken-one', false], [2, 'good-one', true]]);
    assert.deepEqual(broken.deps.components?.map((component) => component.id), ['good-one']);
    const none = await createTestHub({ ...options, postgres, components: false });
    t.after(() => none.close());
    assert.equal(none.deps.componentAttempts, undefined);
    const records = await openAssemblyRuntimeRecords({ postgres });
    t.after(() => records.close());
    const config = { dataDir: records.dataDir, logDir: records.dataDir + '/logs', host: '127.0.0.1', port: 0, database: records.database, limits: { ...records.config.limits } };
    const forCommand = await assembleHub(config, records, { command: true, requireVaultKey: false, requireOsIsolation: false, components: [spy('never-started').factory], log: () => {} });
    t.after(() => forCommand.deps.close?.());
    assert.equal(forCommand.deps.componentAttempts, undefined);
  });
});
