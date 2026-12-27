// Imported before everything else, for its effect: every call of a pack function in this process starts a child of the sandbox, as in an installed Hub, and none is answered from a result that was kept or in the
// thread of warm-functions.ts. For the tests that count these children: without it they would count none.
process.env.HUB_TEST_REAL_SANDBOX = '1';
