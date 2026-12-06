/**
 * Pronouns are a short label next to the username, never more than
 * PRONOUNS_MAX characters. Every app stops typing there and the database
 * refuses longer (migration 0296); shownPronouns also cuts anything older
 * or sent around the apps, so it can't fill a profile card.
 */
export const PRONOUNS_MAX = 40;

export function shownPronouns(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? Array.from(trimmed).slice(0, PRONOUNS_MAX).join("").trim() : null;
}
