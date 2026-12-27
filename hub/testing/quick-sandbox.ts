// Imported for its effect by the shared set-ups of the tests that run pack functions but do not test the sandbox: a call is answered from a result that was kept (sandbox-results.ts) or in the thread of this process
// (warm-functions.ts), and goes to a child of the sandbox where neither may answer. A child takes 0.1 to 0.3 seconds, and the tests of the connectors and of the knowledge spent four fifths of their time waiting for
// them (2026-12-26). The files of a pack are checked when it is opened first and not at every opening (pack-trees.ts). HUB_TEST_REAL_SANDBOX=1 starts a child for every call, and checks at every opening; a test that counts them imports real-sandbox.ts first.
import { keepCalls } from '../rules/sandbox/sandbox.ts';
import { keepTrees } from '../runs/packs/extract.ts';
import { checkedOnce } from './pack-trees.ts';
import { keptSandboxResults } from './sandbox-results.ts';
import { warmFunctions } from './warm-functions.ts';

if (process.env.HUB_TEST_REAL_SANDBOX !== '1') {
  const kept = keptSandboxResults(), warm = warmFunctions();
  keepCalls((packDir, about, run) => kept(packDir, about, () => warm(packDir, about, run)));
  if (process.env.HUB_TEST_CHECK_PACKS !== '1') keepTrees(checkedOnce());   // checked-packs.ts
}
