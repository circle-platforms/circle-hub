// Which launch of the workflow a work folder belongs to. A compile has no lock, and nothing keeps a second launch out of its folder: a user who says "stop, begin anew" can have the new one started while
// the old one is still at work, or have another window open. A command of the old launch that ended after the change wrote its state back, and the new compile went on in it. So a launch takes a number when it
// begins, and its commands write nothing once another has taken the folder.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ExitFailure, SYSEXITS } from './sysexits.ts';
import { isRecord } from './text.ts';
import { replaceFile } from './whole-file.ts';

export const LAUNCH_FILE = 'compile-launch.json';
let own: string | undefined;

/** Takes `--launch <number>` out of the words of a command, and keeps it for ownLaunch. A command that is run by hand has none and is not checked. */
export function launchOf(argv: readonly string[]): string[] {
  const at = argv.indexOf('--launch');
  own = at < 0 ? undefined : argv[at + 1];
  return at < 0 ? [...argv] : [...argv.slice(0, at), ...argv.slice(at + 2)];
}
/** The folder is this launch's from now on. */
export async function beginLaunch(folder = '.'): Promise<string> {
  own = randomUUID().slice(0, 8);
  await replaceFile(join(folder, LAUNCH_FILE), JSON.stringify({ schema: 'compile-launch@1', launch: own }) + '\n');
  return own;
}
/** Fails where another launch has the folder now. Asked directly before something is written. */
export async function ownLaunch(launch = own): Promise<void> {
  if (launch === undefined) return;
  const kept: unknown = await readFile(LAUNCH_FILE, 'utf8').then(JSON.parse).catch(() => null);
  if (isRecord(kept) && typeof kept.launch === 'string' && kept.launch !== launch) throw new ExitFailure('occupied', '另一次启动已经接手这个工作目录里的编译，这一次没有再写任何文件', '看另一次启动的进度', { exitCode: SYSEXITS.EX_DATAERR, failure: { kind: 'taken_over', english: 'Another launch of the workflow has this work directory now.' } });
}
export const launchNow = (): string | undefined => own;
