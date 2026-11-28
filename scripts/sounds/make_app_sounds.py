"""Renders Disband's app sounds to public/sounds/.

    python3 scripts/sounds/make_app_sounds.py

Every sound is drawn from the same few instruments in D major, so the set
sounds like one family: a wooden mallet (marimba-like bar partials), a glass
bell (inharmonic partials), a soft rounded tone, and a little air (filtered
noise). Each is shaped with a real strike and a natural decay, then given a
small room, instead of the bare sine beeps the app used to make in code.

Needs numpy, scipy and ffmpeg (for MP3).
"""
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import numpy as np
from scipy.signal import fftconvolve, lfilter

SR = 48_000
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "public" / "sounds"
RNG = np.random.default_rng(7)

# D major, by name.
N = {
    "D4": 293.66, "F#4": 369.99, "A4": 440.00, "B4": 493.88,
    "D5": 587.33, "E5": 659.25, "F#5": 739.99, "A5": 880.00, "B5": 987.77,
    "D6": 1174.66, "E6": 1318.51, "F#6": 1479.98, "A6": 1760.00, "D7": 2349.32,
}


def silence(seconds: float) -> np.ndarray:
    return np.zeros(int(SR * seconds))


def t_axis(seconds: float) -> np.ndarray:
    return np.arange(int(SR * seconds)) / SR


def lowpass(x: np.ndarray, cutoff: float) -> np.ndarray:
    """One-pole low-pass."""
    a = np.exp(-2 * np.pi * cutoff / SR)
    return lfilter([1 - a], [1, -a], x)


def highpass(x: np.ndarray, cutoff: float) -> np.ndarray:
    return x - lowpass(x, cutoff)


def release(x: np.ndarray, seconds=0.025) -> np.ndarray:
    """Fade a note's last moment to zero: cut off mid-ring, it clicks."""
    n = min(int(SR * seconds), x.size)
    x[-n:] *= np.linspace(1, 0, n) ** 2
    return x


def strike(f: float, length=0.012, level=0.25) -> np.ndarray:
    """The felt-on-wood click at the start of a mallet note."""
    n = RNG.standard_normal(int(SR * length))
    n = highpass(lowpass(n, min(f * 6, 12_000)), f * 1.5)
    env = np.exp(-np.linspace(0, 9, n.size))
    return n * env * level


def mallet(f: float, dur: float, bright=0.6, level=1.0) -> np.ndarray:
    """Marimba-like bar: partials at 1, 3.93 and 9.2 times the note."""
    t = t_axis(dur)
    out = np.zeros_like(t)
    for ratio, amp, life in ((1.0, 1.0, 1.0), (3.93, 0.28 * bright, 0.32), (9.2, 0.09 * bright, 0.14)):
        if f * ratio > SR / 2.2:
            continue
        decay = np.exp(-t / (dur * life * 0.32))
        out += amp * np.sin(2 * np.pi * f * ratio * t + RNG.uniform(0, 1)) * decay
    attack = np.clip(t / 0.003, 0, 1)
    out *= attack
    s = strike(f)
    out[: s.size] += s * bright
    return release(out * level, 0.04)


def glass(f: float, dur: float, level=1.0) -> np.ndarray:
    """A small glass bell: bright, inharmonic, long and gentle."""
    t = t_axis(dur)
    out = np.zeros_like(t)
    for ratio, amp, life in ((1.0, 1.0, 1.0), (2.0, 0.22, 0.6), (2.76, 0.18, 0.45), (5.4, 0.07, 0.22)):
        if f * ratio > SR / 2.2:
            continue
        # Two copies a hair apart give the slow shimmer of a real bell.
        for detune in (-0.0012, 0.0012):
            decay = np.exp(-t / (dur * life * 0.3))
            out += 0.5 * amp * np.sin(2 * np.pi * f * ratio * (1 + detune) * t) * decay
    out *= np.clip(t / 0.002, 0, 1)
    return release(out * level, 0.06)


def soft(f: float, dur: float, level=1.0, attack=0.03) -> np.ndarray:
    """A rounded tone for the outgoing ring: no strike, slow in and out."""
    t = t_axis(dur)
    tone = np.sin(2 * np.pi * f * t) + 0.18 * np.sin(2 * np.pi * 2 * f * t) + 0.05 * np.sin(2 * np.pi * 3 * f * t)
    env = np.clip(t / attack, 0, 1) * np.clip((dur - t) / 0.12, 0, 1)
    tremolo = 1 + 0.06 * np.sin(2 * np.pi * 5.2 * t)
    return tone * env * tremolo * level


