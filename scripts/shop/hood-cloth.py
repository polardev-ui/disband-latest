#!/usr/bin/env python3
"""Makes the cloth for the dark green hood avatar decoration.

The hood is modelled as a draped surface, lit, and traced into flat tones, so
the app draws plain SVG paths that still read as heavy folded fabric.

    python3 scripts/shop/hood-cloth.py

Needs numpy, scipy, matplotlib and contourpy.
"""
import json
from pathlib import Path

import contourpy
import numpy as np
from matplotlib.colors import LinearSegmentedColormap, to_hex
from matplotlib.path import Path as Path2D
from scipy.interpolate import CubicSpline
from scipy.ndimage import gaussian_filter

OUT = Path(__file__).parents[2] / "src/components/shop/decorations/designs/darkGreenHoodCloth.ts"

# Darkest to brightest, and how bright a spot must be to take each tone.
GREENS = ["#010403", "#030c08", "#06170e", "#0a2316", "#0f3020", "#163f2a", "#1f5037", "#316a4b", "#5c9377"]
CALM = [.07, .15, .23, .31, .38, .44, .5, .55, .6, .65, .7, .75, .81]
WIND = [.08, .17, .26, .34, .42, .49, .55, .6, .65, .7]
INSIDE = [.07, .1, .14, .19, .25]
CLOAK = [.08, .15, .23, .33]
SHADOW = [round(.02 + .03 * i, 3) for i in range(30)]

# Half the hood, in units of the 200 canvas, measured from its centre: (out, down).
CROWN = [(0, 31), (9, 32.4), (21, 37), (32, 43.2), (39.5, 49.5), (47.5, 59.5), (54.5, 69.5), (58, 78), (59.6, 92), (61, 105), (61.8, 116), (60.8, 126), (57.4, 135)]
BROW = [(0, 74.5), (8.5, 69.8), (17, 66.8), (24.6, 66), (28.4, 71), (32.4, 80), (37, 86.6), (44.5, 92.2), (48.8, 100), (52, 109), (54.6, 118), (56.4, 127), (57.2, 134.6)]
# The inside of the hood, which wraps the photo from cheek to chin.
NECK = [(47.2 * np.cos(t), 100 + 47.6 * np.sin(t)) for t in np.radians(np.linspace(-12, 90, 10))]
COLLAR = [(55.5, 88), (59.4, 104), (61, 116), (59.4, 128.5), (54, 138.5), (45, 147.2), (33, 154), (20, 158.6), (9, 160.8), (0, 161.2)]
# The rest of the cloak, hidden behind until the wind gets under it.
CLOAK_OUT = [(47, 84), (52.5, 102), (53, 118), (49.5, 133), (43, 146)]
CLOAK_IN = [(12, 84), (14, 102), (17, 118), (20, 132), (25, 147)]

# U runs from the crown (or cheek) down, V from the opening to the outside edge.
NU, NV = 300, 150
U, V = np.meshgrid(np.linspace(0, 1, NU), np.linspace(0, 1, NV), indexing="ij")


def curve(points):
    p = np.array(points, float)
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    return CubicSpline(d / d[-1], p)(U[:, 0])


def bump(t):
    return np.exp(-t * t)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def between(inner, outer, v=V):
    i, o = curve(inner) if isinstance(inner, list) else inner, curve(outer) if isinstance(outer, list) else outer
    return [i[:, None, k] + (o - i)[:, None, k] * v for k in (0, 1)]


def pull(u0, u1, inside, outside, height, v0=-1, v1=2, bend=0.0):
    """
    A tension line: the cloth is drawn tight from a corner of the brow (u0)
    back over the head (u1), and sags away on either side of it.
    """
    d = U - (u0 + (u1 - u0) * V + bend * np.sin(np.pi * V))
    fade = smooth(v0 - .15, v0 + .15, V) * (1 - smooth(v1 - .35, v1 + .15, V))
    return height * fade * np.exp(-(np.sqrt(d * d + .011 ** 2) - .011) / np.where(d < 0, inside, outside))


