interface VoicePlace {
  user_id: string;
  joined_at?: string | null;
  sfu_tracks?: string[] | null;
}

const onVideo = (p: VoicePlace) => !!p.sfu_tracks?.some((t) => t === "camera" || t === "screen");

/**
 * A voice channel's order, the same on every screen and in both apps: anyone
 * on camera or sharing their screen first, then whoever has been there
 * longest. Nobody moves unless someone joins, leaves or starts or stops a
 * video; the database returns rows in whatever order they were last written.
 */
export function inVoiceOrder<T extends VoicePlace>(people: T[]): T[] {
  return [...people].sort((a, b) =>
    Number(onVideo(b)) - Number(onVideo(a))
    || (Date.parse(a.joined_at ?? "") || 0) - (Date.parse(b.joined_at ?? "") || 0)
    || a.user_id.localeCompare(b.user_id));
}
