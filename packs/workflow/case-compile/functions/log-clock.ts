// Only differences within the executor's own log are meaningful. An output line from a
// device can itself start with a timestamp. Only compare the executor's event headers.
const STAMP = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)/;
export function logSecond(line: string): number | null {
  const match = STAMP.exec(line);
  if (!match) return null;
  const value = Date.parse(`${match[1]}T${match[2]}Z`);
  return Number.isFinite(value) ? value / 1000 : null;
}

export function reversedClock(log: string): boolean {
  let previous: number | undefined;
  for (const line of log.split(/\r?\n/)) {
    if (!/^\d{4}-\d\d-\d\d[T ]\S+\s+(?:#{3,}|\S+ (?:- sends command in |executes command:))/.test(line)) continue;
    const at = logSecond(line);
    if (at === null || previous !== undefined && at < previous) return true;
    previous = at;
  }
  return false;
}