def hood(side, wind=0.0):
    lr = lambda left, right: right if side > 0 else left
    folds = (
        pull(.235, .125, .085, .05, lr(11.5, 10.5), v1=.98, bend=.012)
        + pull(.44, .345, .075, .045, lr(11, 11.5), v1=1.2, bend=-.012)
        + pull(.62, .555, .06, .04, lr(6, 7), v0=.05, v1=1.4)
        + pull(.79, .75, .06, .05, lr(4, 3))
        + pull(0, 0, .05, .05, 3.6, v1=1.1)
        + pull(.145, .075, .035, .03, lr(2.2, 3.2), v0=.2, v1=1)
        - pull(.335, .265, .03, .03, lr(3, 2), v0=.15, v1=1.05)
    ) * (1 - .5 * wind)
    edge, crown = curve(BROW), curve(CROWN)
    # Where a fold reaches the outline, the outline gives with it.
    t = np.gradient(crown, axis=0)
    crown = crown + np.c_[t[:, 1], -t[:, 0]] / np.hypot(*t.T)[:, None] * (gaussian_filter(folds[:, -1], 5) * .2)[:, None]
    x, y = between(edge, crown, np.sin(V * np.pi / 2) ** .92)
    z = (30 - 12 * U + 8 * bump(U / .3)) * np.cos(V * np.pi / 2) + folds
    roll, thick = .07, 1 - .4 * smooth(.5, 1, U)
    z += thick * (2.6 * np.sqrt(np.clip(1 - ((V - roll / 2) / (roll / 2)) ** 2, 0, 1)) * (V < roll) - 2 * bump((V - roll * 1.35) / .03))
    z += wind * 7 * bump((V - .5) / .35) * bump((U - .35) / .3)
    return 100 + side * x, y, z


def collar(side):
    x, y = between(NECK, COLLAR)
    z = -5 * np.sin(np.pi * V)
    for a, b, w, height in ((.16, .3, .06, 3), (.46, .5, .06, 3.6), (.8, .72, .06, 3)):
        z = z + height * np.exp(-np.abs(V - a - (b - a) * U) / w) * smooth(.1, .6, U)
    return 100 + side * x, y, z


def cloak(side):
    x, y = between(CLOAK_IN, CLOAK_OUT)
    y = y + 1.1 * smooth(.6, 1, U) * np.sin(V * 11 + side)
    z = 16 * np.sqrt(np.clip(1.03 - V ** 3, 0, None))
    for c, height in ((.22, 4), (.42, 5), (.62, 5.4), (.82, 4)):
        z = z + height * np.exp(-np.abs(V - c - .05 * U * side) / .06) * smooth(0, .6, U)
    return 100 + side * x, y, z


def shadow(levels):
    """The hood's soft shadow on the photo, as steps of darkness."""
    n = np.arange(44, 156.1, .5)
    x, y = np.meshgrid(n, n)
    brow = np.r_[[(100 - a, b) for a, b in curve(BROW)[::-1]], [(100 + a, b) for a, b in curve(BROW)], [(156, 180), (44, 180)]]
    open_ = Path2D(brow).contains_points(np.c_[x.ravel(), y.ravel() - 3]).reshape(x.shape)
    dark = gaussian_filter(1.0 - open_, 13, mode="nearest") * .75 + gaussian_filter(1.0 - open_, 5, mode="nearest") * .25
    return tones(x, y, dark, levels, .2, 4)


def unit(v):
    v = np.array(v, float)
    return v / np.linalg.norm(v)


def light(x, y, z):
    """How bright the surface is: a key light from the top left, and a cold one behind."""
    p = np.stack([x, y, z], -1)
    n = np.cross(np.gradient(p, axis=0), np.gradient(p, axis=1))
    n /= np.linalg.norm(n, axis=-1, keepdims=True) + 1e-9
    n *= np.sign(np.median(n[..., 2]))
    facing = n[..., 2]
    key_from = unit((-.52, -.66, .54))
    key = np.clip((n @ key_from + .12) / 1.12, 0, 1)
    fill = np.clip((n @ unit((.8, -.15, .45)) + .1) / 1.1, 0, 1)
    shine = np.clip(n @ unit(key_from + np.array((0, 0, 1))), 0, 1) ** 14
    sheen = (1 - np.clip(facing, 0, 1)) ** 3
    turning = smooth(.5, .0, facing)
    behind = .42 * np.clip(n @ np.array((.93, -.28, -.12)), 0, 1) ** 2.2 + .2 * np.clip(n @ np.array((-.93, -.2, -.12)), 0, 1) ** 2.2
    hollow = np.clip((gaussian_filter(z, 7) - z) * .09, -.12, .5)
    total = .05 + .62 * key ** 1.15 + .13 * fill + .2 * shine + .10 * sheen * key + turning * behind
    return np.clip(total * (1 - hollow * 1.9), 0, 1) ** 1.22


def simplify(p, eps):
    if len(p) < 3:
        return p
    a, b = p[0], p[-1]
    d, q = b - a, p[1:-1] - a
    n = np.hypot(*d)
    off = np.hypot(*q.T) if n < 1e-9 else abs(d[0] * q[:, 1] - d[1] * q[:, 0]) / n
    i = int(off.argmax())
    if off[i] < eps:
        return np.array([a, b])
    return np.vstack([simplify(p[: i + 2], eps)[:-1], simplify(p[i + 1:], eps)])


