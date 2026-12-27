// Shared parts of the component-install functions.
export const GENERATOR = 'component-install.request@1';
export const REQUEST_SCHEMA = 'component-install@1';

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** What the projection froze with the run: digests and names, never the request itself (up to 12 MB) or the rule in it. */
export interface InstallGroup {
  kind: 'component-install';
  bed: string;
  bed_pointer: string;
  manifest_sha256: string;
  request_sha256: string;
  /** The one item of the job, by the word the target gives it. */
  item: string;
  name: string;
  release: string;
  attempt: number;
}

export function groupFrom(value: unknown): InstallGroup | null {
  if (!isRecord(value) || value.kind !== 'component-install' || typeof value.attempt !== 'number') return null;
  return ['bed', 'bed_pointer', 'manifest_sha256', 'request_sha256', 'item', 'name', 'release'].every((key) => typeof value[key] === 'string' && value[key] !== '') ? value as unknown as InstallGroup : null;
}
