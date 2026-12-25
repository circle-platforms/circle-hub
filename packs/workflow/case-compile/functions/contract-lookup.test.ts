import assert from 'node:assert/strict';
import { test } from 'node:test';
import BLOCKS from '../tables/blocks-format.json' with { type: 'json' };
import NOTES from '../tables/plan-ir-notes.json' with { type: 'json' };
import { BULK_METHODS, contractFixture, hostLiterals, LITERALS, methodSource, signContract } from '../testing/contract-lookup-fixture.ts';
import { assertEnglish } from '../testing/english.ts';
import { frozenSlots } from '../testing/frozen-run.ts';
import { assertion as blockAssertion, call as blockCall, EXPECTED_REF, fixture as blockFixture, plan as blockPlan, quote as blockQuote } from '../testing/blocks.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { blockChecks, blockRuntimeGaps } from './block-runtime.ts';
import { callBoundaryGaps } from './call-boundaries.ts';
import { parseRuntimeContract } from './runtime-contract.ts';
import { CONTRACT_BOUNDS, lookupBlock, lookupField, lookupMethod, lookupMethods, type BlockSource } from './contract-lookup.ts';
import { draftProblems } from './draft-shape.ts';
import { readSlots, type PlanSlots } from './slots.ts';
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
  assert.equal(lines(answer)[0], '# Method widget-seat.configure [usable]');
  hasLine(answer, '# Object widget-seat: type WidgetSeat, contract status enabled.');
  hasLine(answer, '# Signature: (line, auth_token=<redacted>); required: line, optional: auth_token.');
  hasLine(answer, '# Dispatch: direct_method_call; implementation fixture.configure (fixture/runtime.py line 21).');
  hasLine(answer, '# Column G (FixtureData): one device command line as text');
  hasLine(answer, '# Column H (FixtureOutput): stores the returned text');
  hasLine(answer, '# Column I (FixtureInput): the saved text replaces {} in G');
  hasLine(answer, '# Status authority: project_policy:excel-authoring-v1');
  assert.ok(answer.endsWith('\n') && !answer.endsWith('\n\n'));
});

test('the parameters are listed with the role the profile opened them with and the type the contract declares, and a redacted one says it may not be written', () => {
  const answer = lookupMethod(source, 'widget-seat.configure');
  hasLine(answer, '#   line: required (kind positional_only); role device_cli; type string (contract type text)');
  hasLine(answer, "#   auth_token: optional (default <redacted>); masked credential; don't pass in plan; type string (contract type text)");
  const host = lookupMethod(source, 'widget-host.shell');
  hasLine(host, '#   command: required; role host_shell; type string (contract type text)');
  hasLine(host, '#   timeout: optional (default 10) (kind keyword_only); role runner_option; type int 1..8 (contract type channel)');
  hasLine(lookupMethod(source, 'widget-clock.pause'), '#   seconds: required; role wait; type int 1..300 (contract type seconds)');
});

// A single value with slashes stood there without quotes, and writers took it for several.
test('the values that a type declares stand in quotes, each for itself', () => {
  const typed = (catalog_type: string, declared: Record<string, unknown>): string => {
    const opened = contractFixture(), { declaration } = opened.contract.types.key_file;
    opened.contract.types.key_file = { declaration: { ...declaration, catalog_type }, ...declared };
    opened.contract = signContract(opened.contract);
    opened.profile.allowed.push({ object: 'widget-seat', method: 'spare', parameters: { line: 'device_cli', key: 'credential' } });
    opened.profile.unopened = [];
    return lineWith(lookupMethod(methodSource(opened), 'widget-seat.spare'), '#   key: ');
  };
  const line = (type: string): string => `#   key: optional (default 'cert/a.pem'); role credential; type ${type} (contract type key_file)`;
  assert.equal(typed('enum', { values: ['cert/one/a.pem', 'none'] }), line('enum "cert/one/a.pem" | "none"'));
  assert.equal(typed('enum', { values: ['cert/one/a.pem'] }), line('enum "cert/one/a.pem"'));
  assert.equal(typed('keyword', { literal: 'all' }), line('keyword literal "all"'));
});

test('the effect is listed without call budget cap and lists the commands it allows one by one', () => {
  const answer = lookupMethod(source, 'widget-seat.configure');
  hasLine(answer, '#   Effect effect_0: no limit on the number of calls in a plan; roles device_cli, credential.');
  hasLine(answer, '#     Allowed complete commands (commands, 1):');
  hasLine(answer, 'widget health interval 60');
});

// The look-up said only how many there are. Of three writers whose case shuts a device down two ended with a plan that restarts it, which is refused too (2026-12-26).
test('without a command scope every command is named that the contract declares as one that is never sent, by the words that a plan writes', () => {
  const said = (destructive?: Record<string, unknown>): string => {
    const open = contractFixture();
    delete open.contract.effects.effect_0.commands;
    if (destructive) open.contract.destructive = { source: 'fixture/destructive.json', sha256: 'e'.repeat(64), ...destructive };
    open.contract = signContract(open.contract);
    return lineWith(lookupMethod(methodSource(open), 'widget-seat.configure'), 'No command_scope');
  };
  assert.ok(said({ exact: ['/commands/clear/widget'], prefixes: ['/commands/clear/widget/all', '/commands/widget/image%2Fboot'], segments: ['halt', 'reboot', 'reload'] }).startsWith('#     No command_scope in this contract: it sets no limit beyond the commands that are never sent: `clear widget`; `clear widget all`, `widget image/boot` and the commands under them; every command with the word halt, reboot or reload in its name. For managed calls the executor has a list of its own '));
  assert.ok(said({ prefixes: ['/commands/clear/all'] }).includes('never sent: `clear all` and the commands under it. For '));
  assert.ok(said({ segments: ['halt'] }).includes('never sent: every command with the word halt in its name. For '));
  assert.equal(said(), '#     No command_scope and no destructive-command declaration: device commands cannot be authorized via command tree.');
});

