// The run port of a hosted component (component-runs.ts): the grant the component declared is the whole of its authority. A start outside
// it never reaches the engine; one inside it reaches the engine with the call authority of that one pack and no session of its own;
// a run read back must be of the granted pack.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RecordsError, type Principal } from '../../records/api.ts';
import type { CallContext, RunDetail, RunGrant } from '../../ports.ts';
import { createComponentRuns, type EngineRuns } from './component-runs.ts';

const GRANT: RunGrant = { pack: 'booking-flow', parameter: 'action', values: ['acquire', 'release'] };
const member: Principal = { id: 'usr_0123456789abcdefghjkmnpqrs', name: '合成成员', role: 'user' };

function fakeEngine(): { engine: EngineRuns; started: Array<{ user: Principal; input: unknown; context: CallContext }> } {
  const started: Array<{ user: Principal; input: unknown; context: CallContext }> = [];
  const runs = new Map<string, { pack: string }>([['run_of_the_grant', { pack: 'booking-flow@1.0.0' }], ['run_of_another_pack', { pack: 'other-flow@1.0.0' }]]);
  const engine: EngineRuns = {
    async startRun(user, input, context) {
      started.push({ user, input, context });
      return { call_result: 'ok', errors: [] } as never;
    },
    async getRun(_user, run) {
      const found = runs.get(run);
      return found === undefined ? null : ({ run: { pack: found.pack } } as unknown as RunDetail);
    },
  };
  return { engine, started };
}

const refusal = (error: unknown): boolean => error instanceof RecordsError && error.code === 'SOURCE_NOT_PERMITTED';

test('a start inside the grant reaches the engine with the authority of that one pack and no session of its own', async () => {
  const { engine, started } = fakeEngine();
  const port = createComponentRuns(engine, GRANT);
  await port.startRun(member, { pack: 'booking-flow', parameters: { action: 'acquire', bed: 'bed-a' } } as never);
  await port.startRun(member, { pack: 'booking-flow@1.0.0', predecessor: 'run_x', parameters: { action: 'release', booking: 'run_x' } } as never);
  assert.equal(started.length, 2);
  for (const call of started) {
    assert.equal(call.user, member, 'the member the component named, as given');
    assert.deepEqual(call.context.authority, { pack: 'booking-flow' });
    assert.equal(call.context.sessionId, null);
    assert.match(call.context.traceId, /^[0-9a-f]{32}$/);
  }
});

test('a start outside the grant never reaches the engine: another pack, another value, a missing value, a personal space', async () => {
  const { engine, started } = fakeEngine();
  const port = createComponentRuns(engine, GRANT);
  for (const input of [
    { pack: 'other-flow', parameters: { action: 'acquire' } },
    { pack: 'booking-flow-extra', parameters: { action: 'acquire' } },
    { pack: 'booking-flow', parameters: { action: 'register' } },
    { pack: 'booking-flow', parameters: { action: ['acquire'] } },
    { pack: 'booking-flow', parameters: {} },
    { pack: 'booking-flow' },
    { pack: 'booking-flow', pack_space: 'usr_0123456789abcdefghjkmnpqrs', parameters: { action: 'acquire' } },
  ]) {
    await assert.rejects(port.startRun(member, input as never), refusal, JSON.stringify(input));
  }
  assert.equal(started.length, 0);
  // The team space is the default space and is named the same way.
  await port.startRun(member, { pack: 'booking-flow', pack_space: 'team', parameters: { action: 'release' } } as never);
  assert.equal(started.length, 1);
});

test('a component with no grant, and an assembly with no engine, start nothing and read nothing', async () => {
  const { engine, started } = fakeEngine();
  const input = { pack: 'booking-flow', parameters: { action: 'acquire' } } as never;
  for (const port of [createComponentRuns(engine, undefined), createComponentRuns(undefined, GRANT), createComponentRuns(undefined, undefined)]) {
    await assert.rejects(port.startRun(member, input), refusal);
    assert.equal(await port.getRun(member, 'run_of_the_grant'), null);
  }
  assert.equal(started.length, 0);
});

test('a run is read back only when it is a run of the granted pack', async () => {
  const { engine } = fakeEngine();
  const port = createComponentRuns(engine, GRANT);
  assert.equal((await port.getRun(member, 'run_of_the_grant'))?.run.pack, 'booking-flow@1.0.0');
  assert.equal(await port.getRun(member, 'run_of_another_pack'), null);
  assert.equal(await port.getRun(member, 'run_unknown'), null);
});
