// A member's full name (姓名), written by the member himself on the console's personal settings. It is shown next to the
// user name so that colleagues recognise each other; it never signs anybody in and never names an account in records.

/** The longest full name in characters: the bound of the column check that migration 8 puts on users.full_name. */
export const FULL_NAME_MAX = 100;

export type FullNameCheck =
  | { ok: true; value: string | null }
  | { ok: false; problem: 'too_long'; length: number }
  | { ok: false; problem: 'control' };

/**
 * The full name to store for what was typed: blanks at both ends are dropped and an empty value clears it (null).
 * Refused: a control character anywhere (a line break included), or more than FULL_NAME_MAX characters.
 */
export function fullNameOf(input: string): FullNameCheck {
  const value = input.trim();
  if (value === '') return { ok: true, value: null };
  if (/\p{Cc}/u.test(value)) return { ok: false, problem: 'control' };
  const length = [...value].length;
  return length > FULL_NAME_MAX ? { ok: false, problem: 'too_long', length } : { ok: true, value };
}