def num(v):
    s = ("%.1f" % v).rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s.replace("-0.", "-.") if s.startswith("-0.") else s[1:] if s.startswith("0.") else s


def line(x, y):
    return "M" + "L".join(f"{num(a)} {num(b)}" for a, b in np.round(simplify(np.c_[x, y], .08), 1))


def ring(p, eps):
    p = p[:-1] if np.allclose(p[0], p[-1]) else p
    far = int(np.hypot(*(p - p[0]).T).argmax())
    r = np.round(np.vstack([simplify(p[: far + 1], eps)[:-1], simplify(np.vstack([p[far:], p[:1]]), eps)[:-1]]), 1)
    steps = [(num(a), num(b)) for a, b in np.round(np.diff(r, axis=0), 1) if a or b]
    body = "".join(("" if a.startswith("-") else " ") + a + ("" if b.startswith("-") else " ") + b for a, b in steps)
    return f"M{num(r[0, 0])} {num(r[0, 1])}l{body.strip()}z"


def outline(x, y):
    sides = [(x[0], y[0]), (x[:, -1], y[:, -1]), (x[-1, ::-1], y[-1, ::-1]), (x[::-1, 0], y[::-1, 0])]
    return ring(np.vstack([np.c_[a, b] for a, b in sides]), .1)


def tones(x, y, brightness, levels, eps, smallest):
    """One path per level, covering everywhere at least that bright."""
    area = lambda p: abs(np.sum(p[:-1, 0] * p[1:, 1] - p[1:, 0] * p[:-1, 1])) / 2
    tracer = contourpy.contour_generator(x=x, y=y, z=brightness, fill_type="OuterOffset", name="serial")
    paths = []
    for level in levels:
        rings = [p[a:b] for p, o in zip(*tracer.filled(level, 9)) for a, b in zip(o[:-1], o[1:])]
        paths.append("".join(ring(r, eps) for r in rings if area(r) > smallest))
    return paths


def colours(levels):
    ramp = LinearSegmentedColormap.from_list("greens", GREENS)
    return [to_hex(ramp((a + b) / 2)) for a, b in zip([0] + levels, levels + [levels[-1] + .06])]


def soften(brightness):
    """Smooths the broad cloth, and keeps the rolled edge of the brow crisp."""
    crisp = 1 - smooth(.12, .2, V)
    return gaussian_filter(brightness, 1.4) * crisp + gaussian_filter(brightness, 4) * (1 - crisp)


def half(side):
    x, y, z = hood(side)
    row = int(.155 * (NV - 1))
    sewn = slice(int(.02 * NU), int(.8 * NU))
    made = {
        "edge": outline(x, y),
        "calm": tones(x, y, soften(light(x, y, z)), CALM, .14, 1.8),
        "stitch": line(x[sewn, row], y[sewn, row]),
    }
    x, y, z = hood(side, 1)
    made["wind"] = tones(x, y, gaussian_filter(light(x, y, z), 4), WIND, .18, 5)
    x, y, z = collar(side)
    made["collarEdge"] = outline(x, y)
    made["collar"] = tones(x, y, gaussian_filter(light(x, y, z), 1.6) * (.2 + .55 * smooth(.25, .85, U)), INSIDE, .15, 1.5)
    x, y, z = cloak(side)
    made["cloakEdge"] = outline(x, y)
    made["cloak"] = tones(x, y, gaussian_filter(.7 * light(x, y, z), 2), CLOAK, .2, 3)
    return made


HEADER = """/*
 Made by scripts/shop/hood-cloth.py: change that and run it, not this.

 The dark green hood's cloth, as light: each path covers everywhere at least
 as bright as its tone, darkest first. `wind` is the same cloth filled by a
 gust, with its folds pulled smooth.
*/

"""

if __name__ == "__main__":
    ts = HEADER
    ts += "export const TONES = " + json.dumps({"calm": colours(CALM), "wind": colours(WIND), "collar": colours(INSIDE), "cloak": colours(CLOAK)}) + ";\n\n"
    ts += "/** The hood's shadow on the photo, lightest first. */\nexport const SHADOW = " + json.dumps(shadow(SHADOW), indent=1) + ";\n\n"
    ts += "interface HoodSide { edge: string; calm: string[]; stitch: string; wind: string[]; collarEdge: string; collar: string[]; cloakEdge: string; cloak: string[] }\n\n"
    ts += "\n\n".join(f"export const {name}: HoodSide = {json.dumps(half(side), indent=1)};" for name, side in (("LEFT", -1), ("RIGHT", 1)))
    OUT.write_text(ts + "\n")
    print(f"{OUT.name}: {len(ts) / 1024:.0f} KB")
