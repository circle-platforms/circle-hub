// Subject builder of the install check: the group the projection froze and the booking the run follows.
import { groupFrom, isRecord, type InstallGroup } from './common.ts';

export interface InstallSubject { item: { id: string; label: string; location: string; fields: Record<string, unknown> }; group: InstallGroup | null; predecessor: string | null }

export default function subject(input: unknown): InstallSubject {
  const raw = isRecord(input) ? input : {}, context = isRecord(raw.context) ? raw.context : {}, item = isRecord(raw.item) ? raw.item : {};
  const text = (value: unknown): string => (typeof value === 'string' ? value : '');
  return {
    item: { id: text(item.id), label: text(item.label), location: text(item.location), fields: isRecord(item.fields) ? item.fields : {} },
    group: (Array.isArray(context.groups) ? context.groups : []).map(groupFrom).find((group) => group !== null) ?? null,
    predecessor: text(context.predecessor) || null,
  };
}
