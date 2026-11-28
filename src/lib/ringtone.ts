
import { isSoundEnabled } from "@/lib/user-settings";
import { loopAppSound } from "@/lib/app-sounds";
import { playStreamStart } from "@/lib/call-sounds";

let stopRing: (() => void) | null = null;

/**
 * Rings until stopRingtone. "incoming" is the bright ring for a call coming
 * in; "outgoing" the calmer pulse you hear while the other person's phone
 * rings, so the two can never be mistaken for each other.
 */
export function startRingtone(kind: "incoming" | "outgoing" = "incoming") {
  stopRingtone();
  if (!isSoundEnabled()) return;
  stopRing = loopAppSound(kind === "outgoing" ? "ringback" : "ringtone");
}

export function stopRingtone() {
  stopRing?.();
  stopRing = null;
}

/**
 * When a screen share starts, for the sharer and for everyone watching, so
 * nobody has to notice a new tile on their own.
 */
export function playScreenShareJingle() {
  playStreamStart();
}

/**
 * Legacy deterministic 1:1 call id (`min:max` of the two user ids).
 * Retired: predictable channel names let anyone who knew both user ids join
 * the signaling channel. Callers mint `crypto.randomUUID()` per call now.
 * Kept exported for tests; do not use for new calls.
 */
export function directCallId(a: string, b: string) {
  return [a, b].sort().join(":");
}
