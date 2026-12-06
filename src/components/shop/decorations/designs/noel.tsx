/*
 Shared materials and drawing tools for the Christmas collection: one light
 (upper left, towards you), one gold, one snow, so eight different pieces
 still look made by the same hand. Everything here is computed once, when
 the module loads; the designs mount plain paths.
*/

import { rad, seeded } from "./kit";

/** One decimal: a tenth of a unit is invisible at every size we draw. */
export const r1 = (n: number) => Math.round(n * 10) / 10;

export type Pt = [number, number];

/** The collection's light: up, left and towards the viewer. Unit length. */
const L = { x: -0.42, y: -0.6, z: 0.68 };

/** Gradient stops from [offset, colour, opacity?]. */
export function Stops({ s }: { s: [number, string, number?][] }) {
  return s.map(([o, c, a], i) => <stop key={i} offset={o} stopColor={c} stopOpacity={a} />);
}

/** Polished gold, as bands of reflected room. */
export const GOLD: [number, string][] = [
  [0, "#7a4f14"], [0.14, "#d39b35"], [0.3, "#fff1c2"], [0.44, "#e0ad4b"], [0.66, "#9a6719"], [0.86, "#f2cf7d"], [1, "#a87224"],
];
export const GOLD_LINE = "#5a370b";
/** Red velvet, from the fold's lit edge to its shadow. */
export const VELVET: [number, string][] = [[0, "#e8394a"], [0.35, "#bd1528"], [0.75, "#7f0a1a"], [1, "#4f0510"]];
export const SNOW: [number, string][] = [[0, "#ffffff"], [0.55, "#e8f3fc"], [1, "#a9c8e4"]];

/** A four-point sparkle, unit radius. */
export const SPARK = "M0 -1C.11 -.24 .24 -.11 1 0C.24 .11 .11 .24 0 1C-.11 .24 -.24 .11 -1 0C-.24 -.11 -.11 -.24 0 -1Z";

/** A five-point star, unit radius, softly pointed. */
export const STAR5 = (() => {
  const p: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 ? 0.46 : 1;
    p.push(`${r1(r * Math.cos(a) * 100) / 100} ${r1(r * Math.sin(a) * 100) / 100}`);
  }
  return `M${p.join("L")}Z`;
})();

/** A six-armed snow crystal, unit radius, for strokes. */
export const CRYSTAL = Array.from({ length: 6 }, (_, i) => {
  const a = (i * Math.PI) / 3 - Math.PI / 2;
  const at = (r: number, d = 0) => `${Math.round(r * Math.cos(a + d) * 100) / 100} ${Math.round(r * Math.sin(a + d) * 100) / 100}`;
  return `M0 0L${at(1)}M${at(0.56)}L${at(0.86, 0.3)}M${at(0.56)}L${at(0.86, -0.3)}`;
}).join("");

/* ------------------------------------------------------------------ curves */

const xy = (p: Pt) => `${r1(p[0])} ${r1(p[1])}`;

/** A smooth run through points: quadratics joined at the midpoints. Starts with "M", or "L" to join a path. */
export function flow(pts: Pt[], join = "M"): string {
  let d = join + xy(pts[0]);
  for (let i = 1; i < pts.length - 2; i++) {
    const [a, b] = [pts[i], pts[i + 1]];
    d += `Q${xy(a)} ${xy([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])}`;
  }
  return pts.length > 2 ? `${d}Q${xy(pts[pts.length - 2])} ${xy(pts[pts.length - 1])}` : `${d}L${xy(pts[1])}`;
}

/* ------------------------------------------------------------------- tubes */

interface Sample { x: number; y: number; nx: number; ny: number }

/**
 * A round tube along a centreline, lit by the collection's light. The lit
 * and shaded parts are worked out from the surface, so the highlight slides
 * across the tube as it bends, the way it does on a real cane or cord.
 */
