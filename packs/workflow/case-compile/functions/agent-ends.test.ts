import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assignmentKey, endedRows, freshEnds, freshHook, giveUp, handBack, kindOf, pauseOf, pending, permitsRestart, recordAnalysisRefusal, recordEnd, recordWave,
  shouldBlockStart, shouldBlockStop, structuralEnd, type Assignment, type End,
} from './agent-ends.ts';

const assignment: Assignment = { plan_run: 'run_synthetic', case: '03', scope: 1, stage: 'write', attempt: 1, round: 1, retried: null,
  label: '编写 03', type: 'case-compile:compile-writer', state: 'pipeline.json' };
const none: End = { kind: 'none', model: 'circle-session', elapsed_s: 3, limit_s: null };

test('an assignment is bound to its current run, case, stage, attempt, round and retry', () => {
  for (const changed of [{ plan_run: 'run_other' }, { case: '04' }, { stage: 'audit' as const }, { attempt: 2 }, { round: 2 }, { retried: 'run_synthetic' }])
    assert.notEqual(assignmentKey(assignment), assignmentKey({ ...assignment, ...changed }));
});

test('registered end kinds preserve the duration threshold and leave rejection distinct', () => {
  assert.equal(kindOf(false, 61, null), 'none');
  assert.equal(kindOf(false, 59.99, 60), 'none');
  assert.equal(kindOf(false, 60, 60), 'duration');
  assert.equal(kindOf(true, 60, 60), 'rejected');
});

test('a hand-back closes only its own pending assignment, while a later attempt starts separate history', () => {
  const state = freshEnds();
  recordEnd(state, assignment, none);
  recordEnd(state, { ...assignment, case: '04' }, none);
  assert.deepEqual(endedRows(pending(state)).map(row => row.dispatches), [2, 2]);
  handBack(state, assignmentKey(assignment), assignment.type);
  assert.deepEqual(pending(state).map(row => row.case), ['04']);
  assert.equal(state.handbacks[assignment.type], 1);
  assert.equal(recordEnd(state, { ...assignment, attempt: 2 }, none).ends.length, 1);
});

test('the six empty returns are counted across launches and a hand-back resets the count', () => {
  const state = freshEnds();
  for (let n = 1; n <= 6; n++) assert.equal(recordWave(state, 0), n === 6);
  assert.equal(pauseOf(0), 0);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(pauseOf), [60, 120, 180, 240, 300, 300]);
  assert.equal(recordWave(state, 2), false);
  assert.equal(state.waves, 0);
});

test('give-up requires two ends of an analysis or two duration ends of a writer with the same model and limit', () => {
  const state = freshEnds(), duration: End = { ...none, kind: 'duration', limit_s: 60, elapsed_s: 60 };
  assert.equal(giveUp(recordEnd(state, assignment, duration)), false);
  assert.equal(giveUp(recordEnd(state, assignment, { ...duration, model: 'retry-model' })), false);
  assert.equal(giveUp(recordEnd(state, assignment, { ...duration, model: 'retry-model' })), true);
  const analysis = { ...assignment, stage: 'analysis' as const };
  assert.equal(giveUp(recordEnd(state, analysis, none)), false);
  assert.equal(giveUp(recordEnd(state, analysis, none)), true);
  const audit = { ...assignment, stage: 'audit' as const };
  recordEnd(state, audit, duration);
  assert.equal(giveUp(recordEnd(state, audit, duration)), false);
});

test('a rejected call is structural only before any hand-back of its type, after draining the others', () => {
  const state = freshEnds();
  const row = recordEnd(state, assignment, { ...none, kind: 'rejected' });
  assert.equal(structuralEnd(state, [row]), row);
  handBack(state, 'another-assignment', assignment.type);
  assert.equal(structuralEnd(state, [row]), undefined);
});

test('a redispatch token applies to one return and the hook blocks a missing restart once', () => {
  const state = freshEnds(), hook = freshHook();
  state.returned = 'redispatch'; state.returns = 2;
  assert.equal(permitsRestart(state, 1), false);
  assert.equal(permitsRestart(state, 2), true);
  assert.equal(shouldBlockStop(state, hook, true, false), false);
  assert.equal(shouldBlockStop(state, hook, false, true), false);
  assert.equal(shouldBlockStop(state, hook, false, false), true);
  hook.told_returns = 2;
  assert.equal(shouldBlockStop(state, hook, false, false), false);
  state.returned = null;
  assert.equal(permitsRestart(state, 2), false);
});

test('the restart guard blocks only a program-bound stop in the current user turn', () => {
  const state = freshEnds(), hook = freshHook();
  state.returned = 'stopped'; state.stop = { kind: 'no_progress', user_seq: hook.user_seq };
  assert.equal(shouldBlockStart(state, hook, false), true);
  assert.equal(shouldBlockStart(state, hook, true), false);
  hook.user_seq++;
  assert.equal(shouldBlockStart(state, hook, false), false);
  state.stop = null;
  assert.equal(shouldBlockStart(state, hook, false), false);
});

test('a returned analysis refused by its note gate counts before or after an interrupted call', () => {
  const a = { ...assignment, stage: 'analysis' as const, type: 'failure-attribution:failure-attributor' };
  const state = freshEnds();
  assert.equal(giveUp(recordAnalysisRefusal(state, a, 'synthetic rejected evidence')), false);
  const later = recordEnd(state, a, none);
  assert.equal(giveUp(later), true);
  assert.deepEqual(later.analysis_refusals, ['synthetic rejected evidence']);

  const restarted = freshEnds();
  assert.equal(giveUp(recordEnd(restarted, a, none)), false);
  const refused = recordAnalysisRefusal(restarted, a, 'synthetic rejected evidence');
  assert.equal(refused.given_up, true);
  assert.equal(refused.open, false);
  assert.equal(refused.ends.length, 1);
});
