import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GetNodesInput, ListTaskPacksInput, ResolveReferenceInput, StartRunInput, UploadFileInput } from '../../contracts/src/tools.ts';
import { PUBLISHED, pathInInputSchema, schemaErrors } from './tools.ts';

const schemas = {
  list_task_packs: ListTaskPacksInput,
  start_run: StartRunInput,
  upload_file: UploadFileInput,
  get_nodes: GetNodesInput,
  resolve_reference: ResolveReferenceInput,
} as const;

type Tool = keyof typeof schemas;

function refuse(tool: Tool, args: unknown) {
  const parsed = schemas[tool].safeParse(args);
  assert.ok(!parsed.success, `${tool} should refuse ${JSON.stringify(args)}`);
  return schemaErrors(tool, parsed.error, args);
}

const H = 'a'.repeat(64), RUN = 'run_01h2x3y4z5a6b7c8d9e0f1g2h3';

/** The place, what came and what is allowed there: a refused parameter is answered with all three. */
const CASES: ReadonlyArray<{ tool: Tool; args: unknown; path: string; says: RegExp[] }> = [
  { tool: 'start_run', args: {}, path: '/pack', says: [/^\/pack is missing/, /a string/, /list_task_packs/] },
  { tool: 'start_run', args: {}, path: '/inputs', says: [/^\/inputs is missing/, /an object/, /input slot/] },
  { tool: 'start_run', args: { pack: 1, inputs: {} }, path: '/pack', says: [/^\/pack has to be a string\. Received: a number/] },
  { tool: 'start_run', args: { pack: 'p', inputs: { s: { reference: 'nope' } } }, path: '/inputs/s/reference', says: [/Received: "nope"/, /upload_file/] },
  { tool: 'list_task_packs', args: { kind: 'plugin' }, path: '/kind', says: [/^\/kind is "plugin"\. Allowed: product, workflow, system, skill/, /leave kind out/] },
  { tool: 'list_task_packs', args: { knd: 'x' }, path: '/knd', says: [/^There is no parameter “knd”/, /Allowed: booking, kind, pack_id, offset/, /Leave out \/knd/] },
  { tool: 'list_task_packs', args: { 'a/b': 1 }, path: '/a~1b', says: [/“a\/b”/, /Leave out \/a~1b/] },
  { tool: 'list_task_packs', args: { offset: '0' }, path: '/offset', says: [/^\/offset has to be an integer of at least 0\. Received: a string/] },
  { tool: 'upload_file', args: { file_path: 1 }, path: '/file_path', says: [/a string\. Received: a number/] },
  { tool: 'upload_file', args: { file_path: '/srv/cases/map.json' }, path: '/file_path', says: [/not a path/, /Received: the path "\/srv\/cases\/map\.json"/] },
  { tool: 'get_nodes', args: { depth: 'deep' }, path: '/depth', says: [/an integer from 0 to 6\. Received: a string, "deep"/] },
  { tool: 'resolve_reference', args: {}, path: '/text', says: [/^\/text is missing/] },
  { tool: 'resolve_reference', args: { text: 1 }, path: '/text', says: [/^\/text has to be a string/] },
  { tool: 'resolve_reference', args: { text: 'a b', run: RUN, root: H }, path: '', says: [/one of run and root/, /Received: the parameters text, run, root/] },
  { tool: 'resolve_reference', args: { text: `src:${H}`, run: RUN, expect: 'the words to check' }, path: '/expect', says: [/^\/expect is "the words to check"\. Allowed: command, quotation, reference/, /leave expect out/] },
  { tool: 'start_run', args: { pack: 'p', inputs: { s: `src:${H}` } }, path: '/inputs/s', says: [/"external"/, /"run"/, new RegExp(`Give at /inputs/s \\{"reference": "src:${H}"\\}`)] },
  { tool: 'start_run', args: { pack: 'p', inputs: { s: ['tracker:story:42'] } }, path: '/inputs/s/0', says: [/"reference"/, /Give at \/inputs\/s\/0 \{"external": "tracker:story:42"\}/] },
  { tool: 'start_run', args: { pack: 'p', inputs: { s: { external: 5 } } }, path: '/inputs/s/external', says: [/a string\. Received: a number, 5/] },
];

