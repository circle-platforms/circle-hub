// Importing this gives the process, and every child it starts, a temporary folder of its own: what the tests make under tmpdir() from then on goes when the process
// has ended, however it ended. The runners in tools/ import it for a whole run, and the shared helpers of the pack tests for a test file that is run alone.
//
// Most tests of the packs leave the folders they make. On 2026-12-23 one machine held 748,881 of them: a listing of its temporary folder took more than a minute,
// and what watches the disk for changes kept several cores busy.
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const PREFIX = 'hub-tests-';
/** The length of the temporary folder macOS gives each user. The longest Unix socket the tests make in it just fits the 103 bytes that a path of one may have. */
const ROOM = 48;

const given = tmpdir();
// The run, or the test file, that started this process has given it one already.
if (!basename(given).startsWith(PREFIX)) {
  const folder = mkdtempSync(join(Buffer.byteLength(join(given, `${PREFIX}XXXXXX`)) > ROOM ? '/tmp' : given, PREFIX));
  process.env.TMPDIR = folder;
  // The input of this process ends with the test process, also with one that is killed, which can remove nothing itself. Its own session keeps a Ctrl-C from it.
  // The Hub makes the directories of a pack read-only, and nothing can be removed from such a one. Only directories are opened: a file may be linked to one outside.
  const remove = 'cat; rm -rf -- "$1" || { find "$1" -type d ! -perm -700 -exec chmod 700 {} \\;; rm -rf -- "$1"; }';
  const cleaner = spawn('/bin/sh', ['-c', remove, 'sh', folder], { cwd: '/', detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
  cleaner.on('error', () => undefined);
  cleaner.unref();
  (cleaner.stdin as Socket).unref();
}