test('a host method states unrestricted single-line balanced Linux root shell rules and lists contract reference literals within the bound', () => {
  const answer = lookupMethod(source, 'widget-host.shell');
  hasLine(answer, '#     Host shell (host_shell): accepts a single-line Linux root shell command with balanced quotes and no trailing backslash (pipes, redirections, connectors, subshells, and background syntax allowed; not restricted to literals or program allowlists; no call cap).');
  hasLine(answer, '#     Registered program: probe (tokens starting with @ in a static single-line call are checked as addresses)');
  const all = hostLiterals();
  assert.equal(all.length, LITERALS);
  assert.ok(LITERALS > CONTRACT_BOUNDS.literals);
  assert.equal(CONTRACT_BOUNDS.literals, 40);
  hasLine(answer, `#     Contract reference literal commands (${LITERALS}, first ${CONTRACT_BOUNDS.literals} shown):`);
  const shown = lines(answer).filter((line) => line.startsWith('probe @192.0.2.90 name'));
  assert.deepEqual(shown, all.slice(0, CONTRACT_BOUNDS.literals));
  hasLine(answer, `#     ${LITERALS - CONTRACT_BOUNDS.literals} more omitted: see sources/contract.json /effects/effect_1/allowed_literals from #${CONTRACT_BOUNDS.literals + 1}.`);
  assert.match(lines(answer).at(-2)!, new RegExp(`^# Truncated: .*allowed_literals: ${LITERALS}, showing ${CONTRACT_BOUNDS.literals}\\.$`));
  hasLine(answer, '#   Effect effect_1: no limit on the number of calls in a plan; roles host_shell, credential, runner_option.');

  const unrestricted = contractFixture();
  unrestricted.contract.effects.effect_1.allowed_literals = [];
  unrestricted.contract.effects.effect_1.allowed_programs = [];
  unrestricted.contract = signContract(unrestricted.contract);
  const openHost = lookupMethod(methodSource(unrestricted), 'widget-host.shell');
  hasLine(openHost, '#     Host shell (host_shell): accepts a single-line Linux root shell command with balanced quotes and no trailing backslash (pipes, redirections, connectors, subshells, and background syntax allowed; not restricted to literals or program allowlists; no call cap).');
  noLine(openHost, 'Registered program:');
  noLine(openHost, 'Contract reference literal commands');
});

test('every place the answer rests on is cited with the reference of the file and the pointer into it, and the contract\'s own sources are listed', () => {
  const answer = lookupMethod(source, 'widget-host.shell');
  const at = entryIndex('widget-host', 'shell');
  const allowed = fixture.profile.allowed.findIndex((row: { object: string; method: string }) => row.object === 'widget-host' && row.method === 'shell');
  const device = fixture.inventory.beds[0].devices.findIndex((row: { name: string }) => row.name === 'client0');
  hasLine(answer, `# Ref: contract entry sources/contract.json /entries/${at} (${reference('contract')}/json@1/p/entries/${at}); allowed sources/profile.json /allowed/${allowed} (${reference('profile')}/json@1/p/allowed/${allowed}); host method sources/profile.json /hosts/0 (${reference('profile')}/json@1/p/hosts/0); device sources/inventory.json /beds/0/devices/${device} (${reference('inventory')}/json@1/p/beds/0/devices/${device}).`);
  hasLine(answer, '# Contract-recorded authority sources (copy verbatim):');
  const row = fixture.contract.entries[at];
  hasLine(answer, `#   typed_authority source: ${row.typed_authority.source}`);
  hasLine(answer, `#   effect effect_1 source: ${fixture.contract.effects.effect_1.source}`);
  hasLine(answer, `#   role host_shell source: ${fixture.contract.roles.host_shell.source}`);
  hasLine(answer, `#   type channel declaration: ${fixture.contract.types.channel.declaration.declaration}`);
  hasLine(lookupMethod(methodSource(fixture, { references: false }), 'widget-host.shell'), `# Ref: contract entry sources/contract.json /entries/${at}; allowed sources/profile.json /allowed/${allowed}; host method sources/profile.json /hosts/0; device sources/inventory.json /beds/0/devices/${device}.`);
});

test('the seat of a device object and of a host method come from the profile and the bed manifest, with the device\'s addresses', () => {
  hasLine(lookupMethod(source, 'widget-seat.configure'), '# Seat: object widget-seat maps to bed bed-a device dut0 (ordinal 0, load-balancer); addresses 192.0.2.10/26, 192.0.2.74/26, 2001:db8:1::10/64.');
  hasLine(lookupMethod(source, 'widget-host.shell'), '# Seat: host method widget-host.shell maps to bed bed-a device client0 (client); addresses 192.0.2.80/26.');
  hasLine(lookupMethod(source, 'widget-check.literal'), '# Seat: widget-check.literal is not listed in profile seats or hosts (no bed device mapping).');
});

test('a method of the contract that the profile did not open says so, with the reason the profile records and the way it cites it', () => {
  const answer = lookupMethod(source, 'widget-seat.spare');
  assert.equal(lines(answer)[0], '# Method widget-seat.spare [unopened in profile]');
  hasLine(answer, '# Not opened in this profile (sources/profile.json /unopened/0):');
  hasLine(answer, '#   param line: synthetic: the method is not reviewed; reason: synthetic: the integrator has not read the method; next: synthetic: review it and open it in the next publication');
  hasLine(answer, "# Signature: (line, key='cert/a.pem'); required: line, optional: key.");
  noLine(answer, '# Parameters (');
  noLine(answer, '#   Effect ');
  const quiet = lookupMethod(source, 'widget-seat.credential');
  hasLine(quiet, '# Not opened in this profile (no reason recorded under profile unopened).');
  hasLine(quiet, '# Contract has no typed_authority for this method.');
});

test('a certification candidate the contract does not promote is not an enabled method for the Hub, and one it promotes is usable and says why', () => {
  const candidate = lookupMethod(source, 'widget-seat.candidate');
  assert.equal(lines(candidate)[0], '# Method widget-seat.candidate [unpromoted candidate]');
  hasLine(candidate, '# Status authority: project_policy:excel-authoring-v1');
  noLine(candidate, 'Promoted certification candidate');
  const promoted = lookupMethod(source, 'widget-seat.promoted');
  assert.equal(lines(promoted)[0], '# Method widget-seat.promoted [usable]');
  hasLine(promoted, `# Promoted certification candidate (promotions #1, device_receipt_set:${'e'.repeat(64)}): the final release replay is the dispatch of a workbook that uses it`);
});

