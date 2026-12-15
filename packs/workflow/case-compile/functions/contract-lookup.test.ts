import assert from 'node:assert/strict';
import { test } from 'node:test';
import BLOCKS from '../tables/blocks-format.json' with { type: 'json' };
import { BULK_METHODS, contractFixture, hostLiterals, LITERALS, methodSource, signContract } from '../testing/contract-lookup-fixture.ts';
import { frozenSlots } from '../testing/frozen-run.ts';
import { callBoundaryGaps } from './call-boundaries.ts';
import { CONTRACT_BOUNDS, lookupBlock, lookupMethod, lookupMethods, type BlockSource } from './contract-lookup.ts';
import type { PlanSlots } from './slots.ts';
import { CallFailure } from './text.ts';

const fixture = contractFixture();
const source = methodSource(fixture);
const entryIndex = (object: string, method: string): number => fixture.contract.entries.findIndex((row: { e: string; f: string }) => row.e === object && row.f === method);
const lines = (answer: string): string[] => answer.split('\n');
const hasLine = (answer: string, text: string): void => assert.ok(lines(answer).includes(text), `missing line: ${text}\n${answer}`);
const lineWith = (answer: string, text: string): string => { const found = lines(answer).find((line) => line.includes(text)); assert.ok(found !== undefined, `no line with: ${text}\n${answer}`); return found; };
const noLine = (answer: string, text: string): void => assert.ok(!lines(answer).some((line) => line.includes(text)), `unexpected: ${text}`);
const reference = (file: 'contract' | 'profile' | 'inventory'): string => source.files[file].reference!;
const refused = (call: () => unknown, check: (error: CallFailure) => boolean, label = ''): void => assert.throws(call, (error) => error instanceof CallFailure && error.category === 'invalid_parameters' && check(error), label);

test('a usable method says so, then its signature, the G, H and I columns as the contract states them, and where it implements', () => {
  const answer = lookupMethod(source, 'widget-seat.configure');
  assert.equal(lines(answer)[0], '# Method widget-seat.configure: The contract enables it, this profile opens it, and a plan may call it.');
  hasLine(answer, '# Object widget-seat: type WidgetSeat, contract status enabled.');
  hasLine(answer, '# Signature: (line, auth_token=<redacted>); required line; optional auth_token.');
  hasLine(answer, '# Dispatch: direct_method_call; implementation fixture.configure (fixture/runtime.py line 21).');
  hasLine(answer, '# column G (FixtureData): one device command line as text');
  hasLine(answer, '# column H (FixtureOutput): stores the returned text');
  hasLine(answer, '# column I (FixtureInput): the saved text replaces {} in G');
  hasLine(answer, '# Status source: project_policy:excel-authoring-v1');
  assert.ok(answer.endsWith('\n') && !answer.endsWith('\n\n'));
});

test('the parameters are listed with the role the profile opened them with and the type the contract declares, and a redacted one says it may not be written', () => {
  const answer = lookupMethod(source, 'widget-seat.configure');
  hasLine(answer, '#   line: required (kind positional_only); role device_cli; type string (contract type text)');
  hasLine(answer, '#   auth_token: optional (default <redacted>); redacted credential; do not write it into the plan; type string (contract type text)');
  const host = lookupMethod(source, 'widget-host.shell');
  hasLine(host, '#   command: required; role host_shell; type string (contract type text)');
  hasLine(host, '#   timeout: optional (default 10) (kind keyword_only); role runner_option; type int 1..8 (contract type channel)');
  hasLine(lookupMethod(source, 'widget-clock.pause'), '#   seconds: required; role wait; type int 1..300 (contract type seconds)');
});

test('the effect is listed with its budget and the commands it allows one by one', () => {
  const answer = lookupMethod(source, 'widget-seat.configure');
  hasLine(answer, '#   Effect effect_0: budget 10 (a plan is refused when the calls of this effect in one plan exceed the budget); roles device_cli, credential.');
  hasLine(answer, '#     Full commands allowed one by one (commands, 1 in all):');
  hasLine(answer, 'widget health interval 60');
});

