// Whether a booking a compile was started under still stands (decision 204): the registry asks at a publication, so that a
// compile whose test environment was released no longer keeps its pack from being overwritten.

/** One row of the lease table as it stands now. */
export interface CurrentLease { key: string; run: string; released: boolean; expires_at: string | null }

/** True while one of `rows` is still held, unreleased and unexpired, by the run that held it when the compile was started. */
export function leaseRowsHeld(current: readonly CurrentLease[], rows: ReadonlyArray<{ key: string; run: string }>, at: Date): boolean {
  return rows.some((row) => current.some((held) => held.key === row.key && held.run === row.run && !held.released && (held.expires_at === null || Date.parse(held.expires_at) > at.getTime())));
}
