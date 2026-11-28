import type { Profile } from "@/lib/supabase/types";

type Listening = NonNullable<Profile["listening"]>;

/** How long a track may go unconfirmed before viewers stop showing it. */
const HEARTBEAT_GRACE_MS = 5 * 60_000;
/** Without a heartbeat or a length, a "now playing" older than this is stale. */
const NO_LENGTH_MAX_MS = 20 * 60_000;

/**
 * Whether someone's "listening to" is still current. Their app republishes
 * it about once a minute (seen_at); a closed app can't clear it, so a track
 * whose heartbeat stopped is treated as over. Older clients send no
 * heartbeat: there a track is over once it has run past its length, or past
 * twenty minutes when the length is unknown (Last.fm).
 */
export function listeningIsLive(listening: Listening | null | undefined, now = Date.now()): boolean {
  if (!listening) return false;
  const seen = listening.seen_at ? Date.parse(listening.seen_at) : NaN;
  if (Number.isFinite(seen)) return now - seen < HEARTBEAT_GRACE_MS;
  const started = Date.parse(listening.started_at);
  if (!Number.isFinite(started)) return true;
  const length = typeof listening.duration_ms === "number" && listening.duration_ms > 0 ? listening.duration_ms : null;
  return now - started < (length ? length + 2 * 60_000 : NO_LENGTH_MAX_MS);
}
