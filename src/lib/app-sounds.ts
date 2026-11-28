import { isSoundEnabled } from "@/lib/user-settings";
import { isAppSoundEnabled, type AppSound } from "@/lib/audio-settings";

/*
 Disband's interface sounds: recorded-style samples in public/sounds/app,
 rendered by scripts/sounds/make_app_sounds.py from one small set of
 instruments, so calls, joins, streams and toggles sound like one family.
 They replace oscillator beeps that were built in code on every play.

 One AudioContext for the session; each file is fetched and decoded once.
*/

export type AppSoundName =
  | "join"
  | "leave"
  | "connected"
  | "disconnect"
  | "ringtone"
  | "ringback"
  | "stream-start"
  | "stream-stop"
  | "stream-watch"
  | "mute"
  | "unmute"
  | "deafen"
  | "undeafen"
  | "update";

let ctx: AudioContext | null = null;
const buffers = new Map<AppSoundName, Promise<AudioBuffer | null>>();

function context(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      ctx = new Ctor({ latencyHint: "interactive" });
    } catch {
      return null;
    }
  }
  // Browsers start (and Safari re-suspends) contexts without a gesture.
  if (ctx.state !== "running") void ctx.resume().catch(() => undefined);
  return ctx;
}

function load(name: AppSoundName): Promise<AudioBuffer | null> {
  const ac = context();
  if (!ac) return Promise.resolve(null);
  let pending = buffers.get(name);
  if (!pending) {
    pending = fetch(`/sounds/app/${name}.mp3`)
      .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(res.statusText))))
      .then((data) => ac.decodeAudioData(data))
      .catch(() => {
        buffers.delete(name); // a dropped request can try again next time
        return null;
      });
    buffers.set(name, pending);
  }
  return pending;
}

/** Fetch and decode the sounds a call needs, so the first one isn't late. */
export function preloadAppSounds(names: AppSoundName[] = ["join", "leave", "connected", "disconnect", "mute", "unmute"]) {
  for (const name of names) void load(name);
}

function allowed(setting: AppSound | undefined, preview: boolean): boolean {
  if (preview) return true;
  if (!isSoundEnabled()) return false;
  return setting ? isAppSoundEnabled(setting) : true;
}

/**
 * Plays a sound once. `setting` is the per-sound switch in Voice & Video;
 * `preview` plays it regardless (that page's Play buttons).
 */
export function playAppSound(name: AppSoundName, opts: { setting?: AppSound; preview?: boolean; volume?: number } = {}) {
  if (!allowed(opts.setting, !!opts.preview)) return;
  const ac = context();
  if (!ac) return;
  void load(name).then((buffer) => {
    if (!buffer) return;
    const source = ac.createBufferSource();
    source.buffer = buffer;
    const gain = ac.createGain();
    gain.gain.value = opts.volume ?? 1;
    source.connect(gain);
    gain.connect(ac.destination);
    source.start();
  });
}

/** Plays a sound on repeat (the ringtones) until the returned stop is called. */
export function loopAppSound(name: AppSoundName, opts: { setting?: AppSound; volume?: number } = {}): () => void {
  if (!allowed(opts.setting, false)) return () => undefined;
  const ac = context();
  if (!ac) return () => undefined;
  let stopped = false;
  let source: AudioBufferSourceNode | null = null;
  void load(name).then((buffer) => {
    if (stopped || !buffer) return;
    source = ac.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const gain = ac.createGain();
    gain.gain.value = opts.volume ?? 1;
    source.connect(gain);
    gain.connect(ac.destination);
    source.start();
  });
  return () => {
    stopped = true;
    try {
      source?.stop();
    } catch {
      // never started, or already stopped
    }
  };
}
