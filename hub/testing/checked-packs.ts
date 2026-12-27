// Imported first, for its effect, by a test that changes a file of a pack behind the back of a test Hub: the files of a pack are then checked at every opening, as the Hub does it, and not once in the process (pack-trees.ts).
process.env.HUB_TEST_CHECK_PACKS = '1';
