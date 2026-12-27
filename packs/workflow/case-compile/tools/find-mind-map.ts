// Finds the mind map that has a title, where the user gave no number (functions/mind-map-title.ts). It reads the directory of the agile platform through the Hub and prints only what it finds. A compile that was opened for the
// title goes on with the mind map that was found then, and nothing is read.
import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHubOrigin } from '../functions/client-cli.ts';
import { failureOf, kindLine } from '../functions/failure.ts';
import { readTokenFromStdin, requireBearerToken } from '../functions/hub-retry.ts';
import { DIRECTORY, foundBefore, listedMaps, MIND_MAP_FILE, searchTitle, type TitleSearch } from '../functions/mind-map-title.ts';
import { clientErrorExitCode, failExit, SYSEXITS } from '../functions/sysexits.ts';
import { englishCallError, inEnglish, parseCliOptions } from '../functions/text.ts';
import { replaceFile } from '../functions/whole-file.ts';
import { readObject } from './find-specifications.ts';
import { hubTools, startRunWaiting, type CallTool, type WaitOptions } from './open-compile.ts';

const USAGE = 'find-mind-map.ts --hub <MCP address> --title <base64 of the title> [--open <open-compile.json>]';
const readJson = async (path: string): Promise<unknown> => { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; } };

async function lookUp(call: CallTool, wait: WaitOptions, title: string): Promise<TitleSearch> {
  const { source } = await readObject(call, startRunWaiting(call, wait), 'external', DIRECTORY), listed = 'text' in source ? listedMaps(source.text ?? '') : null;
  if (listed === null) {
    const why = 'why' in source ? source.why : 'absent' in source ? 'the platform has none' : 'it has another form';
    failExit('temporarily_unavailable', `没有读到敏捷平台的脑图目录：${why}`, '请稍后重试，或者给出脑图的编号', { exitCode: SYSEXITS.EX_UNAVAILABLE, failure: { kind: 'mind_maps_unread' }, ...inEnglish(`The Hub gave no directory of the agile platform: ${why}`, 'The number of the mind map does without it') });
  }
  const found = searchTitle(title, listed);
  if (found.found) await replaceFile(MIND_MAP_FILE, JSON.stringify(found, null, 2) + '\n');
  return found;
}

export async function main(argv: string[], readToken: () => Promise<string> = readTokenFromStdin, connect: (origin: string, bearer: string) => CallTool = hubTools, wait: WaitOptions = {}): Promise<number> {
  try {
    const args = parseCliOptions(argv, { hub: true, title: true, open: false }, USAGE) as Record<string, string>, title = Buffer.from(args.title!, 'base64').toString('utf8').replace(/\s+/g, ' ').trim();
    const before = args.open === undefined ? null : foundBefore(await readJson(MIND_MAP_FILE), title, await readJson(args.open));
    const found = before ?? await lookUp(connect(parseHubOrigin(args.hub), await requireBearerToken(readToken)), wait, title);
    process.stdout.write(JSON.stringify(found) + '\n');
    return SYSEXITS.EX_OK;
  } catch (error) {
    process.stderr.write(englishCallError(error) + '\n');
    process.stdout.write(kindLine(failureOf(error)));
    return clientErrorExitCode(error);
  }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
