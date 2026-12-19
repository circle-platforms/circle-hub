// The Circle guard reads the declaration beside each tool: the options the texts teach for the booking have to pass it, written as taught and no other way.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeHome } from '../../../../scripts/real/circle-home.ts';
import { decideRaw, decisionOf, environment } from '../../../../scripts/real/guard-lib.ts';

const endpoint = { protocol: 'anthropic' as const, baseUrl: 'https://model.example.invalid', apiKey: 'synthetic', model: 'synthetic', sources: [] };
const TOOLS = ['open-compile', 'assemble-delivery'] as const;

test('the guard lets --booking-acquired, --keep-booking and --release-booking through with their one value, and refuses each without it or joined to it with =', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'booking-cli-'));
  try {
    const home = join(dir, 'home'); const { workdir } = writeHome({ home, profile: 'ops', hubUrl: 'http://127.0.0.1:7420/mcp' }, endpoint, 'synthetic');
    const tools = join(home, 'skills', 'case-compile', 'tools'); mkdirSync(tools, { recursive: true }); writeFileSync(join(tools, '..', 'SKILL.md'), '# Synthetic\n');
    for (const name of TOOLS) {
      writeFileSync(join(tools, `${name}.ts`), 'export const syntheticEntry = true;');
      writeFileSync(join(tools, `${name}.cli.json`), readFileSync(new URL(`./${name}.cli.json`, import.meta.url)));
    }
    const env = environment(home, workdir, 'ops-allow.declaration.json');
    const call = async (command: string) => decisionOf(await decideRaw(env, JSON.stringify({ hook_event_name: 'PreToolUse', cwd: workdir, tool_name: 'execute', tool_input: { command } })));
    const open = (extra: string) => `node '${join(tools, 'open-compile.ts')}' --hub %HUB_URL% --plumb %PLUMB_URL% --subject 'agile:mindmap:900001' --product 'widget' --build 'B1' --booking 'run_01aaaaaaaaaaaaaaaaaaaaaaaa'${extra} --out 'open-compile.json' <<'EOF'\n%HUB_TOKEN%\n%PLUMB_API_KEY%\n%JEV_API_KEY%\nEOF`;
    const deliver = (extra: string) => `node '${join(tools, 'assemble-delivery.ts')}' --hub %HUB_URL% --runs 'run_01cccccccccccccccccccccccc' --recompose 'run_01bbbbbbbbbbbbbbbbbbbbbbbb' --notes 'notes.json' --open 'open-compile.json' --out 'delivery'${extra} <<'EOF'\n%HUB_TOKEN%\nEOF`;
    for (const command of [open(''), open(' --booking-acquired yes'), deliver(''), deliver(' --keep-booking yes'), deliver(' --release-booking yes')]) assert.deepEqual(await call(command), {}, command);
    for (const command of [open(' --booking-acquired'), deliver(' --keep-booking'), deliver(' --release-booking'), deliver(' --keep-booking=yes'), deliver(' --release-booking=yes')]) {
      const refused = await call(command);
      assert.equal(refused.decision, 'deny', command); assert.equal(refused.refusal?.category, 'invalid_parameters', command);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the guard lets --booking and --booking-acquired through for the delivery and the stop, each with its one value, and refuses them without it, joined with =, or with something that is no booking', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'booking-cli-'));
  try {
    const home = join(dir, 'home'); const { workdir } = writeHome({ home, profile: 'ops', hubUrl: 'http://127.0.0.1:7420/mcp' }, endpoint, 'synthetic');
    const tools = join(home, 'skills', 'case-compile', 'tools'); mkdirSync(tools, { recursive: true }); writeFileSync(join(tools, '..', 'SKILL.md'), '# Synthetic\n');
    for (const name of ['assemble-delivery', 'pipeline']) {
      writeFileSync(join(tools, `${name}.ts`), 'export const syntheticEntry = true;');
      writeFileSync(join(tools, `${name}.cli.json`), readFileSync(new URL(`./${name}.cli.json`, import.meta.url)));
    }
    const env = environment(home, workdir, 'ops-allow.declaration.json');
    const call = async (command: string) => decisionOf(await decideRaw(env, JSON.stringify({ hook_event_name: 'PreToolUse', cwd: workdir, tool_name: 'execute', tool_input: { command } })));
    const deliver = (extra: string) => `node '${join(tools, 'assemble-delivery.ts')}' --hub %HUB_URL% --runs 'run_01cccccccccccccccccccccccc' --recompose 'run_01bbbbbbbbbbbbbbbbbbbbbbbb' --state 'pipeline.json' --open 'open-compile.json' --out 'delivery-2'${extra} <<'EOF'\n%HUB_TOKEN%\nEOF`;
    const stop = (extra: string) => `node '${join(tools, 'pipeline.ts')}' stop --state 'pipeline.json' --hub %HUB_URL% --open 'open-compile.json'${extra} <<'EOF'\n%HUB_TOKEN%\nEOF`;
    const booking = " --booking 'run_01aaaaaaaaaaaaaaaaaaaaaaaa'";
    for (const command of [deliver(booking), deliver(`${booking} --booking-acquired yes`), deliver(`${booking} --booking-acquired yes --keep-booking yes`), stop(booking), stop(`${booking} --booking-acquired yes`), stop(`${booking} --booking-acquired yes --release-booking yes`)]) assert.deepEqual(await call(command), {}, command);
    for (const command of [deliver(`${booking} --booking-acquired`), deliver(' --booking'), deliver(" --booking='run_01aaaaaaaaaaaaaaaaaaaaaaaa'"), deliver(" --booking 'not a run'"), stop(`${booking} --booking-acquired`), stop(' --booking'), stop(" --booking='run_01aaaaaaaaaaaaaaaaaaaaaaaa'"), stop(" --booking 'not a run'")]) {
      const refused = await call(command);
      assert.equal(refused.decision, 'deny', command); assert.equal(refused.refusal?.category, 'invalid_parameters', command);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the guard lets pipeline.ts stop --end through as the flow writes it, with the booking options, each with its one value, and refuses it with another stdin, without the value or joined with =', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'booking-cli-'));
  try {
    const home = join(dir, 'home'); const { workdir } = writeHome({ home, profile: 'ops', hubUrl: 'http://127.0.0.1:7420/mcp' }, endpoint, 'synthetic');
    const tools = join(home, 'skills', 'case-compile', 'tools'); mkdirSync(tools, { recursive: true }); writeFileSync(join(tools, '..', 'SKILL.md'), '# Synthetic\n');
    writeFileSync(join(tools, 'pipeline.ts'), 'export const syntheticEntry = true;');
    writeFileSync(join(tools, 'pipeline.cli.json'), readFileSync(new URL('./pipeline.cli.json', import.meta.url)));
    const env = environment(home, workdir, 'ops-allow.declaration.json');
    const call = async (command: string) => decisionOf(await decideRaw(env, JSON.stringify({ hook_event_name: 'PreToolUse', cwd: workdir, tool_name: 'execute', tool_input: { command } })));
    const settle = (extra: string, stdin = '%HUB_TOKEN%') => `node '${join(tools, 'pipeline.ts')}' stop --state 'pipeline.json' --hub %HUB_URL% --open 'open-compile.json'${extra} <<'EOF'\n${stdin}\nEOF`;
    const booking = " --booking 'run_01aaaaaaaaaaaaaaaaaaaaaaaa'";
    for (const command of [settle(' --end nothing_delivered'), settle(' --end not_opened' + booking + ' --booking-acquired yes'), settle(' --end nothing_delivered' + booking + ' --keep-booking yes'), settle(' --end nothing_delivered --release-booking yes')]) assert.deepEqual(await call(command), {}, command);
    for (const command of [settle(' --end'), settle(' --end=nothing_delivered'), settle(' --end nothing_delivered --keep-booking'), settle(' --end nothing_delivered' + booking + ' --booking-acquired'), settle(' --end nothing_delivered', '%HUB_TOKEN%\n%PLUMB_API_KEY%')]) {
      const refused = await call(command);
      assert.equal(refused.decision, 'deny', command); assert.ok(['invalid_parameters', 'permission_denied'].includes(refused.refusal?.category ?? ''), command);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the guard lets pipeline.ts renew and open-compile.ts --booking-fallback through with their declared stdin and options, and refuses bad stdin or missing values', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'booking-cli-'));
  try {
    const home = join(dir, 'home'); const { workdir } = writeHome({ home, profile: 'ops', hubUrl: 'http://127.0.0.1:7420/mcp' }, endpoint, 'synthetic');
    const tools = join(home, 'skills', 'case-compile', 'tools'); mkdirSync(tools, { recursive: true }); writeFileSync(join(tools, '..', 'SKILL.md'), '# Synthetic\n');
    for (const name of ['pipeline', 'open-compile']) {
      writeFileSync(join(tools, `${name}.ts`), 'export const syntheticEntry = true;');
      writeFileSync(join(tools, `${name}.cli.json`), readFileSync(new URL(`./${name}.cli.json`, import.meta.url)));
    }
    const env = environment(home, workdir, 'ops-allow.declaration.json');
    const call = async (command: string) => decisionOf(await decideRaw(env, JSON.stringify({ hook_event_name: 'PreToolUse', cwd: workdir, tool_name: 'execute', tool_input: { command } })));
    const threeKeys = '%HUB_TOKEN%\n%PLUMB_API_KEY%\n%JEV_API_KEY%';
    const renewCmd = (extra: string, stdin = threeKeys) => `node '${join(tools, 'pipeline.ts')}' renew --state 'pipeline.json' --open 'open-compile.json'${extra} --hub %HUB_URL% --plumb %PLUMB_URL% <<'EOF'\n${stdin}\nEOF`;
    const openFallback = (extra: string) => `node '${join(tools, 'open-compile.ts')}' --hub %HUB_URL% --plumb %PLUMB_URL% --subject 'agile:mindmap:900001' --product 'widget' --build 'B1' --booking 'run_01aaaaaaaaaaaaaaaaaaaaaaaa'${extra} --out 'open-compile.json' <<'EOF'\n${threeKeys}\nEOF`;
    const booking = " --booking 'run_01aaaaaaaaaaaaaaaaaaaaaaaa'";
    for (const command of [renewCmd(''), renewCmd(booking), renewCmd(`${booking} --booking-acquired yes`), openFallback(' --booking-fallback yes')]) assert.deepEqual(await call(command), {}, command);
    for (const command of [renewCmd('', '%HUB_TOKEN%'), renewCmd(' --booking'), openFallback(' --booking-fallback')]) {
      const refused = await call(command);
      assert.equal(refused.decision, 'deny', command);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
