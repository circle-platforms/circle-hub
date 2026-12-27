// Importing this makes the syncs of files and folders to the disk return at once in this process. They keep what was written through a loss of power, which is no subject of any test: what a killed process
// has written is there without them. The Hub syncs each object it stores and the folder it stores it in, one after the other, and on macOS each of the two takes milliseconds: publishing one pack of 400
// files took 3.6 seconds of waiting for the disk, in every test file that starts a Hub with it (2026-12-25).
import { open } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const handle = await open(fileURLToPath(import.meta.url), 'r');
const methods = Object.getPrototypeOf(handle) as { sync: () => Promise<void>; datasync: () => Promise<void> };
await handle.close();
methods.sync = async () => undefined;
methods.datasync = async () => undefined;
