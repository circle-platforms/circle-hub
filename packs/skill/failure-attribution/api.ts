import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packagingCli } from '../../workflow/case-review/packaging.ts';
import { renderAttributorAgentDefinition } from './functions/modules/attribution/agent.ts';

export const PACK_DIR = fileURLToPath(new URL('./', import.meta.url));
const AGENT_REL = 'agents/failure-attributor.md';

export async function writeAgentFile(): Promise<void> {
  const target = join(PACK_DIR, AGENT_REL);
  const expected = renderAttributorAgentDefinition();
  if (await readFile(target, 'utf8').catch(() => null) !== expected) {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, expected);
  }
}

export async function checkAgentFile(): Promise<string[]> {
  const actual = await readFile(join(PACK_DIR, AGENT_REL), 'utf8').catch(() => null);
  return actual === renderAttributorAgentDefinition()
    ? []
    : [`failure-attribution: ${AGENT_REL} is stale (run: node packs/skill/failure-attribution/api.ts sign)`];
}

async function runCli(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === 'sign' || command === '--write') {
    await writeAgentFile();
    return packagingCli({ 'failure-attribution': PACK_DIR }, ['sign', ...rest]);
  }
  if (command === 'check' || command === '--check') {
    const problems = await checkAgentFile();
    for (const problem of problems) console.error(problem);
    const packStatus = await packagingCli({ 'failure-attribution': PACK_DIR }, ['check', ...rest]);
    return problems.length > 0 ? 1 : packStatus;
  }
  return packagingCli({ 'failure-attribution': PACK_DIR }, argv);
}

if (import.meta.main) process.exitCode = await runCli(process.argv.slice(2));
