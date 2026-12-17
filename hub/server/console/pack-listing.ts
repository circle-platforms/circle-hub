// The published packs a reader sees: every version of each, the version shown, its state and its title.
import { uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import type { PackListing } from '../../ports.ts';
import { compareVersions } from '../../runs/api.ts';
import type { Tone } from './ui.ts';

export function stateOf(pack: PackListing): { text: string; tone: Tone | 'plain' } {
  if (pack.withdrawn) return { text: uiLabelOf('pack_status', 'retired'), tone: 'unchecked' };
  if (pack.kind === 'product') return pack.active ? { text: uiLabelOf('pack_status', 'enabled'), tone: 'pass' } : { text: uiLabelOf('pack_status', 'inactive'), tone: 'plain' };
  return { text: uiLabelOf('pack_status', 'published'), tone: 'pass' };
}

export const packIdentity=(pack:PackListing)=>pack.space&&pack.space!=='team'?pack.space+'/'+pack.id:pack.id;

/** Every version of each pack id, newest version first. */
export function byId(listings: readonly PackListing[]): Map<string, PackListing[]> {
  const out = new Map<string, PackListing[]>();
  for (const listing of listings) out.set(packIdentity(listing), [...(out.get(packIdentity(listing)) ?? []), listing]);
  for (const versions of out.values()) versions.sort((a, b) => compareVersions(b.version, a.version));
  return out;
}

/** The version a card shows: the newest one still published, else the newest. */
export const shownVersion = (versions: readonly PackListing[]): PackListing => versions.find((v) => !v.withdrawn) ?? versions[0];

/**
 * The title of each team workflow by its id, in the version shown. A warrant names a team workflow by its id alone, so a
 * personal copy under the same id, or a pack of another kind, gives it no name.
 */
export function teamWorkflowTitles(listings: readonly PackListing[]): Map<string, string> {
  return new Map([...byId(listings.filter((pack) => pack.kind === 'workflow' && (!pack.space || pack.space === 'team'))).values()].map(shownVersion).map((pack) => [pack.id, pack.title]));
}