test('a disabled method and an internal one say which, with the reasons the contract records, and send the writer to the object\'s open methods', () => {
  const disabled = lookupMethod(source, 'widget-disabled.cycle');
  assert.equal(lines(disabled)[0], '# Method widget-disabled.cycle [disabled]');
  hasLine(disabled, '# Object widget-disabled: type WidgetSeat, contract status disabled: synthetic unavailable object.');
  hasLine(disabled, '# Status authority: project_policy:excel-authoring-v1; synthetic unavailable object');
  hasLine(disabled, "# Next: run --methods 'widget-disabled' to pick an opened method.");
  const internal = lookupMethod(source, 'widget-seat.hidden');
  assert.equal(lines(internal)[0], '# Method widget-seat.hidden [internal]');
  noLine(internal, 'Column G');
});

test('a cell method says it is one, what it returns and the policy of the values it selects; other methods say which the cell methods are', () => {
  const answer = lookupMethod(source, 'widget-seat.table_cell');
  hasLine(answer, '# Cell method: yes (registered in runtime.block_model.cell_methods); use for SELECT_CELL call.');
  hasLine(answer, '# Output: registered as cell_text in runtime.block_model.output_methods.');
  hasLine(answer, '# Cell value policy (cell_effect): ascii-cell-value@1; characters abc.-; length 1..128; budget 256; no device calls (device_calls=false).');
  hasLine(answer, '#   conditions: optional (kind var_positional); role cell_selection; type string (contract type cell_string)');
  hasLine(answer, '#   column: required (kind keyword_only); role cell_selection; type int (contract type cell_int)');
  const other = lookupMethod(source, 'widget-seat.configure');
  hasLine(other, '# Cell method: no; registered cell methods: widget-seat.table_cell.');
  hasLine(other, '# Output: registered as raw_text in runtime.block_model.output_methods; usable as an observation block call.');
  hasLine(lookupMethod(source, 'widget-clock.pause'), '# Output: not listed in runtime.block_model.output_methods; cannot be used as an observation block call.');
});

test('the single-cell input is told with the first positional parameter it fills, and only where the rules register it', () => {
  hasLine(lookupMethod(source, 'widget-seat.configure'), '# Cell inputs: runtime.block_model.cell_inputs enabled; CONFIG and STEP input_register substitutes the captured cell into {} (or {0}) inside first positional parameter line.');
  const without = contractFixture();
  without.contract.runtime.block_model.cell_inputs = false;
  without.contract = signContract(without.contract);
  hasLine(lookupMethod(methodSource(without), 'widget-seat.configure'), '# Cell inputs: cell_inputs not enabled; cannot use input_register.');
  const old = contractFixture();
  delete old.contract.runtime.block_model;
  old.contract = signContract(old.contract);
  old.profile.block_model = false;
  const withoutModel = lookupMethod(methodSource(old), 'widget-seat.configure');
  hasLine(withoutModel, '# Cell/output model: contract has no runtime.block_model; plans cannot use blocks.');
  noLine(withoutModel, 'Cell inputs');
});

test('the access levels the contract says a method\'s prompt refuses are told with their source', () => {
  hasLine(lookupMethod(source, 'widget-seat.configure'), '# Refused command access levels (refused_access, source fixture/runtime.py): LEVEL_X, LEVEL_Y; commands at these levels cannot be sent via this method.');
  noLine(lookupMethod(source, 'widget-host.shell'), 'Refused command access levels');
});

test('what the lookup calls usable is exactly what the Hub\'s own call boundary lets a plan call, for every method of the contract', () => {
  let usable = 0;
  for (const row of fixture.contract.entries as Array<{ e: string; f: string }>) {
    const said = lines(lookupMethod(source, `${row.e}.${row.f}`))[0]!.endsWith('[usable]');
    const gaps = callBoundaryGaps(source.contract, source.profile, { bucket: 'bed-a', blocks: [], steps: [{ object: row.e, method: row.f, args: ['x'], keywords: {} }], expects: [], replacements: [] } as unknown as PlanSlots);
    assert.equal(gaps.length === 0, said, `${row.e}.${row.f}: the lookup says ${said ? 'usable' : 'not usable'}, the Hub's boundary says ${gaps.length === 0 ? 'allowed' : gaps[0]!.message}`);
    if (said) usable++;
  }
  assert.equal(usable, 6, 'the fixture has six usable methods: configure, shell, literal, pause, table_cell and promoted');
});

