// Story step 12: the final tool reads the real Hub's settled jobs and puts previously delivered scopes together.
// The device gateway and written plans are scripted as in the other compile stories. A resumed final delivery
// must still account for the original executed workbooks and the bytes it delivered.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { sha256Hex } from '../../hub/records/api.ts';
import { initialSchedule, recordDelivery, type Selection } from '../../packs/workflow/case-compile/functions/compile-schedule.ts';
import { COMPILE_SKIP, autoids, closeCompileBed, lastJsonLine, openCompileBed, standardCases } from './support/compile.ts';

test('S12 final delivery binds the two previously delivered scopes to their executed workbooks and checks the completed file on resume', { skip: COMPILE_SKIP, timeout: 300_000 }, async () => {
  const bed = await openCompileBed();
  const booking = await bed.book();
  assert.equal(booking.answer.isError, false, booking.answer.text);
  const folder = await mkdtemp(join(bed.scratch, 'scope-delivery-'));
  const ids = autoids(2), cases = standardCases(ids);
  const selection: Selection = { source: '', groups: ids.map(id => [id]), cases: ids, excluded: [], skipped: { duplicates: [], unnumbered: 0 } };
  try {
    let schedule: ReturnType<typeof initialSchedule> | undefined;
    const submitted: Array<{ run: string; digest: string }> = [];
    for (const [slot, autoid] of ids.entries()) {
      const directory = slot === 0 ? '' : 'compile-scopes/2';
      await mkdir(join(folder, directory), { recursive: true });
      const scope = { words: 'Synthetic scope ' + (slot + 1), cases: [autoid] };
      const compile = await bed.startCompile({ cases, booking: booking.run, scope });
      assert.ok(compile.planRun && compile.recomposition, JSON.stringify(compile.started.errors));
      assert.equal((await bed.handIn(compile)).acceptance, 'accepted');
      const verification = await bed.verify(compile);
      const job = await bed.settle(verification);
      assert.deepEqual(job.rows?.map(row => [row.item, row.verdict]), [[autoid, 'pass']]);
      submitted.push({ run: verification.run, digest: sha256Hex(verification.workbook) });
      const record = {
        schema: 'open-compile@1', ready: true, judge: 'model',
        plan_run: compile.planRun, recompose_run: compile.recomposition.run,
        product: bed.product.names[0]!, build: bed.site.RELEASED, booking: booking.run,
        booking_acquired: true, inventory: 'doc:doc:bed-topology', subject: compile.subject,
      };
      const open = join(directory, 'open-compile.json'), delivery = join(directory, 'delivery-1');
      if (slot === 0) {
        selection.source = compile.subject;
        schedule = initialSchedule(record, selection);
      }
      await writeFile(join(folder, open), JSON.stringify({ ...record, ...(slot === 0 ? { selection } : {}) }));
      const notes = join(directory, 'notes.json');
      await writeFile(join(folder, notes), JSON.stringify({ cases: {} }));
      const delivered = await bed.inFolder(folder, 'assemble-delivery.ts', ['--hub', '%HUB_URL%', '--runs', verification.run, '--recompose', compile.recomposition.run, '--notes', notes, '--open', open, '--out', delivery, '--keep-input', 'yes', '--keep-booking', 'yes'], bed.member);
      assert.equal(delivered.code, 0, delivered.stderr + delivered.stdout);
      const receipt = await readFile(join(folder, delivery, 'delivery.json'));
      const summary = JSON.parse(receipt.toString());
      assert.equal(summary.incomplete, false);
      assert.equal(sha256Hex(await readFile(join(folder, delivery, 'case.xlsx'))), submitted[slot].digest);
      assert.equal(sha256Hex(await readFile(join(folder, delivery, 'delivery-input.json'))), summary.input.sha256);
      schedule = recordDelivery(schedule!, { plan_run: compile.planRun, recompose_run: compile.recomposition.run, cases: [{ autoid, stage: 'delivered' }] }, { path: delivery, sha256: sha256Hex(receipt) });
    }
    const indexPath = join('compile-scopes', 'index.json');
    await writeFile(join(folder, indexPath), JSON.stringify(schedule));
    const args = ['--hub', '%HUB_URL%', '--index', indexPath, '--open', 'open-compile.json', '--state', 'pipeline.json', '--out', 'delivery-final'];
    const deliver = (bookingArgs = ['--keep-booking', 'yes']) => bed.inFolder(folder, 'assemble-scopes.ts', [...args, ...bookingArgs], bed.member);
    const final = join(folder, 'delivery-final');
    // An earlier final delivery without this compile's recovery record is not removed.
    await mkdir(final);
    const previous = JSON.stringify({ schema: 'case-delivery@1', scopes: [], name: 'previous delivery' });
    await writeFile(join(final, 'delivery.json'), previous);
    assert.notEqual((await deliver()).code, 0);
    assert.equal(await readFile(join(final, 'delivery.json'), 'utf8'), previous);
    await rm(final, { recursive: true });
    const delivered = await deliver();
    assert.equal(delivered.code, 0, delivered.stderr + delivered.stdout);
    const answer = lastJsonLine(delivered.stdout) as { totals: Record<string, number>; files: Record<string, string>; booking: { state: string }; delivery_reply: string };
    assert.deepEqual(answer.totals, { cases: 2, accepted: 2, failed: 0, unsettled: 0, unrun: 0 });
    assert.equal(answer.booking.state, 'kept');
    assert.deepEqual((await readdir(final)).sort(), Object.keys(answer.files).sort());
    const receipt = JSON.parse(await readFile(join(final, 'delivery.json'), 'utf8'));
    assert.deepEqual(receipt.pass_volume.composed_of.map((row: { run: string; sha256: string }) => ({ run: row.run, digest: row.sha256 })), submitted);
    assert.equal(receipt.pass_volume.executed_as_whole, false);
    for (const part of receipt.pass_volume.composed_of) {
      assert.equal(part.delivery, schedule!.scopes[part.scope - 1].delivery);
      assert.equal(sha256Hex(await readFile(join(folder, part.delivery, part.file))), part.sha256);
    }
    assert.equal(receipt.pass_volume.sha256, sha256Hex(await readFile(join(final, 'case.xlsx'))));
    const again = await deliver();
    assert.equal(again.code, 0, again.stderr);
    assert.deepEqual(lastJsonLine(again.stdout), answer);
    assert.equal(bed.gateway.submissions.length, 2);
    assert.ok((await bed.held()).length > 0);
    // Resume from the state at interruption after renaming the directory but before recording the final result.
    // Its recovery record contains the same bytes the real tool wrote in the first delivery.
    const finalRecord = JSON.parse(await readFile(join(folder, indexPath), 'utf8'));
    const { final: saved, ...beforeFinal } = finalRecord;
    const baseAnswer = { ...saved.answer, reply: answer.delivery_reply };
    for (const key of ['booking', 'bookings', 'message', 'delivery_reply']) delete baseAnswer[key];
    const recovery = join(folder, 'compile-scopes', 'final-reads');
    await mkdir(recovery, { recursive: true });
    await writeFile(join(recovery, 'output.json'), JSON.stringify({ index: sha256Hex(Buffer.from(JSON.stringify(beforeFinal))), sha256: saved.sha256, answer: baseAnswer }));
    await writeFile(join(folder, indexPath), JSON.stringify(beforeFinal));
    const resumed = await deliver();
    assert.equal(resumed.code, 0, resumed.stderr);
    assert.deepEqual(lastJsonLine(resumed.stdout), answer);
    for (const [name, digest] of Object.entries(answer.files)) assert.equal(sha256Hex(await readFile(join(final, name))), digest);

    // A later launch may explicitly release the original booking, and then settle a new booking of its own,
    // without changing the delivered files or dispatching another workbook.
    const released = await deliver(['--release-booking', 'yes']);
    assert.equal(released.code, 0, released.stderr);
    assert.equal((lastJsonLine(released.stdout) as { booking: { state: string } }).booking.state, 'released');
    assert.deepEqual(await bed.held(), []);
    const newBooking = await bed.book();
    assert.equal(newBooking.answer.isError, false, newBooking.answer.text);
    const repeated = await deliver(['--booking', newBooking.run, '--booking-acquired', 'yes']);
    assert.equal(repeated.code, 0, repeated.stderr);
    const settlements = (lastJsonLine(repeated.stdout) as { bookings: Array<{ run: string; state: string }> }).bookings;
    assert.deepEqual(settlements.map(({ run, state }) => [run, state]), [[booking.run, 'released_before'], [newBooking.run, 'released']]);
    assert.deepEqual(await bed.held(), []);
    for (const [name, digest] of Object.entries(answer.files)) assert.equal(sha256Hex(await readFile(join(final, name))), digest);

    // A completed receipt with a changed workbook is no longer a verified delivery.
    await writeFile(join(final, 'case.xlsx'), 'changed');
    const changed = await deliver();
    assert.notEqual(changed.code, 0);
    assert.equal(bed.gateway.submissions.length, 2);
  } finally {
    await bed.release(booking.run);
    await closeCompileBed();
  }
});
