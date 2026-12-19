// What a booking of a test environment is, told from the lease rows under its prefix. A booking holds the devices of the environment: the
// keys the booking workflow takes for them are `bed/<bed>/<device>` (`bedDeviceKey`, read back by `parseBedDeviceKey`), and the run that
// holds them is the booking. A row of another kind under the same prefix, such as an address of the environment's segments
// (`bed/<bed>/ip/<address>`), is not a booking of the environment: whoever holds it and however long ago it was taken, it makes the
// environment no more held and gives no booking its number or its time. Pure: the rows are handed in and nothing is read here.
import { parseBedDeviceKey } from '../../workflow/test-bed/functions/bed-key.ts';

/** A row of the Hub's lease view, as far as this reads it. */
export interface HeldRow {
  key: string;
  since: string;
  run: string;
  user?: string;
}

/** A booking of an environment: the run that holds devices of it, who it is, and since when its earliest device was taken. */
export interface Booking {
  run: string;
  user: string | undefined;
  since: string;
}

/**
 * Whether the key holds a device of the environment. The environment's own key (`bed/<bed>`) is what the component takes for an
 * environment that has no device to name; it holds the environment the same way.
 */
export function holdsDevice(key: string, bed: string): boolean {
  return parseBedDeviceKey(key)?.bed === bed || key === `bed/${bed}`;
}

/** The bookings of an environment, earliest first: one for each run that holds a device of it. A row of any other kind is not read. */
export function bookingsOf(rows: readonly HeldRow[], bed: string): Booking[] {
  const bookings: Booking[] = [];
  const devices = rows.filter((row) => holdsDevice(row.key, bed)).sort((a, b) => a.since.localeCompare(b.since) || a.key.localeCompare(b.key));
  for (const row of devices) if (!bookings.some((one) => one.run === row.run)) bookings.push({ run: row.run, user: row.user, since: row.since });
  return bookings;
}
