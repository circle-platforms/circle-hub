// Importing this gives the process, and every child it starts, a temporary folder of its own: what the tests make under tmpdir() from then on goes when the process
// has ended, however it ended. The runners in tools/ import it for a whole run, and the shared helpers of the pack tests for a test file that is run alone.
//
// Most tests of the packs leave the folders they make. On 2026-12-23 one machine held 748,881 of them: a listing of its temporary folder took more than a minute,
// and what watches the disk for changes kept several cores busy.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { isMainThread } from 'node:worker_threads';

const PREFIX = 'hub-tests-', ENDED = '.run-ended', AT_WORK = '.at-work-';
/** The length of the temporary folder macOS gives each user. The longest Unix socket the tests make in it just fits the 103 bytes that a path of one may have. */
const ROOM = 48;

const given = tmpdir();
if (basename(given).startsWith(PREFIX)) {
  // The run, or the test file, that started this process has given it one already. A runner that is killed tells nothing to what it had started, so the folder says that
  // its run has ended, and this process ends too. The folder stays until it has: in a working directory that is gone a recursive mkdir of node never comes back, and a
  // test file kept a core busy for good (2026-12-24).
  const endWithTheRun = (): void => { if (!existsSync(given) || existsSync(join(given, ENDED))) process.exit(1); };
  endWithTheRun();
  if (isMainThread) {
    const mine = join(given, `${AT_WORK}${process.pid}`);
    writeFileSync(mine, '');
    process.on('exit', () => rmSync(mine, { force: true }));
  }
  setInterval(endWithTheRun, 500).unref();
} else {
  const folder = mkdtempSync(join(Buffer.byteLength(join(given, `${PREFIX}XXXXXX`)) > ROOM ? '/tmp' : given, PREFIX));
  process.env.TMPDIR = folder;
  // The input of this process ends with the test process, also with one that is killed, which can remove nothing itself. Its own session keeps a Ctrl-C from it.
  // What does not import this module works on after a kill and may make files here again. So it looks every second until the folder has stayed away for five looks,
  // and for ten minutes at most: removed once and no more, 2,114 files and folders of a quick run that was killed were left (2026-12-24).
  // The Hub makes the directories of a pack read-only, and nothing can be removed from such a one. Only directories are opened: a file may be linked to one outside.
  // A process of the run ends within a second of it. One that is still there after a minute only has the number of one that was killed earlier.
  const remove = `cat; : > "$1/${ENDED}"; waits=60; away=0; looks=600
    for one in "$1/${AT_WORK}"*; do while [ $waits -gt 0 ] && kill -0 "\${one##*-}" 2>/dev/null; do waits=$((waits - 1)); sleep 1; done; done
    while [ $away -lt 5 ] && [ $looks -gt 0 ]; do
      if [ -e "$1" ]; then away=0; rm -rf -- "$1" || { find "$1" -type d ! -perm -700 -exec chmod 700 {} \\;; rm -rf -- "$1"; }; else away=$((away + 1)); fi
      looks=$((looks - 1)); sleep 1
    done`;
  const cleaner = spawn('/bin/sh', ['-c', remove, 'sh', folder], { cwd: '/', detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
  cleaner.on('error', () => undefined);
  cleaner.unref();
  (cleaner.stdin as Socket).unref();
}