test('a host method lists the programs and the full literal commands its effect allows, the literals word for word and no more than the bound', () => {
  const answer = lookupMethod(source, 'widget-host.shell');
  hasLine(answer, '#     Allowed program: probe (a word that starts with @ must be an address; one static line, with no shell expansion: $, backticks, or unquoted * ? [ ] { } ~ ; | & < >)');
  const all = hostLiterals();
  assert.equal(all.length, LITERALS);
  assert.ok(LITERALS > CONTRACT_BOUNDS.literals);
  assert.equal(CONTRACT_BOUNDS.literals, 40);
  hasLine(answer, `#     Literal commands allowed verbatim by the contract (a host command may equal one of them in full; ${LITERALS} in all, first ${CONTRACT_BOUNDS.literals} shown):`);
  const shown = lines(answer).filter((line) => line.startsWith('probe @192.0.2.90 name'));
  assert.deepEqual(shown, all.slice(0, CONTRACT_BOUNDS.literals));
  hasLine(answer, `#     ${LITERALS - CONTRACT_BOUNDS.literals} more are not listed. They start at item ${CONTRACT_BOUNDS.literals + 1} of sources/contract.json /effects/effect_1/allowed_literals.`);
  assert.match(lines(answer).at(-2)!, new RegExp(`cut: .*listed ${CONTRACT_BOUNDS.literals} of ${LITERALS} allowed literal commands`));
  hasLine(answer, '#   Effect effect_1: budget 10 (a plan is refused when the calls of this effect in one plan exceed the budget); roles host_shell, credential, runner_option.');
});

test('every place the answer rests on is cited with the reference of the file and the pointer into it, and the contract\'s own sources are listed', () => {
  const answer = lookupMethod(source, 'widget-host.shell');
  const at = entryIndex('widget-host', 'shell');
  const allowed = fixture.profile.allowed.findIndex((row: { object: string; method: string }) => row.object === 'widget-host' && row.method === 'shell');
  const device = fixture.inventory.beds[0].devices.findIndex((row: { name: string }) => row.name === 'client0');
  hasLine(answer, `# Sources: contract entry sources/contract.json at /entries/${at} (${reference('contract')}/json@1/p/entries/${at}); opened entry sources/profile.json at /allowed/${allowed} (${reference('profile')}/json@1/p/allowed/${allowed}); host method sources/profile.json at /hosts/0 (${reference('profile')}/json@1/p/hosts/0); device sources/inventory.json at /beds/0/devices/${device} (${reference('inventory')}/json@1/p/beds/0/devices/${device}).`);
  hasLine(answer, '# Sources the contract itself records for these grounds (quotations copied as written):');
  const row = fixture.contract.entries[at];
  hasLine(answer, `#   Source of the typed authority: ${row.typed_authority.source}`);
  hasLine(answer, `#   Source of effect effect_1: ${fixture.contract.effects.effect_1.source}`);
  hasLine(answer, `#   Source of role host_shell: ${fixture.contract.roles.host_shell.source}`);
  hasLine(answer, `#   Declaration of type channel: ${fixture.contract.types.channel.declaration.declaration}`);
  hasLine(lookupMethod(methodSource(fixture, { references: false }), 'widget-host.shell'), `# Sources: contract entry sources/contract.json at /entries/${at}; opened entry sources/profile.json at /allowed/${allowed}; host method sources/profile.json at /hosts/0; device sources/inventory.json at /beds/0/devices/${device}.`);
});

test('the seat of a device object and of a host method come from the profile and the bed manifest, with the device\'s addresses', () => {
  hasLine(lookupMethod(source, 'widget-seat.configure'), '# Seat: object widget-seat is device dut0 (ordinal 0, load-balancer); addresses 192.0.2.10/26, 192.0.2.74/26, 2001:db8:1::10/64 on test bed bed-a.');
  hasLine(lookupMethod(source, 'widget-host.shell'), '# Seat: host method widget-host.shell is device client0 (client); addresses 192.0.2.80/26 on test bed bed-a.');
  hasLine(lookupMethod(source, 'widget-check.literal'), "# Seat: this profile's seats and hosts do not name widget-check.literal, so it is not a device on the test bed.");
});

test('a method of the contract that the profile did not open says so, with the reason the profile records and the way it cites it', () => {
  const answer = lookupMethod(source, 'widget-seat.spare');
  assert.equal(lines(answer)[0], '# Method widget-seat.spare: The contract enables it, but this profile does not open it. The Hub refuses a plan that calls it, because the method is outside the set both the contract and the published profile allow.');
  hasLine(answer, '# This profile does not open it (sources/profile.json at /unopened/0):');
  hasLine(answer, '#   Parameter line: synthetic: the method is not reviewed; reason: synthetic: the integrator has not read the method; next: synthetic: review it and open it in the next publication');
  hasLine(answer, "# Signature: (line, key='cert/a.pem'); required line; optional key.");
  noLine(answer, '# Parameters (');
  noLine(answer, '#   Effect ');
  const quiet = lookupMethod(source, 'widget-seat.credential');
  hasLine(quiet, '# This profile does not open it, and unopened records no reason.');
  hasLine(quiet, '# The contract gives it no typed authority (typed_authority).');
});