test('a method that is not there is an answer: the objects it could be on, or the names of the object that start the same', () => {
  const unknownObject = lookupMethod(source, 'widget-sea.configure');
  assert.match(unknownObject, /^# Object widget-sea not found in contract\./m);
  hasLine(unknownObject, '# Objects starting with widget-sea: widget-seat.');
  hasLine(unknownObject, '# Contract objects (6): widget-seat, widget-host, widget-check, widget-clock, widget-disabled, widget-bulk.');
  const unknownMethod = lookupMethod(source, 'widget-seat.conf');
  assert.match(unknownMethod, /^# Object widget-seat has no method conf\./m);
  hasLine(unknownMethod, '# Methods starting with conf: widget-seat.configure (usable).');
  const none = lookupMethod(source, 'widget-seat.zzz');
  hasLine(none, '# Methods starting with zzz: none.');
  hasLine(none, "# Next: run --methods 'widget-seat' to list usable methods on this object.");
  hasLine(lookupMethod(source, 'widget-seat.Configure'), '# Method names are case-sensitive: contract has configure, got Configure.');
  hasLine(lookupMethod(source, 'widget-seat.c'), '# Methods starting with c: widget-seat.configure (usable), widget-seat.candidate (unpromoted candidate), widget-seat.credential (unopened in profile).');
  hasLine(lookupMethod(source, 'widget-seat.h'), '# Methods starting with h: widget-seat.hidden (internal).');
  hasLine(lookupMethod(source, 'widget-disabled.c'), '# Methods starting with c: widget-disabled.cycle (disabled).');
});

test('a value without the object is told by the objects that have a method of that name, and refused when no name matches', () => {
  hasLine(lookupMethod(source, 'configure'), '# configure is not in <object>.<method> form; method configure exists on: widget-seat (usable).');
  hasLine(lookupMethod(source, 'widget-seat'), "# widget-seat is a contract object (expected <object>.<method>); run --methods 'widget-seat' to list its methods.");
  refused(() => lookupMethod(source, 'nothing'), (error) => /<object>\.<method>/.test(error.fact) && /--method '<object>\.<method>'/.test(error.next_action));
  for (const bad of ['', ' ', 'a b.c', '.configure', 'widget-seat.', "widget-seat.'x'", 'a\nb.c']) refused(() => lookupMethod(source, bad), () => true, JSON.stringify(bad));
});

test('methods lists the methods of an object by what the contract and the profile make of them, the unopened with their reasons, and counts the rest', () => {
  const answer = lookupMethods(source, 'widget-seat');
  assert.equal(lines(answer)[0], '# Object widget-seat: type WidgetSeat, contract status enabled.');
  hasLine(answer, '# Seat: object widget-seat maps to bed bed-a device dut0 (ordinal 0, load-balancer); addresses 192.0.2.10/26, 192.0.2.74/26, 2001:db8:1::10/64.');
  hasLine(answer, '# Methods on widget-seat: 7 total (6 enabled, 0 disabled, 1 internal).');
  hasLine(answer, '# Usable (3):');
  hasLine(answer, 'widget-seat.configure (line, auth_token=<redacted>)  [direct_method_call]');
  assert.ok(lines(answer).some((line) => line.startsWith('widget-seat.table_cell (output, *conditions, column, header=0)')));
  hasLine(answer, '# Unopened in profile (2; rejected by Hub):');
  assert.ok(lines(answer).some((line) => line.startsWith('widget-seat.spare ') && line.endsWith('  —  synthetic: the integrator has not read the method')));
  assert.ok(lines(answer).some((line) => line.startsWith('widget-seat.credential ') && line.endsWith('  —  no reason recorded in profile')));
  hasLine(answer, '# Unpromoted candidates (1; rejected by Hub):');
  assert.ok(lines(answer).some((line) => line.startsWith('widget-seat.candidate ')));
  noLine(answer, 'widget-seat.hidden');
  hasLine(answer, "# 0 disabled and 1 internal method(s) omitted; run --method 'widget-seat.<method>' to inspect one.");
  hasLine(answer, '# Contract objects (6): widget-seat, widget-host, widget-check, widget-clock, widget-disabled, widget-bulk.');
  const at = (text: string) => answer.indexOf(text);
  assert.ok(at('widget-seat.configure (') < at('widget-seat.table_cell (') && at('widget-seat.table_cell (') < at('widget-seat.promoted ('), "the contract's own order");
});

test('methods of a host object, a disabled object and a name the contract does not have', () => {
  const host = lookupMethods(source, 'widget-host');
  hasLine(host, '# Seat: host method widget-host.shell maps to bed bed-a device client0 (client); addresses 192.0.2.80/26.');
  hasLine(host, 'widget-host.shell (command, *, timeout=10)  [cmd_primitive]');
  const disabled = lookupMethods(source, 'widget-disabled');
  hasLine(disabled, '# Object widget-disabled: type WidgetSeat, contract status disabled: synthetic unavailable object.');
  hasLine(disabled, '# Methods on widget-disabled: 1 total (0 enabled, 1 disabled, 0 internal).');
  hasLine(disabled, '# No enabled methods: this object has no usable methods in this profile.');
  const unknown = lookupMethods(source, 'widget-');
  assert.match(unknown, /^# Object widget- not found in contract\./m);
  hasLine(unknown, '# Objects starting with widget-: widget-seat, widget-host, widget-check, widget-clock, widget-disabled, widget-bulk.');
  refused(() => lookupMethods(source, 'a.b'), () => true);
  refused(() => lookupMethods(source, ''), () => true);
  hasLine(lookupMethods(source, 'widget-check'), '# Seat: object widget-check is not listed in profile seats or hosts (no bed device mapping).');
});

test('methods never lists more than its bound of a group, says how many there are, and shows how to narrow', () => {
  const answer = lookupMethods(source, 'widget-bulk');
  const listed = lines(answer).filter((line) => /^widget-bulk\.c\d\d /.test(line));
  assert.equal(listed.length, CONTRACT_BOUNDS.methods);
  assert.equal(CONTRACT_BOUNDS.methods, 60);
  hasLine(answer, `# Unpromoted candidates (${BULK_METHODS} total, first ${CONTRACT_BOUNDS.methods} shown; rejected by Hub):`);
  hasLine(answer, `# ${BULK_METHODS - CONTRACT_BOUNDS.methods} more omitted: search by prefix with --method 'widget-bulk.c6'.`);
  assert.match(lines(answer).at(-2)!, new RegExp(`^# Truncated: .*certification candidates: ${BULK_METHODS}, showing ${CONTRACT_BOUNDS.methods}\\.$`));
  noLine(answer, 'widget-bulk.c64 ');
  const near = lookupMethod(source, 'widget-bulk.c');
  const nearLine = lines(near).find((line) => line.startsWith('# Methods starting with c: '))!;
  assert.equal(nearLine.match(/widget-bulk\.c\d\d/g)?.length, CONTRACT_BOUNDS.near);
  assert.equal(CONTRACT_BOUNDS.near, 12);
  assert.ok(nearLine.includes(` (${BULK_METHODS} total, first ${CONTRACT_BOUNDS.near} shown)`), nearLine);
  assert.match(lines(near).at(-2)!, new RegExp(`^# Truncated: .*${BULK_METHODS} names, showing ${CONTRACT_BOUNDS.near}\\.$`));
});

test('every untruncated answer omits the truncation footer and is the same every time', () => {
  for (const answer of [lookupMethod(source, 'widget-seat.configure'), lookupMethods(source, 'widget-seat'), lookupMethod(source, 'widget-seat.zzz'), lookupMethod(source, 'nothing.here'), lookupMethod(source, 'widget-seat.hidden')]) {
    noLine(answer, '# Limits:');
    noLine(answer, '# Truncated:');
  }
  for (const call of [() => lookupMethod(source, 'widget-seat.configure'), () => lookupMethods(source, 'widget-seat'), () => lookupMethod(source, 'widget-host.shell')]) assert.equal(call(), call());
});

const frozen = frozenSlots();
const arms = (schema: any = frozen.schema): Array<Record<string, any>> => schema.properties.plan.items.properties.data.properties.blocks.items.anyOf;
const arm = (kind: string): Record<string, any> => arms().find((row) => row.properties.kind.const === kind)!;
const head = `present in frozen plan schema (run.json slots.schema, sha256 ${frozen.sha256.slice(0, 12)})`;
function blockSource(options: { schema?: unknown; table?: Record<string, unknown>; example?: BlockSource['example'] } = {}): BlockSource {
  return { schema: options.schema ?? frozen.schema, schemaSha256: frozen.sha256, table: options.table ?? (BLOCKS as unknown as Record<string, unknown>), example: options.example ?? (() => null) };
}

test('a block kind says what it does and lists the fields it has in a draft, the required ones first, each with its note', () => {
  const answer = lookupBlock(blockSource(), 'CAPTURE_COMPARE');
  assert.equal(lines(answer)[0], `# Block kind CAPTURE_COMPARE: ${head}; tables/blocks-format.json marks it enabled.`);
  assert.equal(lines(answer)[1], `# ${NOTES.kinds.CAPTURE_COMPARE}`);
  // What the program writes when it lowers the draft is not the writer's: the undo, the reference beside the locator, and the locator stands where the schema has the quote.
  const written = new Set(['cleanup', 'expectation']), named = (name: string): string => (name === 'quote' ? 'locator' : name);
  const required = (arm('CAPTURE_COMPARE').required as string[]).filter((name) => !written.has(name) && name !== 'quote');
  const optional = Object.keys(arm('CAPTURE_COMPARE').properties).filter((name) => !written.has(name)).map(named).filter((name) => !required.includes(name));
  hasLine(answer, `# Required fields (${required.length}):`);
  hasLine(answer, `# Optional fields (${optional.length}):`);
  const names = lines(answer).filter((line) => /^#   [a-z_]+: /.test(line)).map((line) => /^#   ([a-z_]+): /.exec(line)![1]!);
  assert.deepEqual(names, [...required, ...optional]);
  hasLine(answer, '#   kind: const "CAPTURE_COMPARE"');
  const notes = NOTES.notes as Record<string, string>;
  for (const name of [...required, ...optional]) if (notes[`blocks[].${name}`] !== undefined) assert.ok(lineWith(answer, `#   ${name}: `).endsWith(`. ${notes[`blocks[].${name}`]}.`), name);
  assert.ok(notes['blocks[].left'] !== undefined && notes['blocks[].locator'] !== undefined);
  hasLine(answer, '# Extra fields disallowed (additionalProperties: false).');
  // The members of the plan stand in their lowered form, and say so.
  noLine(answer, '# These are the fields after check-plan.ts');
  hasLine(lookupBlock(blockSource(), 'block_context'), '# These are the fields after check-plan.ts has lowered a draft. A plan-ir@1 draft has locator in place of quote, ${addr:<key>} in place of an address, and no cleanup field: the program writes the undo of device commands.');
});

test('a field of a draft is told with the notes of the field list and with the section it points to, and a name that is no field with those there are', () => {
  const bindings = lookupField('address_bindings');
  assert.equal(lines(bindings)[0], '# Field address_bindings of a draft (plan-ir@1); * = required.');
  assert.match(bindings, /^    role\*: "dut_interface"/m);
  assert.doesNotMatch(bindings, /^steps/m);
  assert.match(lookupField('steps'), /^## Quote locator$/m, 'a step names its source by a locator');
  assert.match(lookupField('nosuch'), /has no field "nosuch"\. At its top it has: schema, item, handling/);
  // A field that stands inside another one is found by its own name, with what it holds.
  const checks = lookupField('assertions');
  assert.match(checks, /^# Field assertions of a draft \(plan-ir@1\) stands in blocks; \* = required\.$/m);
  assert.ok(/^    literal: string/m.test(checks) && !/^    column: /m.test(checks), checks);
  assert.match(lookupField('block_context.responders'), /^# Field responders of a draft \(plan-ir@1\) stands in block_context; \* = required\.\n  responders: array — One row for each block that runs a shell command/);
});

test('the values the block table closes a field to are told beside the kind that has the field', () => {
  hasLine(lookupBlock(blockSource(), 'CAPTURE_COMPARE'), `# Closed values from tables/blocks-format.json: relation: ${BLOCKS.relations.join(', ')}.`);
  const observe = lookupBlock(blockSource(), 'OBSERVE_ASSERT');
  hasLine(observe, `# Closed values from tables/blocks-format.json: assertions.op: ${BLOCKS.assertion_ops.map((row) => row.op).join(', ')}.`);
  hasLine(lookupBlock(blockSource(), 'EXPECT_FROM'), `# Closed values from tables/blocks-format.json: op: ${BLOCKS.assertion_ops.map((row) => row.op).join(', ')}.`);
  hasLine(observe, '#   assertions: array (1..64 items) of object: required literal (string); optional op (string), count (integer >=1), min (integer >=0), max (integer >=0), rationale (string), locator (object)');
  hasLine(observe, `#     assertions[].rationale: ${NOTES.notes['blocks[].assertions[].rationale']}.`);
  noLine(lookupBlock(blockSource(), 'CONFIG'), 'Closed values from tables/blocks-format.json');
});

test('a field with a table, a column or a selection is told by what it holds, closed values included', () => {
  const answer = lookupBlock(blockSource(), 'SELECT_CELL');
  const told = (name: 'table' | 'column' | 'select', shape: string): void => hasLine(answer, `#   ${name}: ${shape}. ${NOTES.notes[`blocks[].${name}`]}.`);
  told('table', 'object: required format (string, values delimited, key_value, blanks), separator (string), columns (integer >=1), header (boolean)');
  told('column', 'integer >=1');
  told('select', 'one of: (1) object: required row (integer >=1); (2) object: required where (array (min 1 items) of object: required column (integer >=1), value (string))');
  hasLine(answer, '#   call: object: required object (string), method (string), args (string array), keywords (object with values of string | integer 0..9007199254740991)');
  assert.ok(lineWith(lookupBlock(blockSource(), 'CONFIG'), '#   author_step_refs: ').startsWith('#   author_step_refs: string array (1..32 items, each max 64 chars). '));
});

test('a block kind the table does not enable says what the table records of it, and that the Hub treats it as unknown, not refused', () => {
  const disabled = BLOCKS.kinds.filter((kind) => kind.enabled === false) as Array<{ kind: string; english: string }>;
  assert.ok(disabled.length > 0);
  for (const { kind, english } of disabled) {
    const answer = lookupBlock(blockSource(), kind);
    assert.equal(lines(answer)[0], `# Block kind ${kind}: ${head}; tables/blocks-format.json marks it disabled.`);
    hasLine(answer, `# Disabled reason: ${english}.`);
    hasLine(answer, '# Using this kind yields unknown (not refusal) with named missing facts; use an enabled block kind to realize this expectation.');
    // A writer reads the whole answer, and the Chinese words of the table are for the people who read the Hub.
    assertEnglish(answer, kind);
  }
});

test('a kind that the frozen schema has and the table does not, or the reverse, is said and not guessed', () => {
  const table = { ...(BLOCKS as unknown as Record<string, unknown>), kinds: BLOCKS.kinds.filter((kind) => kind.kind !== 'SLEEP') };
  assert.equal(lines(lookupBlock(blockSource({ table }), 'SLEEP'))[0], `# Block kind SLEEP: ${head}; tables/blocks-format.json marks it undeclared (status unknown).`);
  const schema = structuredClone(frozen.schema) as any;
  schema.properties.plan.items.properties.data.properties.blocks.items.anyOf = arms(schema).filter((row) => row.properties.kind.const !== 'STEP');
  const answer = lookupBlock(blockSource({ schema }), 'STEP');
  assert.match(answer, /^# STEP not found in frozen plan schema\./m);
  assert.ok(!answer.includes('Required fields'));
});

test('a block is shown in a whole draft, without what the program writes, and the lookup says that all in it is made up', () => {
  const call = { object: 'x', method: 'y', args: ['a'], keywords: {} }, block = { kind: 'CONFIG', id: 'configure', call };
  const checked = { kind: 'OBSERVE_ASSERT', id: 'ask', call, assertions: [{ id: 'ask_1', output: 'ask', op: 'found', literal: 'up', quote: { reference: 'r', text: 't' }, expectation: 'r', criterion: 'c1' }] };
  const data = { bucket: 'b', blocks: [block, checked, { ...block, id: 'undo', cleanup: true }], steps: [], expects: [], block_context: { preconditions: [], causal_links: [{ from: 'configure', to: 'ask', quote: { reference: 'r', text: 't' } }], responders: [] }, criteria: [], obligations: [] };
  const answer = lookupBlock(blockSource({ example: (kind) => (kind === 'CONFIG' ? { file: 'samples/positive/typed-block-CONFIG.json', data } : null) }), 'CONFIG'), [, shown] = answer.split('# A whole draft with it, for the form alone; its objects, commands and references are made up:\n');
  const draft = JSON.parse(shown!) as Record<string, unknown>;
  assert.deepEqual(draft, { schema: 'plan-ir@1', item: '<id of the case>', handling: 'handled', text: '<one Chinese sentence>', blocks: [{ ...block, author_step_refs: ['a1'] }, { ...checked, assertions: [{ op: 'found', literal: 'up', rationale: '<one Chinese sentence>', locator: { atom_id: 'a2' } }] }],
    block_context: { preconditions: [], causal_links: [{ from: 'configure', to: 'ask', locator: { reference: '<tree: reference of the manual>' } }], responders: [] } });
  assert.deepEqual(draftProblems(draft), [], 'a draft of this form is taken');
  hasLine(lookupBlock(blockSource(), 'CONFIG'), '# No synthetic example for this block kind in the pack.');
  const long = lookupBlock(blockSource({ example: () => ({ file: 'samples/positive/typed-block-CONFIG.json', data: { blocks: [{ ...block, call: { ...call, args: ['z'.repeat(CONTRACT_BOUNDS.exampleChars)] } }] } }) }), 'CONFIG');
  assert.match(lines(long).at(-2)!, new RegExp(`^# Truncated: example: \\d+ chars, showing ${CONTRACT_BOUNDS.exampleChars}\\.$`));
});

test('a block kind that is not there is an answer: the kinds and members that start the same, or all of them with whether the table enables them', () => {
  const near = lookupBlock(blockSource(), 'CAPT');
  assert.match(near, /^# CAPT not found in frozen plan schema\./m);
  hasLine(near, '# Block kinds starting with CAPT: CAPTURE, CAPTURE_COMPARE.');
  hasLine(near, '# Plan members starting with CAPT: none.');
  hasLine(lookupBlock(blockSource(), 'capture'), '# Names are case-sensitive: schema has CAPTURE, got capture.');
  hasLine(lookupBlock(blockSource(), 'crit'), '# Plan members starting with crit: criteria.');
  const all = lookupBlock(blockSource(), 'NOPE');
  hasLine(all, '# Block kinds starting with NOPE: none.');
  const listed = lineWith(all, 'All block kinds (13)');
  for (const row of BLOCKS.kinds) assert.ok(listed.includes(row.enabled ? row.kind : `${row.kind} (disabled)`), row.kind);
  assert.ok(listed.includes('OBSERVE_DIST (disabled)') && !listed.includes('CONFIG (disabled)'));
  hasLine(all, '# All plan members (12): bucket, steps, expects, replacements, command_identities, block_context, criteria, obligations, recomposition, fidelity, execution_requirements, scripts.');
  hasLine(all, "# Next: run --block '<block kind or plan member>' to inspect its required and optional fields.");
  assert.match(lookupBlock(blockSource(), 'blocks'), /^# blocks not found in frozen plan schema\./m, 'the array of blocks is the kinds, not a member');
});

const planData = (): Record<string, any> => (frozen.schema as any).properties.plan.items.properties.data;

test('a plan member lists the fields of what it holds as a kind does, and the closed values of the block table beside the fields they close', () => {
  const context = lookupBlock(blockSource(), 'block_context');
  assert.equal(lines(context)[0], `# Plan member block_context: ${head}; optional member of plan data.`);
  hasLine(context, '# Shape: object');
  hasLine(context, '# Required fields (3):');
  assert.deepEqual(lines(context).filter((line) => /^#   [a-z_]+: /.test(line)).map((line) => /^#   ([a-z_]+): /.exec(line)![1]!), ['preconditions', 'causal_links', 'responders']);
  hasLine(context, `# Closed values from tables/blocks-format.json: preconditions.state: ${BLOCKS.precondition_states.join(', ')}; responders.kind: ${BLOCKS.responder_kinds.join(', ')}.`);
  const criteria = lookupBlock(blockSource(), 'criteria');
  hasLine(criteria, `# Plan member criteria: ${head}; optional member of plan data.`);
  hasLine(criteria, '# Shape: array (max 128 items) of objects');
  hasLine(criteria, `# Description: ${planData().properties.criteria.description}`);
  hasLine(criteria, `# Required fields (${planData().properties.criteria.items.required.length}):`);
  hasLine(criteria, `# Closed values from tables/blocks-format.json: kind: ${BLOCKS.criterion_kinds.join(', ')}.`);
  hasLine(lookupBlock(blockSource(), 'obligations'), `# Closed values from tables/blocks-format.json: status: ${BLOCKS.obligation_states.join(', ')}.`);
  const bucket = lookupBlock(blockSource(), 'bucket');
  assert.equal(lines(bucket)[0], `# Plan member bucket: ${head}; required member of plan data.`);
  hasLine(bucket, '# Shape: string');
  noLine(bucket, 'Required fields');
  const steps = lookupBlock(blockSource(), 'steps');
  assert.ok(lineWith(steps, '# Shape: array').endsWith('of objects'));
  assert.ok(lineWith(steps, '#   precondition_source: ').includes('object'));
  for (const member of ['steps', 'expects', 'replacements', 'command_identities', 'block_context', 'criteria', 'obligations', 'recomposition', 'fidelity', 'bucket']) {
    const answer = lookupBlock(blockSource(), member);
    noLine(answer, '# Limits:');
    noLine(answer, '# Truncated:');
    assert.equal(answer, lookupBlock(blockSource(), member), member);
    noLine(answer, '# Example, for the fields alone');
    noLine(answer, '# No synthetic example for this block kind');
  }
});

test('what the look-up says an executor carries out is what the self-check takes of it', () => {
  const env = blockFixture(), base = env.contractDoc as Record<string, any>, capture = { kind: 'CAPTURE', id: 'kept', call: blockCall(), register: 'kept' };
  const taken = (contractDoc: Record<string, any>, blocks: Array<Record<string, any>>): boolean => {
    const contract = parseRuntimeContract(signTypedRuntime(contractDoc)), read = readSlots(blockPlan([capture, ...blocks]));
    assert.ok(contract.ok, JSON.stringify(contract));
    return read.ok && blockRuntimeGaps(contract.contract, env.profile, read.slots, env.catalog).length === 0;
  };
  const observed = (op: string) => [{ kind: 'OBSERVE_ASSERT', id: 'observe', call: blockCall(), assertions: [blockAssertion('a', 'observe', op)] }];
  const expected = (op: string) => [{ kind: 'EXPECT_FROM', id: 'observe', call: blockCall(), expected_from: 'kept', output: 'observe', op, quote: blockQuote(), expectation: EXPECTED_REF, ...(op === 'found_times' ? { count: 2 } : {}) }];
  const compared = (relation: string) => [{ kind: 'CAPTURE', id: 'second', call: blockCall(), register: 'second' }, { kind: 'CAPTURE_COMPARE', id: 'comparison', left: 'kept', right: 'second', output: 'second', relation, quote: blockQuote(), expectation: EXPECTED_REF }];
  const model = base.runtime.block_model, without = (field: string) => ({ ...model, [field]: undefined });
  const models: Array<Record<string, any>> = [model, without('checkpoint_expected_register'), without('checkpoint_result_register'), without('differs'), { ...model, differs: { ...model.differs, matching: 'escaped_literal' } },
    { ...model, operators: model.operators.filter((row: { expected: string }) => row.expected === 'literal') }, { ...model, operators: [...model.operators, model.operators[0]] }, { ...model, operators: [...model.operators, { op: 'not_found', expected: 'register', object: 'check', method: 'not_found', matching: 'literal' }] }];
  for (const [n, one] of models.entries()) for (const counts of [true, false]) {
    const contractDoc = { ...base, runtime: { ...base.runtime, found_times_supported: counts, block_model: JSON.parse(JSON.stringify(one)) } }, said = blockChecks(contractDoc.runtime.block_model, counts, env.profile.allowed), ops = BLOCKS.assertion_ops.map((row) => row.op), at = `model ${n}, counts ${counts}`;
    assert.deepEqual(said.literal.map((row) => row.op), ops.filter((op) => taken(contractDoc, observed(op))), at);
    assert.deepEqual(said.kept.map((row) => row.op), ops.filter((op) => taken(contractDoc, expected(op))), at);
    assert.deepEqual(said.relations, BLOCKS.relations.filter((relation) => taken(contractDoc, compared(relation))), at);
  }
});

test('a frozen run without the block schema is refused with what is missing and what to do', () => {
  refused(() => lookupBlock(blockSource({ schema: { type: 'object' } }), 'CONFIG'), (error) => /plan/.test(error.fact) && /Re-download/.test(error.next_action));
  for (const bad of ['', 'CAP TURE', 'a.b', "x'y"]) refused(() => lookupBlock(blockSource(), bad), () => true, JSON.stringify(bad));
});

test('every untruncated block answer omits the truncation footer and is the same every time', () => {
  for (const kind of BLOCKS.kinds.map((row) => row.kind).concat(['CAPT', 'NOPE'])) {
    const answer = lookupBlock(blockSource(), kind);
    noLine(answer, '# Limits:');
    noLine(answer, '# Truncated:');
    assert.equal(answer, lookupBlock(blockSource(), kind), kind);
  }
});

test('a lookup of a block says what the executor of the run can carry out, and says nothing of it where the run declares nothing', () => {
  const runs = (op: string, expected: string, matching: string) => ({ op, expected, matching, object: 'check', method: op }), operators = [runs('found', 'literal', 'escaped_literal'), runs('abs_found', 'literal', 'literal'), runs('abs_found', 'register', 'literal')];
  const allowed = ['found', 'not_found', 'abs_found', 'found_times', 'differs'].map((method) => ({ object: 'check', method })), differs = (matching: string) => ({ object: 'check', method: 'differs', matching });
  const model = (over: Record<string, unknown> = {}) => ({ ...blockSource(), runtime: { block_model: { operators, differs: differs('escaped_literal'), capture_registers: true, checkpoint_expected_register: true, checkpoint_result_register: true, ...over }, enabled: true, found_times: false, allowed } });
  const compare = lookupBlock(model(), 'CAPTURE_COMPARE');
  assert.match(compare, /# Executor of this run: relation runs for same; not available: differs\. A plan that uses one of those is refused/);
  assert.match(lookupBlock(model({ differs: differs('exact_text') }), 'CAPTURE_COMPARE'), /relation runs for same, differs\./);
  assert.match(lookupBlock(model(), 'OBSERVE_ASSERT'), /op with a literal runs for found \([^)]*\), abs_found \([^)]*\), number_before, number_after; not available: not_found, found_times, equals\./);
  // A run that an earlier version of the pack opened froze a schema without a place for the range of a number.
  const earlier = structuredClone(model().schema) as any, places = earlier.properties.plan.items.properties.data.properties.blocks.items.anyOf.find((one: any) => one.properties.kind.const === 'OBSERVE_ASSERT').properties.assertions.items.properties;
  delete places.min; delete places.max;
  assert.match(lookupBlock({ ...model(), schema: earlier }, 'OBSERVE_ASSERT'), /op with a literal runs for found \([^)]*\), abs_found \([^)]*\); not available: not_found, found_times, number_before, number_after, equals\./);
  // The check of a count: that it runs, what the count is and what it is compared with stand in one answer.
  const counting = model({ operators: [...operators, runs('found_times', 'literal', 'escaped_literal')] });
  const counted = lookupBlock({ ...counting, runtime: { ...counting.runtime, found_times: true } }, 'OBSERVE_ASSERT');
  assert.match(counted, /op with a literal runs for found \([^)]*\), abs_found \([^)]*\), found_times \([^)]*\), number_before, number_after; not available: not_found, equals\./);
  assert.match(lineWith(counted, '#     assertions[].count: '), /found_times: how often the text stands in the whole output, .*The echo of a device or shell command at the beginning of the output counts too/);
  // An EXPECT_FROM with found is read as abs_found, so both run or neither.
  assert.match(lookupBlock(model(), 'EXPECT_FROM'), /op with a captured value runs for found \([^)]*\), abs_found \([^)]*\); not available: not_found, found_times, number_before, number_after, equals\./);
  // The contract of 2026-12-23 maps abs_found for a kept value and does not say that a check takes one: the look-up told writers that it runs, and the self-check refuses it.
  assert.match(lookupBlock(model({ checkpoint_expected_register: undefined }), 'EXPECT_FROM'), /# Executor of this run: EXPECT_FROM is not available\. A plan that uses it is refused\./);
  for (const flag of ['checkpoint_expected_register', 'checkpoint_result_register']) assert.match(lookupBlock(model({ [flag]: false }), 'CAPTURE_COMPARE'), /# Executor of this run: CAPTURE_COMPARE is not available\. A plan that uses it is refused\./);
  // A method that the profile of the run does not open is not carried out, whatever the contract says of it.
  const narrow = model({ differs: differs('exact_text') });
  assert.match(lookupBlock({ ...narrow, runtime: { ...narrow.runtime, allowed: allowed.filter((call) => call.method !== 'abs_found') } }, 'CAPTURE_COMPARE'), /relation runs for differs; not available: same\./);
  const declared = [...operators, runs('not_found', 'literal', 'escaped_literal')];
  const words = 'the words are looked for as they stand, and a run of blanks matches any run of blanks', exact = 'the text is looked for character for character';
  assert.ok(lookupBlock(model({ operators: declared }), 'OBSERVE_ASSERT').includes(`op with a literal runs for found (${words}), not_found (${words}), abs_found (${exact}), number_before, number_after; not available: found_times, equals.`), lookupBlock(model({ operators: declared }), 'OBSERVE_ASSERT'));
  assert.ok(lookupBlock(model({ operators: declared }), 'EXPECT_FROM').includes(`op with a captured value runs for found (${exact}), abs_found (${exact});`));
  // How an executor cuts a table stands in its contract. One that lists nothing cuts at a separator only, and a run that an earlier version of the pack opened has no blanks to choose.
  const cut = (over: Record<string, unknown>, schema: unknown = model().schema): string => lineWith(lookupBlock({ ...model({ cell_methods: [{ object: 'dut0', method: 'table_cell' }], cell_inputs: true, ...over }), schema }, 'SELECT_CELL'), '# Executor of this run: cell selection');
  const whole = '# Executor of this run: cell selection runs with dut0.table_cell; a single cell as the input of a later command runs.', two = structuredClone(model().schema) as any;
  two.properties.plan.items.properties.data.properties.blocks.items.anyOf.find((one: any) => one.properties.kind.const === 'SELECT_CELL').properties.table.properties.format.enum = ['delimited', 'key_value'];
  assert.deepEqual([cut({ cell_table_formats: ['delimited', 'key_value', 'blanks'] }), cut({}, two)], [whole, whole]);
  for (const lists of [{}, { cell_table_formats: ['delimited', 'key_value'] }]) assert.equal(cut(lists), whole.replace('; a single', '; format blanks is not available; a single'));
  assert.match(lookupBlock({ ...blockSource(), runtime: { block_model: null, enabled: false, found_times: false, allowed } }, 'CAPTURE'), /declares no blocks/);
  assert.ok(!lookupBlock(blockSource(), 'CAPTURE_COMPARE').includes('Executor of this run'));
});
