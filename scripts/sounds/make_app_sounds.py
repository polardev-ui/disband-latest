"""Renders Disband's app sounds to public/sounds/.

    python3 scripts/sounds/make_app_sounds.py [name ...]

The brief: deep, muffled and creamy, like a good keyboard, never bright or
tinny. So every sound comes from two soft instruments, both low and heavily
rolled off above ~2 kHz:

  key   a "thock": a short, rounded body that drops slightly in pitch as it
        lands, like a lubed switch bottoming out on a dense board.
  felt  a felt-hammer note: warm low harmonics, no bell-like overtones,
        gently saturated so it sounds full rather than thin.

Calls are trills (two felt notes alternating quickly) that move between
notes, so a call is recognisable without being loud or shrill. No reverb
shimmer; at most a short, dark room.

Needs numpy, scipy and ffmpeg (for MP3).
"""
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import numpy as np
from scipy.signal import butter, fftconvolve, sosfilt

SR = 48_000
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "public" / "sounds"
RNG = np.random.default_rng(11)

# Notes, low and mid register only.
N = {
    "F3": 174.61, "G3": 196.00, "A3": 220.00, "Bb3": 233.08, "C4": 261.63,
    "D4": 293.66, "Eb4": 311.13, "E4": 329.63, "F4": 349.23, "G4": 392.00,
    "A4": 440.00, "Bb4": 466.16, "C5": 523.25, "D5": 587.33,
}


def t_axis(seconds: float) -> np.ndarray:
    return np.arange(int(SR * seconds)) / SR


def lowpass(x: np.ndarray, cutoff: float, order=4) -> np.ndarray:
    return sosfilt(butter(order, cutoff, "low", fs=SR, output="sos"), x)


def highpass(x: np.ndarray, cutoff: float, order=2) -> np.ndarray:
    return sosfilt(butter(order, cutoff, "high", fs=SR, output="sos"), x)


def release(x: np.ndarray, seconds=0.03) -> np.ndarray:
    n = min(int(SR * seconds), x.size)
    x[-n:] *= np.linspace(1, 0, n) ** 2
    return x


def warm(x: np.ndarray, drive=1.8) -> np.ndarray:
    """Soft saturation: rounds the peaks and thickens the tone."""
    return np.tanh(drive * x) / np.tanh(drive)


def key(f: float, dur=0.14, level=1.0, dark=1700) -> np.ndarray:
    """A creamy keyboard thock, pitched at f."""
    t = t_axis(dur)
    # Lands a touch sharp and settles: the "bottom-out" of a key.
    freq = f * (1 + 0.22 * np.exp(-t / 0.010))
    phase = 2 * np.pi * np.cumsum(freq) / SR
    body = np.sin(phase) + 0.45 * np.sin(2 * phase) + 0.18 * np.sin(3 * phase)
    env = (1 - np.exp(-t / 0.0015)) * np.exp(-t / (dur * 0.22))
    tone = warm(0.8 * body * env, 2.2)
    # The muffled tap of the keycap: low, short noise, no click on top.
    tap = RNG.standard_normal(t.size) * np.exp(-t / 0.004) * 0.35
    tap = lowpass(highpass(tap, 120), 1400)
    out = lowpass(tone + tap, dark)
    return release(out * level, 0.02)


def felt(f: float, dur=0.4, level=1.0, dark=1900, soft=1.0) -> np.ndarray:
    """A felt-hammer note: warm, round, no bell overtones."""
    t = t_axis(dur)
    out = np.zeros_like(t)
    # Harmonic partials only, each fading faster than the one below it.
    for n, amp in ((1, 1.0), (2, 0.42), (3, 0.16), (4, 0.06)):
        life = dur * (0.34 / n ** 0.7)
        for detune in (-0.0007, 0.0007):  # a hair of chorus, for body
            out += 0.5 * amp * np.sin(2 * np.pi * f * n * (1 + detune) * t) * np.exp(-t / life)
    attack = 1 - np.exp(-t / (0.004 * soft))
    out = warm(0.75 * out * attack, 1.6)
    thump = lowpass(RNG.standard_normal(t.size) * np.exp(-t / 0.006), 600) * 0.12
    return release(lowpass(out + thump, dark) * level, 0.05)


def trill(a: float, b: float, length=0.42, rate=15.0, level=1.0, dark=1800) -> np.ndarray:
    """Two felt notes alternating quickly, like a soft marimba roll."""
    step = 1 / rate
    count = int(length / step)
    parts = []
    for i in range(count):
        swell = 0.75 + 0.25 * np.sin(np.pi * (i + 0.5) / count)  # rises then eases
        note = a if i % 2 == 0 else b
        parts.append((i * step, felt(note, step * 3.2, swell, dark, soft=1.6)))
    return place(*parts) * level


def puff(dur=0.18, level=0.2) -> np.ndarray:
    """A low, soft breath of air (the 'fwump' under stream sounds)."""
    n = lowpass(highpass(RNG.standard_normal(int(SR * dur)), 150), 700)
    t = t_axis(dur)
    return release(n * np.sin(np.pi * t / dur) ** 2 * level)


def place(*parts) -> np.ndarray:
    end = max(start + len(sig) / SR for start, sig in parts)
    out = np.zeros(int(SR * end) + 1)
    for start, sig in parts:
        i = int(SR * start)
        out[i : i + len(sig)] += sig
    return out