test('a certification candidate the contract does not promote is not an enabled method for the Hub, and one it promotes is usable and says why', () => {
  const candidate = lookupMethod(source, 'widget-seat.candidate');
  assert.equal(lines(candidate)[0], '# Method widget-seat.candidate: The contract lists it as a certification candidate (certification_candidate) and has not promoted it. The Hub does not treat it as an enabled method, and refuses a plan that calls it.');
  hasLine(candidate, '# Status source: project_policy:excel-authoring-v1');
  noLine(candidate, 'the contract promoted');
  const promoted = lookupMethod(source, 'widget-seat.promoted');
  assert.equal(lines(promoted)[0], '# Method widget-seat.promoted: The contract enables it, this profile opens it, and a plan may call it.');
  hasLine(promoted, `# This is a certification candidate the contract promoted (promotions item 1, device_receipt_set:${'e'.repeat(64)}): the final release replay is the dispatch of a workbook that uses it`);
});

test('a disabled method and an internal one say which, with the reasons the contract records, and send the writer to the object\'s open methods', () => {
  const disabled = lookupMethod(source, 'widget-disabled.cycle');
  assert.equal(lines(disabled)[0], '# Method widget-disabled.cycle: The contract disables it. A plan may not call it.');
  hasLine(disabled, '# Object widget-disabled: type WidgetSeat, contract status disabled: synthetic unavailable object.');
  hasLine(disabled, '# Status source: project_policy:excel-authoring-v1; synthetic unavailable object');
  hasLine(disabled, "# Next: --methods 'widget-disabled' lists the methods this profile opens for this object. Meet the original requirement with an opened method, and write the correspondence into the plan notes.");
  const internal = lookupMethod(source, 'widget-seat.hidden');
  assert.equal(lines(internal)[0], '# Method widget-seat.hidden: The contract marks it internal. A plan may not call it.');
  noLine(internal, 'column G');
});

test('a cell method says it is one, what it returns and the policy of the values it selects; other methods say which the cell methods are', () => {
  const answer = lookupMethod(source, 'widget-seat.table_cell');
  hasLine(answer, '# Cell method: yes (registered in runtime.block_model.cell_methods). A SELECT_CELL block uses it as call.');
  hasLine(answer, '# Output: the executor rules (runtime.block_model.output_methods) record its return as cell_text.');
  hasLine(answer, '# Cell-value policy (contract cell_effect): ascii-cell-value@1; allowed characters abc.-; length 1..128; budget 256; it does not call a device (device_calls is false).');
  hasLine(answer, '#   conditions: optional (kind var_positional); role cell_selection; type string (contract type cell_string)');
  hasLine(answer, '#   column: required (kind keyword_only); role cell_selection; type int (contract type cell_int)');
  const other = lookupMethod(source, 'widget-seat.configure');
  hasLine(other, '# Cell method: no. Cell methods this executor registers: widget-seat.table_cell.');
  hasLine(other, '# Output: the executor rules (runtime.block_model.output_methods) record its return as raw_text, so it can be the call of an observe block (a block that needs the raw output).');
  hasLine(lookupMethod(source, 'widget-clock.pause'), '# Output: the executor rules do not register it as producing full raw output, so it cannot be the call of an observe block.');
});

test('the single-cell input is told with the first positional parameter it fills, and only where the rules register it', () => {
  hasLine(lookupMethod(source, 'widget-seat.configure'), "# Single-cell input: the executor rules register cell_inputs. input_register on a CONFIG or STEP block may fill {} (or {0}) in the first positional parameter with the selected cell. This method's first positional parameter is line.");
  const without = contractFixture();
  without.contract.runtime.block_model.cell_inputs = false;
  without.contract = signContract(without.contract);
  hasLine(lookupMethod(methodSource(without), 'widget-seat.configure'), '# Single-cell input: the executor rules do not register single-cell input (cell_inputs), so input_register cannot be used.');
  const old = contractFixture();
  delete old.contract.runtime.block_model;
  old.contract = signContract(old.contract);
  old.profile.block_model = false;
  const legacy = lookupMethod(methodSource(old), 'widget-seat.configure');
  hasLine(legacy, '# Cell methods and output: this contract has no runtime.block_model, so a plan cannot use blocks.');
  noLine(legacy, 'Single-cell input');
});

