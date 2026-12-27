// What a tool says of who holds a test environment and since when: whether it is free, the holder by name, and the time as people write it
// (the local time where the Hub runs, to the minute: an instant in UTC with milliseconds is for machines and stays in the data). Pure: the store hands in what it knows of the caller's view.
import { countOf, quoted } from '../../../contracts/src/english.ts';
import type { BedService } from './types.ts';

// A registration is a declaration, never a probe result. Credential references stay with the executor.
export function listedServices(services: readonly BedService[] = []) {
  return services.map(({ name, application, host, ip, proto, port, auth_ref, file }) => ({
    name, application, host, ip, proto, port, requires_authentication: auth_ref !== undefined,
    ...(file && { file: { path: file.path, bytes: file.bytes, sha256: file.sha256 } }),
  }));
}

export function serviceText(services: ReturnType<typeof listedServices>): string {
  if (!services.length) return 'No service is registered.';
  const descriptions = services.map(s => {
    const endpoint = s.proto === 'local' ? s.host + ' (local)' : s.host + ' ' + (s.ip.includes(':') ? '[' + s.ip + ']' : s.ip) + ':' + s.port;
    return s.name + ' (' + s.application + ', ' + endpoint + (s.file ? ' ' + s.file.path : '') + (s.requires_authentication ? ', sign-in needed' : '') + ')';
  });
  return countOf(services.length, 'service') + ' registered, not probed now: ' + descriptions.join(', ') + '.';
}

/** The time as people write it where the Hub runs, to the minute: 2026-11-30 09:15. What is not a time is returned as it came. */
export function localMinute(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
}

/**
 * What a caller is shown of who holds an environment: his name, since when and for how long. Where the caller is known the view also
 * says whether the booking is his own, and only then carries its number: the number of a booking is for the member who holds it.
 */
export interface OccupancyView {
  holder: string;
  since: string;
  duration_seconds: number;
  held_by_caller?: boolean;
  booking_id?: string;
}

/** A booking the caller holds, as a match hands it back. */
export interface OwnBooking {
  bed_id: string;
  booking_id: string;
  since: string;
  /** Whether the booking fits what the match was asked for. */
  eligible: boolean;
}

/** What bed/acquire says to a member who already holds the environment: his booking, not a refusal, and that nothing was booked again. */
export function ownBookingText(bed: string, bookingId: string, since: string): string {
  return `You hold the environment ${bed} already (booking ${bookingId}, since ${localMinute(since)}). That booking stands, and nothing was booked again.`;
}

/** What bed/match says of the bookings the caller already holds: the number, since when, and whether the environment fits. */
export function ownBookingsText(own: readonly OwnBooking[], leaseOnly?: ReadonlySet<string>): string {
  const told = own.map((one) => {
    const fit = leaseOnly?.has(one.booking_id) ? 'it only holds the devices, and no compile and no test execution can use it' : one.eligible ? 'it fits: use it, and do not book again' : 'it does not fit this need';
    return `${one.bed_id} (booking ${one.booking_id}, since ${localMinute(one.since)}; ${fit})`;
  });
  return `Your bookings: ${told.join('; ')}.`;
}

/**
 * The text of bed/list: one line for each environment the caller may use, whether it is free, who holds it and
 * since when. A booking of the caller's own says so, and the numbers and addresses stay in the data.
 */
export function listText(beds: ReadonlyArray<{ bed_id: string; occupancy: OccupancyView | null; devices?: readonly unknown[]; services?: ReturnType<typeof listedServices> }>): string {
  if (beds.length === 0) return 'There is no test environment that you may use. Register one of your own, or ask an administrator to assign one.';
  const lines = beds.map(({ bed_id: bed, occupancy, devices, services }) => {
    const registered = devices && services?.length ? ' ' + countOf(devices.length, 'device') + '. ' + serviceText(services) : '';
    if (occupancy === null) return `${bed}: free.` + registered;
    const holder = occupancy.held_by_caller === true ? 'by you' : `by ${quoted(occupancy.holder)}`;
    return `${bed}: in use ${holder} since ${localMinute(occupancy.since)}.` + registered;
  });
  return [`${countOf(beds.length, 'test environment')} that you may use:`, ...lines].join('\n');
}
