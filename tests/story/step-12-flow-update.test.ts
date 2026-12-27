// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): what a compile needs is brought up to date before it begins (the owner's word of 2026-12-27).
//
// Circle installs the packs of the Hub when it connects, and the Hub tells a client that stays connected nothing of a pack that is published later. The launch then stopped at the first pack that differed and
// asked the user to install it, and gave the test environment back that it had booked for itself. That the component of an environment was old nobody saw: one served for twelve days after its successor was made,
// and when it was replaced by hand a compile stood still for three hours.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-update.test.ts
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { COMPILE_SKIP, autoids, sleep, standardCases } from './support/compile.ts';
import { componentKit, librariesKit } from './support/component.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

test('S12 whole flow: the packs of the member and the component of the environment are older than what the Hub has in use; the first launch keeps its booking and names the packs, the next one replaces the component, registers its rule, says which test host lacks a library, and goes through to the delivery', { skip: COMPILE_SKIP, timeout: 1_500_000 }, async () => {
  const cases = standardCases(autoids(2)), { component, calls } = bed.gateway, old = component.release;
  const needs = { 'case-compile': await bed.newerPack({ installed: false }) };
  const kit = await bed.newerKit(componentKit('20300102-1', needs)), set = await bed.newerKit(librariesKit('synthetic-set', '20300102-1', ['alpha-lib', 'beta-lib']));
  component.lacks.set('server0', ['beta-lib']);
  const recompose = join(bed.scratch, 'recompose', 'pack.json');
  writeFileSync(recompose, JSON.stringify({ ...json(recompose), version: '1.0.0' }));
  const booked = await bed.book();
  assert.equal(booked.answer.isError, false, booked.answer.text);

  const first = await runCompileFlow(bed, { cases, booking: booked.run });
  assert.deepEqual([first.result.status, first.result.kind, first.agents], ['stopped', 'skill_other', []], JSON.stringify(first.result).slice(0, 1500));
  assert.deepEqual([...new Set((await bed.held()).map((row) => row.run))], [booked.run], 'the environment that the launch booked is still its own');
  assert.equal(component.installations.length, 0, 'what needs the newer workflow is not installed for the older one');

  // What the client of the member does with `next`.
  const packs = [...String(first.result.next).matchAll(/([a-z-]+)@([\d.]+) \(digest ([0-9a-f]{64})\)/g)];
  assert.deepEqual(packs.map(([, id]) => id), ['recompose', 'case-compile'], String(first.result.next));
  for (const [, id, version, digest] of packs) await bed.installPack(id + '@' + version, digest!);

  const second = await runCompileFlow(bed, { cases, folder: first.folder, booking: booked.run });
  assert.deepEqual([second.result.status, second.result.totals, second.submissions], ['done', all(2), [2]], JSON.stringify(second.result).slice(0, 1500));
  assert.deepEqual([component.release, component.kit, component.installations.map((one) => one.kit)], [kit.release, kit.sha256, [kit.sha256, set.sha256]], 'the component ' + old + ' was replaced, once, and the libraries were installed after it, once');
  assert.equal(second.said.filter((line) => line.includes('测试主机 server0 缺 beta-lib')).length, 1, second.said.join('\n'));
  assert.equal((await bed.registeredRule()).original.contract_sha256, component.contract, 'the rule that is registered is that of the component that serves');
  assert.deepEqual(await bed.held(), [], 'and the environment is given back after the delivery');

  // The next launch tries that host again. Where nothing differs any more, one asks the gateway once and installs nothing.
  component.lacks.clear();
  const third = await runCompileFlow(bed, { cases: standardCases(autoids(1)) });
  assert.deepEqual([third.result.status, component.installations.length], ['done', 3], JSON.stringify(third.result).slice(0, 1500));
  const asked = calls.component, fourth = await runCompileFlow(bed, { cases: standardCases(autoids(1)) });
  assert.deepEqual([fourth.result.status, component.installations.length, calls.component - asked], ['done', 3, 1], JSON.stringify(fourth.result).slice(0, 1500));

  // On 2026-12-26 it was a compile under way that stood still over a component that had fallen behind. The launch that goes on with it brings the component up to date too, and what had passed is not written again.
  const more = standardCases(autoids(2)), kept = await bed.book(), halted = await runCompileFlow(bed, { cases: more, booking: kept.run, keepBooking: true, fail: [{ batch: 1, at: 0, rounds: 1 }], interrupt: { scope: 1, tool: 'pipeline.ts', command: "' rework " } });
  assert.equal(halted.result.status, 'stopped', JSON.stringify(halted.result).slice(0, 1500));
  const newer = await bed.newerKit(componentKit('20300103-1', needs)), last = await runCompileFlow(bed, { cases: more, folder: halted.folder, booking: kept.run });
  assert.deepEqual([last.result.status, component.kit, component.installations.length, last.agents.filter((label) => label.startsWith('编写 ')).length], ['done', newer.sha256, 4, 1], JSON.stringify(last.result).slice(0, 1500));
});

test('S12 whole flow: as long as an update that an earlier launch began is at work, neither a launch that fails nor the word of the user to stop gives the environment away', { skip: COMPILE_SKIP, timeout: 300_000 }, async () => {
  // Both gave the booking back while the gateway was being exchanged, and the next member could have booked the environment at once.
  const cases = standardCases(autoids(1)), { component } = bed.gateway, before = component.installations.length;
  await bed.newerKit(componentKit('20300104-1'));
  const booking = (await bed.book()).run, folder = mkdtempSync(join(bed.scratch, 'cut-'));
  writeFileSync(join(folder, 'scope.md'), '# 合成\n');
  const update = (more: string[]) => new Promise<string>((done) => { execFile(process.execPath, [join(bed.scratch, 'case-compile', 'tools', 'update-environment.ts'), '--hub', bed.world.hub.mcpUrl, '--booking', booking, '--begins', 'yes', ...more], { encoding: 'utf8', cwd: folder }, (_error, out) => done(out)).stdin!.end(bed.member.token + '\n'); });
  component.working = true;
  // The launch whose client went away had begun the update and handed it in.
  const { updated } = JSON.parse(await update([])) as { updated: string };
  await update(['--updated', updated, '--wait', '1']);
  for (let i = 0; i < 100 && component.installations.length === before; i++) await sleep(100);
  assert.equal(component.installations.length, before + 1, 'the gateway installs');

  const holders = async () => [...new Set((await bed.held()).map((row) => row.run))];
  const failed = await runCompileFlow(bed, { cases, booking, interrupt: { scope: 1, tool: 'update-environment.ts', command: '--wait' } });
  assert.deepEqual([failed.result.status, await holders()], ['stopped', [booking]], JSON.stringify(failed.result).slice(0, 1500));
  assert.match(String(failed.result.reason), /更新可能还在进行，测试环境的预订还留着/);
  const stopped = await runCompileFlow(bed, { cases, booking, stop: true });
  assert.deepEqual(await holders(), [booking], JSON.stringify(stopped.result).slice(0, 1500));
  assert.match(JSON.stringify(stopped.result), /测试环境的更新还没有做完/);
  component.working = false;
});