test('the access levels the contract says a method\'s prompt refuses are told with their source', () => {
  hasLine(lookupMethod(source, 'widget-seat.configure'), "# Access levels this method's prompt refuses (contract refused_access, source fixture/runtime.py): LEVEL_X, LEVEL_Y. A command whose level in the command tree is one of these cannot be sent with this method.");
  noLine(lookupMethod(source, 'widget-host.shell'), 'prompt refuses');
});

test('what the lookup calls usable is exactly what the Hub\'s own call boundary lets a plan call, for every method of the contract', () => {
  let usable = 0;
  for (const row of fixture.contract.entries as Array<{ e: string; f: string }>) {
    const said = lines(lookupMethod(source, `${row.e}.${row.f}`))[0]!.endsWith('The contract enables it, this profile opens it, and a plan may call it.');
    const gaps = callBoundaryGaps(source.contract, source.profile, { bucket: 'bed-a', blocks: [], steps: [{ object: row.e, method: row.f, args: ['x'], keywords: {} }], expects: [], replacements: [] } as unknown as PlanSlots);
    assert.equal(gaps.length === 0, said, `${row.e}.${row.f}: the lookup says ${said ? 'usable' : 'not usable'}, the Hub's boundary says ${gaps.length === 0 ? 'allowed' : gaps[0]!.message}`);
    if (said) usable++;
  }
  assert.equal(usable, 6, 'the fixture has six usable methods: configure, shell, literal, pause, table_cell and promoted');
});