export function tube(curve: (t: number) => Pt, half: number, steps = 24) {
  // Walk the curve, then space the samples evenly by length.
  const N = 400;
  const raw: { p: Pt; s: number }[] = [];
  for (let i = 0, s = 0; i <= N; i++) {
    const p = curve(i / N);
    if (i) s += Math.hypot(p[0] - raw[i - 1].p[0], p[1] - raw[i - 1].p[1]);
    raw.push({ p, s });
  }
  const length = raw[N].s;
  const at = (s: number): Pt => {
    // Past either end it carries straight on, so patterns run off the tip.
    if (s < 0 || s > length) {
      const [a, b] = s < 0 ? [raw[8], raw[0]] : [raw[N - 8], raw[N]];
      const k = (s < 0 ? -s : s - length) / Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]);
      return [b.p[0] + (b.p[0] - a.p[0]) * k, b.p[1] + (b.p[1] - a.p[1]) * k];
    }
    let lo = 1;
    let hi = N;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (raw[mid].s < s) lo = mid + 1;
      else hi = mid;
    }
    const a = raw[lo - 1];
    const b = raw[lo];
    const t = (s - a.s) / (b.s - a.s || 1);
    return [a.p[0] + (b.p[0] - a.p[0]) * t, a.p[1] + (b.p[1] - a.p[1]) * t];
  };
  const sample = (s: number): Sample => {
    const a = at(s - 0.6);
    const b = at(s + 0.6);
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const [x, y] = at(s);
    return { x, y, nx: -(b[1] - a[1]) / d, ny: (b[0] - a[0]) / d };
  };
  const put = (q: Sample, u: number): Pt => [q.x + q.nx * u * half, q.y + q.ny * u * half];
  /** The point at length `s`, `u` across (−1 one edge, 1 the other). */
  const on = (s: number, u: number) => put(sample(s), u);
  const list = Array.from({ length: steps + 1 }, (_, i) => sample((length * i) / steps));

  const near = list.map((q) => put(q, 1));
  const far = list.map((q) => put(q, -1)).reverse();
  const cap = (p: Pt) => `A${half} ${half} 0 0 0 ${xy(p)}`;
  /** The tube's outline, with round ends. */
  const body = `${flow(near)}${cap(far[0])}${flow(far, "L")}${cap(near[0])}Z`;

  /** How bright the surface is at `u` across. */
  const lit = (q: Sample, u: number) => (q.nx * L.x + q.ny * L.y) * u + Math.sqrt(Math.max(0, 1 - u * u)) * L.z;

  /** Everywhere darker than `level`, as a band along each edge. */
  const shade = (level: number) => {
    const edge = (side: 1 | -1) => {
      const inner = list.map((q) => {
        if (lit(q, side) >= level) return put(q, side);
        // The surface brightens steadily inwards from a dark edge: bisect for the line.
        let dark = 1;
        let light = -0.2;
        for (let i = 0; i < 9; i++) {
          const mid = (dark + light) / 2;
          if (lit(q, side * mid) < level) dark = mid;
          else light = mid;
        }
        return put(q, side * dark);
      });
      return `${flow(list.map((q) => put(q, side * 1.05)))}${flow(inner.reverse(), "L")}Z`;
    };
    return edge(1) + edge(-1);
  };

  /** The brightest line along the tube between two shares of its length, for stroking as a glint. */
  const gloss = (from: number, to: number) => {
    const n = Math.max(3, Math.round(steps * (to - from)));
    return flow(Array.from({ length: n + 1 }, (_, i) => {
      const q = sample(length * (from + ((to - from) * i) / n));
      return put(q, ((q.nx * L.x + q.ny * L.y) / 0.73) * 0.56);
    }));
  };

  /** A helical stripe: `w` long, starting at `s`, winding `lean` along as it crosses. */
  const stripe = (s: number, w: number, lean: number) => {
    const us = [-1, -0.85, -0.45, 0, 0.45, 0.85, 1];
    const edge = (s0: number) => us.map((u) => on(s0 + (lean * Math.asin(u)) / Math.PI, u * 1.02));
    return `${flow(edge(s))}${flow(edge(s + w).reverse(), "L")}Z`;
  };

  /** A short glint on the stripe that starts at `s`, where the brightest line crosses it. */
  const glint = (s: number, w: number, lean: number) => {
    let u = 0;
    for (let i = 0; i < 3; i++) {
      const q = sample(s + w / 2 + (lean * Math.asin(u)) / Math.PI);
      u = ((q.nx * L.x + q.ny * L.y) / 0.73) * 0.58;
    }
    const c = s + w / 2 + (lean * Math.asin(u)) / Math.PI;
    return c < 2 || c > length - 1 ? "" : `M${xy(on(c - w * 0.16, u))}L${xy(on(c + w * 0.16, u))}`;
  };

  /** A collar round the tube: `w` long, standing proud of it, its edges bowed like a ring seen side on. */
  const collar = (s: number, w: number, proud = 1.12, bow = 1.5) => {
    const us = [-1, -0.8, 0, 0.8, 1];
    const edge = (s0: number) => us.map((u) => on(s0 + bow * Math.sqrt(1 - u * u), u * proud));
    return `${flow(edge(s))}${flow(edge(s + w).reverse(), "L")}Z`;
  };

  return { length, on, body, shade, gloss, stripe, glint, collar };
}

/* ------------------------------------------------------------------ fir */

/**
 * One fir sprig as a spiky outline, growing from `base` towards `heading`
 * degrees, and the frost on its outer needles as short strokes.
 */
