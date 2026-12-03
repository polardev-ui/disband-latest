/*
 Is incoming video costing me the conversation?

 Video is forwarded at the quality it was sent, whatever the receiving end can
 manage. On a weak connection or a slow computer a camera or a screen share
 then crowds out the voices. This reads the call's own statistics and says
 when that is happening, so the video can be paused and the voices kept.
*/

interface Totals {
  lost: number;
  received: number;
  concealed: number;
  samples: number;
  hasVideo: boolean;
}

/** More than this share of voice missing counts as a bad few seconds. */
const BAD = 0.12;
/** Bad samples in a row before the video is paused. */
const STRIKES = 3;

async function read(pc: RTCPeerConnection): Promise<Totals> {
  const t: Totals = { lost: 0, received: 0, concealed: 0, samples: 0, hasVideo: false };
  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  (await pc.getStats()).forEach((s: Record<string, unknown>) => {
    if (s.type !== "inbound-rtp") return;
    if (s.kind === "video") {
      if (num(s.packetsReceived) > 0) t.hasVideo = true;
      return;
    }
    t.lost += num(s.packetsLost);
    t.received += num(s.packetsReceived);
    // Quiet stretches are filled in too; only count filling in over speech.
    t.concealed += Math.max(0, num(s.concealedSamples) - num(s.silentConcealedSamples));
    t.samples += num(s.totalSamplesReceived);
  });
  return t;
}

/** One reading every few seconds; `true` when the voices have been breaking up. */
export class VoiceHealth {
  private last: Totals | null = null;
  private strikes = 0;

  async check(pc: RTCPeerConnection): Promise<boolean> {
    const now = await read(pc).catch(() => null);
    const before = this.last;
    this.last = now;
    if (!now || !before || !now.hasVideo) {
      this.strikes = 0;
      return false;
    }
    const lost = now.lost - before.lost;
    const received = now.received - before.received;
    const concealed = now.concealed - before.concealed;
    const samples = now.samples - before.samples;
    // The counters start again when someone leaves or the link is rebuilt.
    if (lost < 0 || received < 0 || concealed < 0 || samples < 0) {
      this.strikes = 0;
      return false;
    }
    const missing = lost + received > 20 ? lost / (lost + received) : 0;
    const filled = samples > 0 ? concealed / samples : 0;
    this.strikes = missing > BAD || filled > BAD ? this.strikes + 1 : 0;
    return this.strikes >= STRIKES;
  }
}