def air(dur: float, rise=True, level=0.25) -> np.ndarray:
    """A short breath of filtered noise that swells in (or falls away)."""
    n = RNG.standard_normal(int(SR * dur))
    # Two passes each way: a narrow, airy band rather than hiss.
    n = highpass(highpass(lowpass(lowpass(n, 3_800), 3_800), 1_400), 1_400)
    t = t_axis(dur)
    shape = np.sin(np.pi * t / dur) * ((t / dur) if rise else (1 - t / dur))
    return release(n * shape * level * 0.6)


def place(*parts) -> np.ndarray:
    """parts: (start_seconds, signal) pairs, mixed into one track."""
    end = max(start + len(sig) / SR for start, sig in parts)
    out = np.zeros(int(SR * end) + 1)
    for start, sig in parts:
        i = int(SR * start)
        out[i : i + len(sig)] += sig
    return out


def room(x: np.ndarray, size=0.35, mix=0.16) -> np.ndarray:
    """A small, soft room: decaying filtered noise as the impulse."""
    ir_len = int(SR * size)
    ir = RNG.standard_normal(ir_len) * np.exp(-np.linspace(0, 7, ir_len))
    ir = lowpass(ir, 5_000)
    ir /= np.sqrt(np.sum(ir ** 2))
    wet = fftconvolve(x, ir)[: x.size + ir_len // 2]
    dry = np.concatenate([x, np.zeros(wet.size - x.size)])
    return dry * (1 - mix) + wet * mix


def finish(x: np.ndarray, peak_db: float, tail=0.02) -> np.ndarray:
    x = x - np.mean(x)
    fade = int(SR * tail)
    x[-fade:] *= np.linspace(1, 0, fade)
    return x / (np.max(np.abs(x)) or 1) * 10 ** (peak_db / 20)


SOUNDS: dict[str, tuple[np.ndarray, float]] = {}

# A message or ping: two glass notes, the second a fifth up and softer.
SOUNDS["notificationpop"] = (room(place((0, glass(N["D6"], 0.42)), (0.065, glass(N["A6"], 0.5, 0.62)))), -4.0)
# Someone joins: a mallet step up. Someone leaves: the same step down.
SOUNDS["app/join"] = (room(place((0, mallet(N["A5"], 0.28)), (0.075, mallet(N["D6"], 0.45, 0.65)))), -6.0)
SOUNDS["app/leave"] = (room(place((0, mallet(N["D6"], 0.26, 0.45)), (0.075, mallet(N["A5"], 0.42, 0.4)))), -7.0)
# You're connected: a quick rising arpeggio that lands on the octave.
SOUNDS["app/connected"] = (room(place(
    (0.000, mallet(N["D5"], 0.30, 0.5, 0.8)),
    (0.055, mallet(N["F#5"], 0.30, 0.55, 0.85)),
    (0.110, mallet(N["A5"], 0.32, 0.6, 0.9)),
    (0.165, mallet(N["D6"], 0.55, 0.7)),
    (0.165, glass(N["D6"], 0.6, 0.22)),
), size=0.45), -5.5)
# Disconnected or a call ends: the arpeggio falling, darker.
SOUNDS["app/disconnect"] = (room(place(
    (0.000, mallet(N["A5"], 0.28, 0.4, 0.9)),
    (0.070, mallet(N["F#5"], 0.30, 0.35, 0.85)),
    (0.140, mallet(N["D5"], 0.50, 0.3)),
), size=0.45), -6.5)
# Incoming call: a bright two-phrase motif, then a rest; loops.
ring_phrase = lambda at: [
    (at + 0.00, mallet(N["D6"], 0.30, 0.75)), (at + 0.00, glass(N["D6"], 0.35, 0.18)),
    (at + 0.13, mallet(N["A5"], 0.30, 0.65, 0.8)),
    (at + 0.26, mallet(N["F#6"], 0.30, 0.75)), (at + 0.26, glass(N["F#6"], 0.35, 0.15)),
    (at + 0.39, mallet(N["A6"], 0.48, 0.7)),
]
ringtone = room(place(*ring_phrase(0.0), *ring_phrase(0.82)), size=0.4)
SOUNDS["app/ringtone"] = (np.concatenate([ringtone, silence(max(0.0, 2.8 - ringtone.size / SR))]), -5.0)
# Outgoing call: two soft rounded pulses, then quiet; loops. Calmer than the
# incoming ring, so the two can never be confused.
pulse = lambda at: [(at, soft(N["F#4"], 0.42, 0.7)), (at, soft(N["A4"], 0.42, 0.55)), (at, soft(N["D5"], 0.42, 0.25))]
ringback = place(*pulse(0.0), *pulse(0.55))
SOUNDS["app/ringback"] = (np.concatenate([room(ringback, size=0.3, mix=0.12), silence(1.9)]), -9.0)
# A screen share starts: a breath of air rising into a run of glass.
SOUNDS["app/stream-start"] = (room(place(
    (0.00, air(0.22, True, 0.18)),
    (0.16, glass(N["D6"], 0.35, 0.7)),
    (0.21, glass(N["F#6"], 0.35, 0.7)),
    (0.26, glass(N["A6"], 0.40, 0.75)),
    (0.31, glass(N["D7"], 0.60, 0.6)),
), size=0.5, mix=0.2), -6.5)
# A screen share ends: the run falling away.
SOUNDS["app/stream-stop"] = (room(place(
    (0.00, glass(N["A6"], 0.30, 0.6)),
    (0.06, glass(N["F#6"], 0.32, 0.55)),
    (0.12, glass(N["D6"], 0.50, 0.5)),
    (0.10, air(0.25, False, 0.08)),
), size=0.45, mix=0.2), -8.0)
# You start watching a stream: air swelling in, settling on one note.
SOUNDS["app/stream-watch"] = (room(place((0.00, air(0.16, True, 0.2)), (0.14, glass(N["A6"], 0.45, 0.7)), (0.14, mallet(N["A5"], 0.3, 0.4, 0.4)))), -8.0)
# Mute / unmute: one short wooden note, down or up.
SOUNDS["app/mute"] = (room(place((0, mallet(N["A5"], 0.09, 0.5, 0.7)), (0.045, mallet(N["E5"], 0.14, 0.4))), size=0.2, mix=0.1), -10.0)
SOUNDS["app/unmute"] = (room(place((0, mallet(N["E5"], 0.09, 0.5, 0.7)), (0.045, mallet(N["A5"], 0.14, 0.5))), size=0.2, mix=0.1), -10.0)
# Deafen / undeafen: the same, an octave lower and a note longer.
SOUNDS["app/deafen"] = (room(place((0, mallet(N["D5"], 0.1, 0.4)), (0.05, mallet(N["A4"], 0.1, 0.35)), (0.10, mallet(N["F#4"], 0.18, 0.3))), size=0.25, mix=0.1), -10.0)
SOUNDS["app/undeafen"] = (room(place((0, mallet(N["F#4"], 0.1, 0.4)), (0.05, mallet(N["A4"], 0.1, 0.45)), (0.10, mallet(N["D5"], 0.18, 0.5))), size=0.25, mix=0.1), -10.0)
# An update is ready: a held glass chord.
SOUNDS["app/update"] = (room(place((0, glass(N["D6"], 0.9, 0.8)), (0.09, glass(N["A6"], 0.9, 0.55)), (0.09, glass(N["F#6"], 0.9, 0.35))), size=0.6, mix=0.22), -7.0)


def write_mp3(name: str, signal: np.ndarray):
    path = OUT / f"{name}.mp3"
    path.parent.mkdir(parents=True, exist_ok=True)
    pcm = (np.clip(signal, -1, 1) * 32767).astype("<i2")
    with tempfile.NamedTemporaryFile(suffix=".wav") as tmp:
        with wave.open(tmp.name, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(SR)
            w.writeframes(pcm.tobytes())
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", tmp.name, "-codec:a", "libmp3lame", "-b:a", "112k", str(path)], check=True)
    print(f"{path.relative_to(ROOT)}  {signal.size / SR:.2f}s")


if __name__ == "__main__":
    only = set(sys.argv[1:])
    for name, (sig, peak) in SOUNDS.items():
        if only and name not in only:
            continue
        # Loops keep their trailing silence exactly: no fade on a loop's rest.
        write_mp3(name, finish(sig, peak))
