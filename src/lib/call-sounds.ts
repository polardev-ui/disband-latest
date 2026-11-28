import { playAppSound } from "@/lib/app-sounds";

/*
 Call and voice-channel sounds. Each has its own switch in Voice & Video;
 `preview` plays it even when switched off (that page's Play buttons).
 The sounds themselves live in public/sounds/app (see app-sounds.ts).
*/

/** You've connected to voice, or a call was answered. */
export function playCallConnected(preview = false) {
  playAppSound("connected", { setting: "callConnected", preview });
}

/** Someone joins your voice channel or call. */
export function playCallJoin(preview = false) {
  playAppSound("join", { setting: "callJoin", preview });
}

/** Someone leaves your voice channel or call. */
export function playCallLeave(preview = false) {
  playAppSound("leave", { setting: "callLeave", preview });
}

/** A call ends, or you disconnect. */
export function playCallEnd(preview = false) {
  playAppSound("disconnect", { setting: "callEnd", preview });
}

/** An app update is ready, so an auto-install never lands silent. */
export function playUpdateReady(preview = false) {
  playAppSound("update", { setting: "updateReady", preview });
}

/** You mute or unmute your mic. */
export function playMuteToggle(muted: boolean, preview = false) {
  playAppSound(muted ? "mute" : "unmute", { setting: "muteToggle", preview });
}

/** You deafen or undeafen. */
export function playDeafenToggle(deafened: boolean, preview = false) {
  playAppSound(deafened ? "deafen" : "undeafen", { setting: "deafenToggle", preview });
}

/** A screen share starts in your call, yours or someone else's. */
export function playStreamStart(preview = false) {
  playAppSound("stream-start", { setting: "streamStart", preview });
}

/** A screen share in your call ends. */
export function playStreamStop(preview = false) {
  playAppSound("stream-stop", { setting: "streamStop", preview });
}

/** You start watching someone's screen share. */
export function playStreamWatch(preview = false) {
  playAppSound("stream-watch", { setting: "streamWatch", preview });
}