test('a refused parameter names its place, what was received and what is allowed, and its place is one of the published schema', () => {
  for (const { tool, args, path, says } of CASES) {
    const error = refuse(tool, args).find((row) => row.path === path);
    assert.ok(error !== undefined, `${tool} ${JSON.stringify(args)} at ${path}`);
    assert.ok(pathInInputSchema(PUBLISHED.get(tool)!.inputSchema as Record<string, unknown>, path), path);
    const text = `${error.message}\n${error.fix}`;
    for (const part of says) assert.match(text, new RegExp(part.source, 'm'));
    assert.doesNotMatch(text, /undefined|\[object/);
  }
});

/** One wrong call for each rule of the input shapes that has words of its own in the contracts. */
const RULES: ReadonlyArray<readonly [Tool, unknown]> = [
  ['list_task_packs', { pack_id: 'a@1' }], ['list_task_packs', { booking: { run: 'latest', workflow: 'a@1' } }],
  ['upload_file', {}], ['upload_file', { file_path: './map.json' }], ['upload_file', { file_path: 'abc' }], ['upload_file', { file_path: 'YWJj', captured_at: 'today' }],
  ['upload_file', { memory: { document: H, expected_version: null, client_key: 'k' }, name: 'a' }], ['upload_file', { memory: { expected_version: 'v1', title: '\ud800', path: 'a b', client_key: '\0' } }],
  ['upload_file', { personal_entry: { kind: 'case', statement: 's', grounds: [{ reference: `entry:${H}`, quotation: 'q' }] } }],
  ['start_run', { pack: 'p', pack_space: 'alice', inputs: { a: { reference: 'nope' }, b: { reference: `src:${H}/json@1/a:9-3` }, c: { external: 'src:a:b' }, d: { external: '5' }, e: { external: 'a:b:c d' } }, client_key: '\0' }],
  ['get_nodes', { observability: { trace: '0'.repeat(32) }, memory: {}, run: RUN }], ['get_nodes', { observability: { trace: 'x' } }], ['get_nodes', { reference: `tree:${H}/a b` }],
  ['get_nodes', { observability: { calls: { session: 'a b', tool: 'a b', from: '2026-12-25T02:00:00Z', to: '2026-12-25T01:00:00Z' } } }],
  ['get_nodes', { memory: { version: H, for_session: true } }], ['get_nodes', { call_query: {} }], ['resolve_reference', { text: 'a' }],
];

test('a rule that refuses a parameter is told in the words that the contracts give it', () => {
  for (const [tool, args] of RULES) {
    const parsed = schemas[tool].safeParse(args), told = refuse(tool, args).map((error) => error.message.toLowerCase());
    for (const issue of parsed.error!.issues) assert.ok(told.some((message) => message.includes(issue.message.toLowerCase())), `${tool} ${JSON.stringify(args)}: “${issue.message}” is lost in ${told.join(' / ')}`);
  }
});

test('a form that a refusal tells to write is one that the contract then takes', () => {
  const told = (text: string): unknown => {
    const step = /^Give at \/inputs\/s\/0 (\{.*\})$/.exec(refuse('start_run', { pack: 'p', inputs: { s: [text] } })[0]!.fix!);
    return step === null ? null : JSON.parse(step[1]!);
  };
  for (const text of [`src:${H}`, `src:${H}/json@1/a:3-9`, RUN, 'tracker:story:42']) assert.equal(schemas.start_run.safeParse({ pack: 'p', inputs: { s: [told(text)] } }).success, true, text);
  // Meant as references and none: no form takes them, an external object least of all.
  for (const text of [`src:${H}:0-100`, `src:${H}/json@1/a:9-3`, 'rec:abc:def']) assert.equal(told(text), null, text);
});

test('the content of a picture is not taken for a path, although its base64 begins with /', () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array.from({ length: 60 }, (_, i) => i)]).toString('base64');
  assert.ok(jpeg.startsWith('/9j/'));
  assert.equal(schemas.upload_file.safeParse({ file_path: jpeg }).success, true);
  for (const broken of [jpeg.slice(0, -1), `${jpeg.slice(0, 40)}\n${jpeg.slice(40)}`, `${jpeg.slice(0, 40)}...`]) assert.doesNotMatch(refuse('upload_file', { file_path: broken })[0]!.message, /the path/);
});

test('every wrong parameter of a call gets its own error', () => {
  assert.deepEqual(refuse('start_run', {}).map((error) => error.path), ['/pack', '/inputs']);
  assert.deepEqual(refuse('list_task_packs', { knd: 'x', 'a/b': 1 }).map((error) => error.path), ['/knd', '/a~1b']);
  // Who sends a path is told at once what else is wrong, and not after he has written the content of the file.
  assert.deepEqual(refuse('upload_file', { file_path: '/srv/cases/map.json', personal_entry: { kind: 'case', statement: 's' } }).map((error) => error.path), ['/file_path', '']);
});

test('a value of the wrong kind gets one error, and no limit that belongs to another kind', () => {
  const cases = [['get_nodes', { paths: JSON.stringify(Array.from({ length: 40 }, (_, i) => `/commands/${i}`)) }, '/paths'], ['upload_file', { personal_entry: { kind: 'case', statement: 's', grounds: JSON.stringify([{ reference: `src:${H}`, quotation: 'the words' }]) } }, '/personal_entry/grounds'], ['start_run', { pack: [], inputs: {} }, '/pack']] as const;
  for (const [tool, args, path] of cases) assert.deepEqual(refuse(tool, args).map((error) => error.path), [path], tool);
});

test('a long value is not repeated in the refusal, only its length', () => {
  const long = 'y'.repeat(5000), error = refuse('start_run', { pack: 'p', inputs: { s: { reference: long } } })[0]!;
  assert.ok(error.message.includes('a string of 5000 characters') && !error.message.includes(long.slice(0, 100)), error.message);
});