export function sprig(base: Pt, heading: number, len: number, seed: number, width = 1): { d: string; tips: string } {
  const a = rad(heading);
  const at = (u: number, v: number): Pt => [base[0] + u * Math.cos(a) - v * Math.sin(a), base[1] + u * Math.sin(a) + v * Math.cos(a)];
  const n = 6;
  const side = (s: 1 | -1) => {
    const pts: Pt[] = [];
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const w = (5.7 - 3.7 * t) * width * (0.85 + 0.3 * seeded(seed, i * s + 7));
      pts.push(at(len * t, s * width), at(len * t + 4.6 - 1.9 * t, s * w));
    }
    return pts;
  };
  const up = side(-1);
  const down = side(1).reverse();
  const tip = at(len + 4.4, 0);
  const tips = [1, 5, 9].map((i) => `M${xy(up[i])}L${xy([up[i][0] * 0.7 + up[i - 1][0] * 0.3, up[i][1] * 0.7 + up[i - 1][1] * 0.3])}`).join("");
  return { d: `M${up.map(xy).join("L")}L${xy(tip)}L${down.map(xy).join("L")}Z`, tips: `${tips}M${xy(tip)}L${xy(at(len + 1.6, 0))}` };
}

/* --------------------------------------------------------------------- bows */

/**
 * Ribbon, in the pieces a bow is tied from, so each design can move them its
 * own way. Everything is drawn from the knot at 0 0; a loop reaches about 24.
 */
export interface Ribbon { fill: string; inside: string; shade: string; line: string; hi: string }

export function BowLoop({ rib, flip }: { rib: Ribbon; flip?: boolean }) {
  return (
    <g transform={flip ? "scale(-1 1)" : undefined}>
      <path d="M0 -1.8C-4.4 -9.8 -12.6 -15 -18.8 -13.2C-24.8 -11.4 -25.2 -1 -20.8 3.6C-16.6 7.8 -6.8 5.4 0 2Z" fill={rib.fill} stroke={rib.line} strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M-8.6 -1.4C-11.6 -6 -16 -9.2 -18.8 -8.2C-21.6 -7 -21.4 -1.6 -18.8 .4C-16 2.2 -11.8 1.2 -8.6 -1.4Z" fill={rib.inside} stroke={rib.line} strokeWidth=".7" strokeLinejoin="round" />
      <path d="M-20.8 3.6C-16.6 7.8 -6.8 5.4 0 2L-1.4 .4C-7 3 -15.4 4.4 -18.6 1.6C-20 .6 -21.4 -.4 -22.6 -3C-22.8 -.4 -22.2 2 -20.8 3.6Z" fill={rib.shade} opacity=".5" />
      <path d="M-1.6 -.8C-4 -3.4 -6.6 -5.4 -9.6 -6.8M-1.6 .6C-4 1 -6.4 .8 -8.4 0" fill="none" stroke={rib.line} strokeWidth=".8" strokeLinecap="round" opacity=".7" />
      <path d="M-6 -9C-10 -12.2 -14.6 -13.8 -18.2 -12" fill="none" stroke={rib.hi} strokeWidth="1.3" strokeLinecap="round" opacity=".85" />
    </g>
  );
}

export function BowTail({ rib, flip }: { rib: Ribbon; flip?: boolean }) {
  return (
    <g transform={flip ? "scale(-1 1)" : undefined}>
      <path d="M-2.6 .6C-5.4 6 -10.6 11.4 -11.4 22.4L-7 19.4L-3.2 24C-3.6 15.6 .4 9.6 2.4 2.4Z" fill={rib.fill} stroke={rib.line} strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M-3.2 24C-3.6 15.6 .4 9.6 2.4 2.4L0 1.6C-2.4 8.4 -6.2 13.4 -6.4 20.2Z" fill={rib.shade} opacity=".45" />
      <path d="M-4.6 5.6C-7 9.6 -9.4 13.4 -10.2 18.4" fill="none" stroke={rib.hi} strokeWidth="1" strokeLinecap="round" opacity=".6" />
    </g>
  );
}

export function BowKnot({ rib }: { rib: Ribbon }) {
  return (
    <g>
      <path d="M-4 -3.8C-1.8 -5.4 1.8 -5.4 4 -3.8C5.4 -1.4 5.4 1.6 4 4C1.8 5.4 -1.8 5.4 -4 4C-5.4 1.6 -5.4 -1.4 -4 -3.8Z" fill={rib.fill} stroke={rib.line} strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M1.2 -4.4C2 -1.6 2 1.8 1.2 4.6C2.4 4.6 3.4 4.4 4 4C5.4 1.6 5.4 -1.4 4 -3.8C3.2 -4.3 2.2 -4.5 1.2 -4.4Z" fill={rib.shade} opacity=".5" />
      <path d="M-2.4 -3.4C-3.2 -1.6 -3.2 .2 -2.8 1.8" fill="none" stroke={rib.hi} strokeWidth="1.1" strokeLinecap="round" opacity=".85" />
    </g>
  );
}