def room(x: np.ndarray, size=0.16, mix=0.10) -> np.ndarray:
    """A small, dark room: just enough to stop it sounding dry and digital."""
    n = int(SR * size)
    ir = lowpass(RNG.standard_normal(n) * np.exp(-np.linspace(0, 8, n)), 1500)
    ir /= np.sqrt(np.sum(ir ** 2))
    wet = fftconvolve(x, ir)[: x.size + n // 2]
    dry = np.concatenate([x, np.zeros(wet.size - x.size)])
    return dry * (1 - mix) + wet * mix


def finish(x: np.ndarray, peak_db: float) -> np.ndarray:
    x = highpass(x - np.mean(x), 60)  # nothing below what speakers can play
    fade = int(SR * 0.02)
    x[-fade:] *= np.linspace(1, 0, fade)
    return x / (np.max(np.abs(x)) or 1) * 10 ** (peak_db / 20)


def silence(seconds: float) -> np.ndarray:
    return np.zeros(int(SR * seconds))


SOUNDS: dict[str, tuple[np.ndarray, float]] = {}

# Message ping: two soft keys, a fourth apart, the second a little longer.
SOUNDS["notificationpop"] = (room(place((0, key(N["G4"], 0.12)), (0.085, felt(N["C5"], 0.30, 0.85)))), -3.0)

# Someone joins / leaves: a key and a felt note, up or down a fifth.
SOUNDS["app/join"] = (room(place((0, key(N["C4"], 0.11, 0.9)), (0.08, felt(N["G4"], 0.32)))), -4.0)
SOUNDS["app/leave"] = (room(place((0, key(N["G4"], 0.11, 0.9)), (0.08, felt(N["C4"], 0.36)))), -4.5)

# Connected: three felt notes rising to rest. Disconnect: the same falling.
SOUNDS["app/connected"] = (room(place(
    (0.00, felt(N["C4"], 0.25, 0.8)),
    (0.07, felt(N["E4"], 0.25, 0.85)),
    (0.14, felt(N["G4"], 0.45)),
)), -4.0)
SOUNDS["app/disconnect"] = (room(place(
    (0.00, felt(N["G4"], 0.24, 0.85)),
    (0.08, felt(N["Eb4"], 0.24, 0.8)),
    (0.16, felt(N["C4"], 0.48)),
)), -4.5)

# Incoming call: a trill that steps up, steps up again, then rests. Loops.
incoming = room(place(
    (0.00, trill(N["C4"], N["E4"], 0.40)),
    (0.48, trill(N["D4"], N["F4"], 0.40)),
    (0.96, trill(N["E4"], N["G4"], 0.52)),
), size=0.2)
SOUNDS["app/ringtone"] = (np.concatenate([incoming, silence(max(0.0, 2.9 - incoming.size / SR))]), -3.5)

# Outgoing call: one slower, lower trill and a long rest, so it can never be
# mistaken for someone calling you. Loops.
outgoing = room(trill(N["A3"], N["C4"], 0.55, rate=11.0, level=0.85, dark=1400), size=0.2)
SOUNDS["app/ringback"] = (np.concatenate([outgoing, silence(2.4)]), -7.0)

# Screen share starts: a soft puff, then a quick felt run upwards.
SOUNDS["app/stream-start"] = (room(place(
    (0.00, puff(0.16, 0.25)),
    (0.10, felt(N["C4"], 0.22, 0.7)),
    (0.15, felt(N["E4"], 0.22, 0.75)),
    (0.20, felt(N["G4"], 0.22, 0.8)),
    (0.25, felt(N["C5"], 0.45, 0.85)),
)), -4.5)
# Screen share ends: the run coming back down.
SOUNDS["app/stream-stop"] = (room(place(
    (0.00, felt(N["C5"], 0.22, 0.75)),
    (0.06, felt(N["G4"], 0.22, 0.7)),
    (0.12, felt(N["E4"], 0.22, 0.7)),
    (0.18, felt(N["C4"], 0.42, 0.75)),
)), -5.0)
# You start watching: a puff landing on one round note.
SOUNDS["app/stream-watch"] = (room(place((0.00, puff(0.14, 0.3)), (0.10, key(N["E4"], 0.1, 0.7)), (0.10, felt(N["E4"], 0.4, 0.8)))), -5.0)

# Mute / unmute: a single keystroke, lower or higher.
SOUNDS["app/mute"] = (key(N["F3"], 0.13), -6.0)
SOUNDS["app/unmute"] = (key(N["C4"], 0.13), -6.0)
# Deafen / undeafen: two keystrokes.
SOUNDS["app/deafen"] = (place((0, key(N["C4"], 0.11, 0.85)), (0.07, key(N["F3"], 0.14))), -6.0)
SOUNDS["app/undeafen"] = (place((0, key(N["F3"], 0.11, 0.85)), (0.07, key(N["C4"], 0.14))), -6.0)

# Update ready: a soft felt chord, rolled from the bottom.
SOUNDS["app/update"] = (room(place(
    (0.00, felt(N["C4"], 0.8, 0.8)),
    (0.03, felt(N["G4"], 0.8, 0.6)),
    (0.06, felt(N["E4"], 0.8, 0.55)),
)), -5.0)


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
        write_mp3(name, finish(sig, peak))
