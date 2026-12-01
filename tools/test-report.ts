const SUMMARY = /<!-- (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) ([\d.]+) -->/g;

export function mergeJunitReports(reports: readonly string[]): string {
  const totals = new Map<string, number>();
  const bodies = reports.map((xml) => {
    const start = xml.indexOf('<testsuites>'), end = xml.lastIndexOf('</testsuites>');
    if (start < 0 || end < start) throw new Error('invalid junit report');
    for (const match of xml.matchAll(SUMMARY)) totals.set(match[1]!, (totals.get(match[1]!) ?? 0) + Number(match[2]));
    return xml.slice(start + '<testsuites>'.length, end).replace(SUMMARY, '');
  });
  const counts = [...totals].map(([name, value]) => `<!-- ${name} ${value} -->`).join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>\n<testsuites>${bodies.join('')}\n${counts}\n</testsuites>\n`;
}

// The junit report of a CI test run, shared by run-unit-tests.ts, run-acceptance-tests.ts and run-guarded-tests.ts. With
// JUNIT_REPORT=<file> a runner has `node --test` write Node's junit report to that file as well; .github/checks/test-timings.ts
// lists the slowest test files from it.

/**
 * Reporter arguments for `node --test`, none without a file. Naming one reporter replaces the default, so spec on stdout is
 * named too: .github/checks/test-summary.ts counts that output. They go before the test files, since Node ignores options
 * after them.
 */
export function junitArguments(file: string | undefined): string[] {
  if (file === undefined || file === '') return [];
  return ['--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=junit', `--test-reporter-destination=${file}`];
}