test('a method that is not there is an answer: the objects it could be on, or the names of the object that start the same', () => {
  const unknownObject = lookupMethod(source, 'widget-sea.configure');
  assert.match(unknownObject, /^# The contract has no object widget-sea\./m);
  hasLine(unknownObject, '# Objects starting with widget-sea: widget-seat.');
  hasLine(unknownObject, '# Objects in the contract (6): widget-seat, widget-host, widget-check, widget-clock, widget-disabled, widget-bulk.');
  const unknownMethod = lookupMethod(source, 'widget-seat.conf');
  assert.match(unknownMethod, /^# Object widget-seat has no method conf\./m);
  hasLine(unknownMethod, '# Methods starting with conf: widget-seat.configure (plan-writable).');
  const none = lookupMethod(source, 'widget-seat.zzz');
  hasLine(none, '# Methods starting with zzz: none.');
  hasLine(none, "# Next: --methods 'widget-seat' lists the methods this profile opens for this object.");
  hasLine(lookupMethod(source, 'widget-seat.Configure'), "# Method names are case-sensitive; the contract does not fold case. This object's name is configure; the query wrote Configure.");
  hasLine(lookupMethod(source, 'widget-seat.c'), '# Methods starting with c: widget-seat.configure (plan-writable), widget-seat.candidate (unpromoted candidate), widget-seat.credential (not opened this run).');
  hasLine(lookupMethod(source, 'widget-seat.h'), '# Methods starting with h: widget-seat.hidden (internal).');
  hasLine(lookupMethod(source, 'widget-disabled.c'), '# Methods starting with c: widget-disabled.cycle (disabled).');
});

test('a value without the object is told by the objects that have a method of that name, and refused when no name matches', () => {
  hasLine(lookupMethod(source, 'configure'), '# configure is not <对象>.<方法>. Method configure exists on: widget-seat (plan-writable).');
  hasLine(lookupMethod(source, 'widget-seat'), "# widget-seat is an object in the contract. The form is <对象>.<方法>. --methods 'widget-seat' lists its methods.");
  refused(() => lookupMethod(source, 'nothing'), (error) => /<对象>\.<方法>/.test(error.fact) && /--method '<对象>\.<方法>'/.test(error.next_action));
  for (const bad of ['', ' ', 'a b.c', '.configure', 'widget-seat.', "widget-seat.'x'", 'a\nb.c']) refused(() => lookupMethod(source, bad), () => true, JSON.stringify(bad));
});

test('methods lists the methods of an object by what the contract and the profile make of them, the unopened with their reasons, and counts the rest', () => {
  const answer = lookupMethods(source, 'widget-seat');
  assert.equal(lines(answer)[0], '# Object widget-seat: type WidgetSeat, contract status enabled.');
  hasLine(answer, '# Seat: object widget-seat is device dut0 (ordinal 0, load-balancer); addresses 192.0.2.10/26, 192.0.2.74/26, 2001:db8:1::10/64 on test bed bed-a.');
  hasLine(answer, '# The contract lists 7 methods on widget-seat: 6 enabled, 0 disabled, 1 internal. The 6 enabled methods, split by this profile:');
  hasLine(answer, '# May be written into the plan (the contract enables them and this profile opens them, 3):');
  hasLine(answer, 'widget-seat.configure (line, auth_token=<redacted>)  [direct_method_call]');
  assert.ok(lines(answer).some((line) => line.startsWith('widget-seat.table_cell (output, *conditions, column, header=0)')));
  hasLine(answer, '# Enabled by the contract but not opened by this profile (2; a plan that calls them is refused):');
  assert.ok(lines(answer).some((line) => line.startsWith('widget-seat.spare ') && line.endsWith('  —  synthetic: the integrator has not read the method')));
  assert.ok(lines(answer).some((line) => line.startsWith('widget-seat.credential ') && line.endsWith('  —  the profile records no reason')));
  hasLine(answer, '# Certification candidates the contract has not promoted (1; the Hub does not treat them as enabled methods):');
  assert.ok(lines(answer).some((line) => line.startsWith('widget-seat.candidate ')));
  noLine(answer, 'widget-seat.hidden');
  hasLine(answer, "# Disabled (0) and internal (1) methods are not listed one by one. --method 'widget-seat.<方法>' reads one method's status and reason.");
  hasLine(answer, '# Objects in the contract (6): widget-seat, widget-host, widget-check, widget-clock, widget-disabled, widget-bulk.');
  const at = (text: string) => answer.indexOf(text);
  assert.ok(at('widget-seat.configure (') < at('widget-seat.table_cell (') && at('widget-seat.table_cell (') < at('widget-seat.promoted ('), "the contract's own order");
});

test('methods of a host object, a disabled object and a name the contract does not have', () => {
  const host = lookupMethods(source, 'widget-host');
  hasLine(host, '# Seat: method shell of object widget-host is a host method: device client0 (client); addresses 192.0.2.80/26 on test bed bed-a.');
  hasLine(host, 'widget-host.shell (command, *, timeout=10)  [cmd_primitive]');
  const disabled = lookupMethods(source, 'widget-disabled');
  hasLine(disabled, '# Object widget-disabled: type WidgetSeat, contract status disabled: synthetic unavailable object.');
  hasLine(disabled, '# The contract lists 1 method on widget-disabled: 0 enabled, 1 disabled, 0 internal. The 0 enabled methods, split by this profile:');
  hasLine(disabled, '# No enabled method: this object has no method a plan may call in this run.');
  const unknown = lookupMethods(source, 'widget-');
  assert.match(unknown, /^# The contract has no object widget-\./m);
  hasLine(unknown, '# Objects starting with widget-: widget-seat, widget-host, widget-check, widget-clock, widget-disabled, widget-bulk.');
  refused(() => lookupMethods(source, 'a.b'), () => true);
  refused(() => lookupMethods(source, ''), () => true);
  hasLine(lookupMethods(source, 'widget-check'), "# Seat: this profile's seats and hosts do not name object widget-check, so it is not a device on the test bed.");
});

test('methods never lists more than its bound of a group, says how many there are, and shows how to narrow', () => {
  const answer = lookupMethods(source, 'widget-bulk');
  const listed = lines(answer).filter((line) => /^widget-bulk\.c\d\d /.test(line));
  assert.equal(listed.length, CONTRACT_BOUNDS.methods);
  assert.equal(CONTRACT_BOUNDS.methods, 60);
  hasLine(answer, `# Certification candidates the contract has not promoted (${BULK_METHODS}, first ${CONTRACT_BOUNDS.methods} shown; the Hub does not treat them as enabled methods):`);
  hasLine(answer, `# ${BULK_METHODS - CONTRACT_BOUNDS.methods} more are not listed. --method 'widget-bulk.<前缀>' finds them by prefix, for example --method 'widget-bulk.c6'.`);
  assert.match(lines(answer).at(-2)!, new RegExp(`cut: .*listed ${CONTRACT_BOUNDS.methods} of ${BULK_METHODS} certification candidates`));
  noLine(answer, 'widget-bulk.c64 ');
  const near = lookupMethod(source, 'widget-bulk.c');
  const nearLine = lines(near).find((line) => line.startsWith('# Methods starting with c:'))!;
  assert.equal(nearLine.match(/widget-bulk\.c\d+/g)!.length, CONTRACT_BOUNDS.near);
  assert.equal(CONTRACT_BOUNDS.near, 12);
  assert.ok(nearLine.includes(`(${BULK_METHODS} in all; first ${CONTRACT_BOUNDS.near} only)`), nearLine);
  assert.match(lines(near).at(-2)!, new RegExp(`cut: .*listed ${CONTRACT_BOUNDS.near} of ${BULK_METHODS} method names`));
});

test('every answer states its bounds and whether it cut anything, and is the same every time', () => {
  for (const answer of [lookupMethod(source, 'widget-seat.configure'), lookupMethods(source, 'widget-seat'), lookupMethod(source, 'widget-seat.zzz'), lookupMethod(source, 'nothing.here'), lookupMethod(source, 'widget-seat.hidden')]) {
    assert.match(lines(answer).at(-2)!, /^# Bounds: .*nothing was cut\.$/);
  }
  for (const call of [() => lookupMethod(source, 'widget-seat.configure'), () => lookupMethods(source, 'widget-seat'), () => lookupMethod(source, 'widget-host.shell')]) assert.equal(call(), call());
});

const frozen = frozenSlots();
const arms = (schema: any = frozen.schema): Array<Record<string, any>> => schema.properties.plan.items.properties.data.properties.blocks.items.anyOf;
const arm = (kind: string): Record<string, any> => arms().find((row) => row.properties.kind.const === kind)!;
const head = `The plan structure frozen for this run (run.json slots.schema, digest ${frozen.sha256.slice(0, 12)}) includes it`;
function blockSource(options: { schema?: unknown; table?: Record<string, unknown>; example?: BlockSource['example'] } = {}): BlockSource {
  return { schema: options.schema ?? frozen.schema, schemaSha256: frozen.sha256, table: options.table ?? (BLOCKS as unknown as Record<string, unknown>), example: options.example ?? (() => null) };
}

test('a block kind lists its required fields, then its optional ones, with the descriptions the frozen schema gives them', () => {
  const answer = lookupBlock(blockSource(), 'CAPTURE_COMPARE');
  assert.equal(lines(answer)[0], `# Block kind CAPTURE_COMPARE: ${head}. The block table (tables/blocks-format.json) marks it enabled.`);
  const required = arm('CAPTURE_COMPARE').required as string[];
  const optional = Object.keys(arm('CAPTURE_COMPARE').properties).filter((name) => !required.includes(name));
  hasLine(answer, `# Required fields (${required.length}):`);
  hasLine(answer, `# Optional fields (${optional.length}):`);
  const names = lines(answer).filter((line) => /^#   [a-z_]+: /.test(line)).map((line) => /^#   ([a-z_]+): /.exec(line)![1]!);
  assert.deepEqual(names, [...required, ...optional]);
  hasLine(answer, '#   kind: fixed as "CAPTURE_COMPARE"');
  hasLine(answer, '#   left: string');
  assert.ok(optional.length > 0);
  for (const name of optional) {
    const description = arm('CAPTURE_COMPARE').properties[name].description as string | undefined;
    if (description !== undefined) assert.ok(lineWith(answer, `#   ${name}: `).endsWith(`. ${description}`), name);
  }
  hasLine(answer, '#   quote: object: required reference (string), text (string)');
  hasLine(answer, '# No field outside these is accepted (the plan schema sets additionalProperties to false).');
});

test('the values the block table closes a field to are told beside the kind that has the field', () => {
  hasLine(lookupBlock(blockSource(), 'CAPTURE_COMPARE'), `# Closed values from the block table: relation: ${BLOCKS.relations.join(', ')}.`);
  const observe = lookupBlock(blockSource(), 'OBSERVE_ASSERT');
  hasLine(observe, `# Closed values from the block table: assertions.op: ${BLOCKS.assertion_ops.map((row) => row.op).join(', ')}.`);
  hasLine(lookupBlock(blockSource(), 'EXPECT_FROM'), `# Closed values from the block table: op: ${BLOCKS.assertion_ops.map((row) => row.op).join(', ')}.`);
  hasLine(observe, '#   assertions: array (1..64 items), each item object: required id (string), output (string), op (string), literal (string), quote (object: required reference (string), text (string)), expectation (string); optional count (integer ≥1), criterion (string)');
  hasLine(observe, `#     assertions, each item's criterion: ${arm('OBSERVE_ASSERT').properties.assertions.items.properties.criterion.description}`);
  noLine(lookupBlock(blockSource(), 'CONFIG'), 'Closed values from the block table');
});

test('a field with a table, a column or a selection is told by what it holds, closed values included', () => {
  const answer = lookupBlock(blockSource(), 'SELECT_CELL');
  hasLine(answer, '#   table: object: required format (string, one of delimited, key_value), separator (string), columns (integer ≥1), header (boolean)');
  const cell = arm('SELECT_CELL').properties;
  assert.equal(cell.column.description, undefined);
  assert.equal(cell.select.description, undefined);
  hasLine(answer, '#   column: integer ≥1');
  hasLine(answer, '#   select: one of: (1) object: required row (integer ≥1); (2) object: required where (array (at least 1 item), each item object: required column (integer ≥1), value (string))');
  hasLine(answer, '#   call: object: required object (string), method (string), args (string array), keywords (object, values string or integer 0..9007199254740991)');
  assert.ok(lineWith(lookupBlock(blockSource(), 'CONFIG'), '#   author_step_refs: ').startsWith('#   author_step_refs: string array (1..32 items, each item at most 64 characters).'));
});

test('a block kind the table does not enable says what the table records of it, and that the Hub treats it as unknown, not refused', () => {
  const answer = lookupBlock(blockSource(), 'OBSERVE_DIST');
  assert.equal(lines(answer)[0], `# Block kind OBSERVE_DIST: ${head}. The block table (tables/blocks-format.json) marks it not enabled.`);
  const row = BLOCKS.kinds.find((kind) => kind.kind === 'OBSERVE_DIST') as { missing: string; next_action: string };
  hasLine(answer, `# Reason recorded in the block table: ${row.missing}. Next: ${row.next_action}.`);
  hasLine(answer, '# A plan that writes it is recorded as unknown and names what is missing. That is not a refusal. To meet this expectation, use an enabled block kind.');
});

test('a kind that the frozen schema has and the table does not, or the reverse, is said and not guessed', () => {
  const table = { ...(BLOCKS as unknown as Record<string, unknown>), kinds: BLOCKS.kinds.filter((kind) => kind.kind !== 'SLEEP') };
  assert.equal(lines(lookupBlock(blockSource({ table }), 'SLEEP'))[0], `# Block kind SLEEP: ${head}. The block table (tables/blocks-format.json) does not declare it, so whether it is enabled is unknown.`);
  const schema = structuredClone(frozen.schema) as any;
  schema.properties.plan.items.properties.data.properties.blocks.items.anyOf = arms(schema).filter((row) => row.properties.kind.const !== 'STEP');
  const answer = lookupBlock(blockSource({ schema }), 'STEP');
  assert.match(answer, /^# The plan structure frozen for this run has no block kind or plan member STEP\./m);
  assert.ok(!answer.includes('Required fields'));
});

test('an example is shown when the pack has one, as the one line of the block, and the lookup says where it stands and that it is made up', () => {
  const block = { kind: 'CONFIG', id: 'configure', call: { object: 'x', method: 'y', args: ['a'], keywords: {} } };
  const answer = lookupBlock(blockSource({ example: (kind) => (kind === 'CONFIG' ? { file: 'samples/positive/typed-block-CONFIG.json', index: 3, count: 4, block } : null) }), 'CONFIG');
  hasLine(answer, '# Example (synthetic sample samples/positive/typed-block-CONFIG.json in the pack, block 3 of 4; the object, the command and the references are made up; read how the fields are written, do not copy them):');
  hasLine(answer, JSON.stringify(block));
  hasLine(lookupBlock(blockSource(), 'CONFIG'), '# The pack has no example of this block kind.');
  const big = { kind: 'CONFIG', id: 'x', call: { args: ['z'.repeat(CONTRACT_BOUNDS.exampleChars)] } };
  const long = lookupBlock(blockSource({ example: () => ({ file: 'samples/positive/typed-block-CONFIG.json', index: 1, count: 1, block: big }) }), 'CONFIG');
  const clipped = lines(long).find((line) => line.startsWith('{"kind":"CONFIG"'))!;
  assert.equal(clipped.length, CONTRACT_BOUNDS.exampleChars);
  assert.ok(clipped.endsWith('…'));
  assert.match(lines(long).at(-2)!, new RegExp(`cut: .*showed ${CONTRACT_BOUNDS.exampleChars} of ${JSON.stringify(big).length} characters of the example`));
});

test('a block kind that is not there is an answer: the kinds and members that start the same, or all of them with whether the table enables them', () => {
  const near = lookupBlock(blockSource(), 'CAPT');
  assert.match(near, /^# The plan structure frozen for this run has no block kind or plan member CAPT\./m);
  hasLine(near, '# Block kinds starting with CAPT: CAPTURE, CAPTURE_COMPARE.');
  hasLine(near, '# Plan members starting with CAPT: none.');
  hasLine(lookupBlock(blockSource(), 'capture'), '# Names are case-sensitive; the plan structure does not fold case. The name here is CAPTURE; the query wrote capture.');
  hasLine(lookupBlock(blockSource(), 'crit'), '# Plan members starting with crit: criteria.');
  const all = lookupBlock(blockSource(), 'NOPE');
  hasLine(all, '# Block kinds starting with NOPE: none.');
  const listed = lineWith(all, 'All block kinds (13)');
  for (const row of BLOCKS.kinds) assert.ok(listed.includes(row.enabled ? row.kind : `${row.kind} (not enabled)`), row.kind);
  assert.ok(listed.includes('OBSERVE_DIST (not enabled)') && !listed.includes('CONFIG (not enabled)'));
  hasLine(all, '# All plan members (10): bucket, steps, expects, replacements, command_identities, block_context, criteria, obligations, recomposition, fidelity.');
  hasLine(all, "# Next: --block '<块种类或计划成员>' reads its required and optional fields.");
  assert.match(lookupBlock(blockSource(), 'blocks'), /^# The plan structure frozen for this run has no block kind or plan member blocks\./m, 'the array of blocks is the kinds, not a member');
});

const planData = (): Record<string, any> => (frozen.schema as any).properties.plan.items.properties.data;

test('a plan member lists the fields of what it holds as a kind does, and the closed values of the block table beside the fields they close', () => {
  const context = lookupBlock(blockSource(), 'block_context');
  assert.equal(lines(context)[0], `# Plan member block_context: ${head}. It is an optional member of plan data.`);
  hasLine(context, '# Shape: object');
  hasLine(context, '# Required fields (3):');
  assert.deepEqual(lines(context).filter((line) => /^#   [a-z_]+: /.test(line)).map((line) => /^#   ([a-z_]+): /.exec(line)![1]!), ['preconditions', 'causal_links', 'responders']);
  hasLine(context, `# Closed values from the block table: preconditions.state: ${BLOCKS.precondition_states.join(', ')}; responders.kind: ${BLOCKS.responder_kinds.join(', ')}.`);
  const criteria = lookupBlock(blockSource(), 'criteria');
  hasLine(criteria, `# Plan member criteria: ${head}. It is an optional member of plan data.`);
  hasLine(criteria, '# Shape: array (at most 128 items), each item is an object');
  hasLine(criteria, `# Description: ${planData().properties.criteria.description}`);
  hasLine(criteria, `# Required fields (${planData().properties.criteria.items.required.length}):`);
  hasLine(criteria, `# Closed values from the block table: kind: ${BLOCKS.criterion_kinds.join(', ')}.`);
  hasLine(lookupBlock(blockSource(), 'obligations'), `# Closed values from the block table: status: ${BLOCKS.obligation_states.join(', ')}.`);
  const bucket = lookupBlock(blockSource(), 'bucket');
  assert.equal(lines(bucket)[0], `# Plan member bucket: ${head}. It is a required member of plan data.`);
  hasLine(bucket, '# Shape: string');
  noLine(bucket, 'Required fields');
  const steps = lookupBlock(blockSource(), 'steps');
  assert.ok(lineWith(steps, '# Shape: array').endsWith('each item is an object'));
  assert.ok(lineWith(steps, '#   precondition_source: ').includes('object'));
  for (const member of ['steps', 'expects', 'replacements', 'command_identities', 'block_context', 'criteria', 'obligations', 'recomposition', 'fidelity', 'bucket']) {
    const answer = lookupBlock(blockSource(), member);
    assert.match(lines(answer).at(-2)!, /^# Bounds: .*nothing was cut\.$/, member);
    assert.equal(answer, lookupBlock(blockSource(), member), member);
    noLine(answer, '# Example (synthetic sample');
    noLine(answer, '# The pack has no example of this block kind');
  }
});

test('a frozen run without the block schema is refused with what is missing and what to do', () => {
  refused(() => lookupBlock(blockSource({ schema: { type: 'object' } }), 'CONFIG'), (error) => /plan/.test(error.fact) && /Download/.test(error.next_action));
  for (const bad of ['', 'CAP TURE', 'a.b', "x'y"]) refused(() => lookupBlock(blockSource(), bad), () => true, JSON.stringify(bad));
});

test('every block answer states its bounds and whether it cut anything, and is the same every time', () => {
  for (const kind of BLOCKS.kinds.map((row) => row.kind).concat(['CAPT', 'NOPE'])) {
    const answer = lookupBlock(blockSource(), kind);
    assert.match(lines(answer).at(-2)!, /^# Bounds: .*nothing was cut\.$/, kind);
    assert.equal(answer, lookupBlock(blockSource(), kind), kind);
  }
});
