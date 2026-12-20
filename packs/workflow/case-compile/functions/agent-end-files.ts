import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CLAIMS_DIR, ENDS_FILE, HOOK_FILE, freshEnds, freshHook, type AgentEnds, type HookState } from './agent-ends.ts';

export async function readEnds(): Promise<AgentEnds | null> {
  const text = await readFile(ENDS_FILE, 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
  if (text === null) return null;
  const value = JSON.parse(text) as AgentEnds;
  if (value?.schema !== 'compile-agent-ends@1' || !Number.isSafeInteger(value.returns) || !Number.isSafeInteger(value.waves) ||
      !value.assignments || typeof value.assignments !== 'object' || !value.handbacks || typeof value.handbacks !== 'object')
    throw new Error('Invalid compile-agent-ends@1 state');
  return value;
}

export async function readHook(): Promise<HookState> {
  const text = await readFile(HOOK_FILE, 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
  if (text === null) return freshHook();
  const value = JSON.parse(text) as HookState;
  if (!Number.isSafeInteger(value?.user_seq) || !Number.isSafeInteger(value.told_returns)) throw new Error('Invalid agent-hook.json state');
  return value;
}

async function save(path: typeof ENDS_FILE | typeof HOOK_FILE, value: AgentEnds | HookState): Promise<void> {
  const temp = path + '.' + process.pid + '.tmp';
  await writeFile(temp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  await rename(temp, path);
}

export const loadEnds = async (): Promise<AgentEnds> => await readEnds() ?? freshEnds();
export const saveEnds = (state: AgentEnds): Promise<void> => save(ENDS_FILE, state);
export const saveHook = (state: HookState): Promise<void> => save(HOOK_FILE, state);

// The workflow token is consumed once even if two commands read the same pending return concurrently.
export async function claimReturn(token: number): Promise<boolean> {
  await mkdir(CLAIMS_DIR, { recursive: true, mode: 0o700 });
  try {
    await writeFile(join(CLAIMS_DIR, String(token)), '', { mode: 0o600, flag: 'wx' });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw err;
  }
}

export async function returnClaimed(token: number): Promise<boolean> {
  try { await stat(join(CLAIMS_DIR, String(token))); return true; }
  catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
}
