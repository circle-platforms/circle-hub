// What a member is told of who holds a test environment and since when, in his own terms: the state in the words of the vocabulary of
// environment states, the holder by name, and the time as people write it (the local time where the Hub runs, to the minute: an instant
// in UTC with milliseconds is for machines and stays in the data). Pure: the store hands in what it knows of the caller's view.
import { labelOf } from '../../../contracts/generated/vocabulary.ts';
import type { BedService } from './types.ts';

// A registration is a declaration, never a probe result. Credential references stay with the executor.
export function listedServices(services: readonly BedService[] = []) {
  return services.map(({ name, application, host, ip, proto, port, auth_ref, file }) => ({
    name, application, host, ip, proto, port, requires_authentication: auth_ref !== undefined,
    ...(file && { file: { path: file.path, bytes: file.bytes, sha256: file.sha256 } }),
  }));
}

export function serviceText(services: ReturnType<typeof listedServices>): string {
  if (!services.length) return '未登记服务';
  const descriptions = services.map(s => {
    const endpoint = s.proto === 'local' ? s.host + ' 本机' : s.host + ' ' + (s.ip.includes(':') ? '[' + s.ip + ']' : s.ip) + ':' + s.port;
    return s.name + '（' + s.application + '，' + endpoint + (s.file ? ' ' + s.file.path : '') + (s.requires_authentication ? '，需要认证' : '') + '）';
  });
  return '已登记 ' + services.length + ' 项服务，本次未探测。' + descriptions.join('、');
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
  return `当前账户已经预订着环境 ${bed}（预订号 ${bookingId}，自 ${localMinute(since)} 起）：这次沿用这一份，没有再订。`;
}

/** What bed/match says of the bookings the caller already holds: the number, since when, and whether the environment fits. */
export function ownBookingsText(own: readonly OwnBooking[], leaseOnly?: ReadonlySet<string>): string {
  const told = own.map((one) => {
    const fit = leaseOnly?.has(one.booking_id) ? '这份预订只占着设备，编译和测试执行用不了它' : one.eligible ? '能力符合，直接沿用这份预订，不用再订' : '但能力不符合这次的需求';
    return `${one.bed_id}（预订号 ${one.booking_id}，自 ${localMinute(one.since)} 起，${fit}）`;
  });
  return `当前账户已预订着：${told.join('；')}`;
}

/**
 * The text of bed/list: one line for each environment the caller may use, with its state in the words of the vocabulary, who holds it and
 * since when. A booking of the caller's own says so, and the numbers and addresses stay in the data.
 */
export function listText(beds: ReadonlyArray<{ bed_id: string; occupancy: OccupancyView | null; devices?: readonly unknown[]; services?: ReturnType<typeof listedServices> }>): string {
  if (beds.length === 0) return '当前账户现在没有能用的测试环境。可以自己登记一套，或请管理员把已有的分配给当前账户。';
  const lines = beds.map(({ bed_id: bed, occupancy, devices, services }) => {
    const registered = devices && services?.length ? '。设备 ' + devices.length + ' 台。' + serviceText(services) : '';
    if (occupancy === null) return `${bed}：${labelOf('environment_state', 'available')}，现在没有人占用` + registered;
    const holder = occupancy.held_by_caller === true ? '是当前账户自己预订的' : `由 ${occupancy.holder} 占用`;
    return `${bed}：${labelOf('environment_state', 'in_use')}，${holder}，自 ${localMinute(occupancy.since)} 起` + registered;
  });
  return [`当前账户能用的测试环境共 ${beds.length} 套：`, ...lines].join('\n');
}
