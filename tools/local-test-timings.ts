export const LOCAL_UNIT_SECONDS: Readonly<Record<string, number>> = {
  'hub/connectors/read.test.ts': 172.118949,
  'hub/dispatch/effect-integration.test.ts': 142.368367,
  'hub/knowledge/feeding-visibility-batch.test.ts': 122.875080,
};

export const LOCAL_ACCEPTANCE_SECONDS: Readonly<Record<string, number>> = {
  // The stories of the whole compile flow, eight side by side (2026-12-19): the acceptance run starts with the slowest, and
  // without these it took them for files of no time and started them last.
  'tests/story/step-12-flow-passed-stay.test.ts': 802.724067,
  'tests/story/step-12-flow-republish-delivered.test.ts': 601.198000,
  'tests/story/step-12-flow-analysis-width.test.ts': 482.177000,
  'tests/story/step-12-flow-large.test.ts': 322.170000,
  'tests/story/step-12-flow-rework.test.ts': 296.583000,
  'tests/story/step-12-flow-roots.test.ts': 282.419000,
  'tests/story/step-12-flow-relaunch.test.ts': 207.919000,
  'tests/story/step-12-flow-skipped.test.ts': 182.275000,
  'tests/story/step-12-flow-republish.test.ts': 145.255000,
  'tests/story/step-12-flow-revision.test.ts': 134.733000,
  // The two stories of a command tree that changes under a compile, measured one by one on a busy macOS machine (2026-12-23).
  'tests/story/step-12-flow-new-commands.test.ts': 236,
  'tests/story/step-12-flow-on-devices.test.ts': 219.819699,
  // The stories of the run of all cases and of a new booking under a round, each beside one other file on a busy macOS machine (2026-12-25).
  'tests/story/step-12-flow-whole.test.ts': 500,
  'tests/story/step-12-flow-new-booking.test.ts': 475,
  // Scope workflows, judge recovery and intervention stories measured on macOS, 2026-12-20 to 21.
  'tests/story/step-12-flow-no-retry.test.ts': 87.135213,
  'tests/story/step-12-flow-redispatch.test.ts': 1482.755255,
  'tests/story/step-12-scopes.test.ts': 575.936863,
  'tests/story/step-12-scope-delivery.test.ts': 61.327974,
  'tests/story/step-12-scopes-tools.test.ts': 69,
  'tests/story/step-12-flow-unsupported.test.ts': 125.955388,
  'tests/story/step-12-judge.test.ts': 50.449782,
  'tests/story/step-12-rework.test.ts': 75.842803,
  'tests/story/step-13-registration.test.ts': 47.581726,
  // The M16 delivery and opener retry cases measured individually on macOS (2026-12-20), combined for local ordering.
  'tests/story/step-12-flow-reopen-lease.test.ts': 116.356000,
  'tests/story/step-12-flow-resume.test.ts': 97.754000,
  'tests/story/step-12-compile.test.ts': 893.983525,
  'tests/acceptance/26-review-report.test.ts': 146.689060,
  'tests/acceptance/28-device-run.test.ts': 126.383504,
  'tests/acceptance/oracle/differential.test.ts': 109.581998,
  'tests/acceptance/28-jev-skill.test.ts': 85.636712,
  'tests/acceptance/44-r5-t5-1-webui.test.ts': 81.640780,
  'tests/acceptance/41-r5-t1t3-acceptance.test.ts': 78.736173,
  'tests/acceptance/21-model-violations.test.ts': 76.756881,
  'tests/acceptance/42-r5-t4-2-operations.test.ts': 68.317338,
  'tests/acceptance/58-bed-install.test.ts': 61.922968,
  'tests/acceptance/60-device-help.test.ts': 52.965453,
  'tests/acceptance/25-test-bed.test.ts': 49.198957,
  'tests/acceptance/19-concurrency.test.ts': 48.429069,
  'tests/acceptance/43-r5-t4-3-change.test.ts': 48.372229,
  'tests/acceptance/45-r5-capture-boundary.test.ts': 46.708390,
  'tests/acceptance/13-idempotence.test.ts': 37.625437,
  'tests/acceptance/29-variables.test.ts': 36.985338,
  'tests/acceptance/T8-1-second-product.test.ts': 35.625963,
  'tests/acceptance/T7-6-unknown-census.test.ts': 33.550252,
  'tests/acceptance/31-predecessor-default.test.ts': 31.896675,
};
