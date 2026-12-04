import type { CSSProperties } from "react";
import type { DecorationLayerProps, DesignSpec } from "../Decoration";
import { polar, seeded } from "./kit";
import { BowKnot, BowLoop, BowTail, CRYSTAL, r1, SNOW, sprig, STAR5, Stops, VELVET, type Ribbon } from "./noel";
import "./frostedWinterWreath.css";

/*
 Frosted Winter Wreath: fir branches laid round the photo in three rows,
 each overlapping the last, with snow on whatever faces up, pinecones,
 frosted berries, silver stars and a velvet bow.

 The branches are drawn in interleaved batches (every third one at a time),
 so they overlap like real layered greenery while the whole wreath is only
 a handful of paths.

 On hover the bow flutters as if someone opened the door, snow shakes loose
 from the top and falls past the sides (never over the face), and a shimmer
 of frost runs round the needles, catching each berry as it passes.
*/

const SECTORS = 12;
const frost: string[] = Array.from({ length: SECTORS }, () => "");
function row(count: number, r: number, tilt: number, len: number, seed: number) {
  const batches = ["", "", ""];
  for (let i = 0; i < count; i++) {
    const deg = (i * 360) / count + seed * 5;
    const base = polar(deg, r + (seeded(i, seed) - 0.5) * 2);
    const b = sprig(base, deg + 90 - tilt - (seeded(i, seed + 3) - 0.5) * 14, len, i + seed * 40);
    batches[i % 3] += b.d;
    frost[Math.floor((((deg + 90) % 360) / 360) * SECTORS) % SECTORS] += b.tips;
  }
  return batches;
}
const OUTER = row(24, 62.5, 31, 14, 1);
const MIDDLE = row(24, 59, 13, 14, 2);
const INNER = row(21, 55, 3, 13, 3);

/** Snow lying along an arc: soft clumps run together, deepest in the middle. */
function drift(from: number, to: number, r: number, depth: number, seed: number) {
  const n = Math.round(((to - from) * Math.PI * r) / 180 / 3.6);
  let d = "";
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const size = depth * (0.5 + 0.42 * Math.sin(Math.PI * t) + 0.16 * seeded(i, seed));
    const [x, y] = polar(from + (to - from) * t, r + (seeded(i, seed + 2) - 0.4) * 1.6 + size * 0.2);
    d += `M${r1(x - size)} ${r1(y)}a${r1(size)} ${r1(size)} 0 1 1 ${r1(size * 2)} 0a${r1(size)} ${r1(size)} 0 1 1 ${r1(-size * 2)} 0`;
  }
  return d;
}
const DRIFTS = [drift(203, 219, 66, 3.5, 1), drift(250, 292, 67, 4.4, 2), drift(304, 311, 67, 2.8, 3), drift(326, 343, 66, 3.3, 4)].join("");

const CONES: [number, number, number, number][] = [[226, 63, 118, 1], [240, 60, 156, 0.82], [318, 62, 44, 0.95]];
const BERRIES: [number, number, number][] = [
  [212, 57.6, 3.2], [205, 60.4, 2.7], [252, 57.4, 3], [305, 58.5, 3.2], [300, 65.5, 2.7], [334, 61, 3], [4, 64, 3.1], [12, 59, 2.6], [176, 63, 3.1], [168, 58.6, 2.6], [44, 64, 2.9], [138, 64.5, 2.9],
];
const STARS: [number, number, number][] = [[271, 59, 7], [187, 61, 4.8], [352, 59.4, 4.8], [27, 61, 4.4], [153, 60.5, 4.4]];

const FALL = [
  { x: 33, y: 62, s: 3.5, d: 0, dx: -7, dy: 92 }, { x: 41, y: 48, s: 2.4, d: 380, dx: -13, dy: 104 }, { x: 27, y: 74, s: 2.2, d: 700, dx: -4, dy: 80 }, { x: 46, y: 40, s: 3, d: 980, dx: -19, dy: 112 },
  { x: 167, y: 60, s: 3.2, d: 200, dx: 8, dy: 94 }, { x: 159, y: 47, s: 2.4, d: 560, dx: 14, dy: 106 }, { x: 173, y: 76, s: 2.3, d: 860, dx: 5, dy: 78 }, { x: 155, y: 40, s: 2.7, d: 1160, dx: 18, dy: 112 },
];

function Cone({ uid }: { uid: string }) {
  return (
    <g>
      <path d="M0 -9C4.6 -9 6.6 -4.4 6.2 .4C5.8 5.4 3 9.4 0 9.8C-3 9.4 -5.8 5.4 -6.2 .4C-6.6 -4.4 -4.6 -9 0 -9Z" fill={`url(#${uid}-cone)`} stroke="#2b1408" strokeWidth="1.1" />
      <path d="M-5.6 -3Q-3.6 -.4 -1.8 -3Q0 -.2 1.8 -3Q3.6 -.4 5.6 -3M-6 .8Q-4 3.4 -2.2 .8Q0 3.6 2.2 .8Q4 3.4 6 .8M-4.8 4.4Q-3 6.6 -1.6 4.4Q0 6.8 1.6 4.4Q3 6.6 4.8 4.4M-3.6 -6Q-1.8 -4 0 -6Q1.8 -4 3.6 -6" fill="none" stroke="#2b1408" strokeWidth="1" strokeLinecap="round" />
      <path d="M-4.6 -3.4Q-3.6 -2 -2.6 -3.2M-1 -3.4Q0 -1.8 1 -3.4M-5 .4Q-4 1.8 -3 .4M-1.2 .6Q0 2.2 1.2 .4M-3.6 4Q-3 5 -2 4.2" fill="none" stroke="#d9a878" strokeWidth=".8" strokeLinecap="round" />
    </g>
  );
}

function Front({ uid, phase, cycle }: DecorationLayerProps) {
  const play = phase === "play";
  const velvet: Ribbon = { fill: `url(#${uid}-velvet)`, inside: "#6f0917", shade: "#3d030c", line: "#38040c", hi: "#ff9a9c" };
  return (
    <>
      <defs>
        <linearGradient id={`${uid}-velvet`} x1="0" y1="0" x2=".2" y2="1"><Stops s={VELVET} /></linearGradient>
        {([["o", "#1d6146", "#0a3022"], ["m", "#2c8460", "#0f4530"], ["i", "#48a27b", "#17593f"]] as const).map(([k, a, b]) => (
          <linearGradient key={k} id={`${uid}-${k}`} gradientUnits="userSpaceOnUse" x1="50" y1="35" x2="140" y2="170"><Stops s={[[0, a], [1, b]]} /></linearGradient>
        ))}
        <linearGradient id={`${uid}-snow`} gradientUnits="userSpaceOnUse" x1="0" y1="26" x2="0" y2="88"><Stops s={SNOW} /></linearGradient>
        <linearGradient id={`${uid}-cone`} x1="0" y1="0" x2="1" y2="1"><Stops s={[[0, "#a86f43"], [1, "#4b2612"]]} /></linearGradient>
        <radialGradient id={`${uid}-berry`} cx=".36" cy=".3" r=".8"><Stops s={[[0, "#ff8f86"], [0.4, "#d3203a"], [1, "#700a1e"]]} /></radialGradient>
        <linearGradient id={`${uid}-silver`} x1="0" y1="0" x2="1" y2="1"><Stops s={[[0, "#ffffff"], [0.4, "#e3ecf6"], [0.68, "#9fb2c8"], [1, "#f2f7fd"]]} /></linearGradient>
      </defs>
      <g className={play ? "fw-play" : undefined}>
        <circle cx="100" cy="100" r="58.4" fill="none" stroke="#08261b" strokeWidth="14.6" />
        <g strokeLinejoin="round" strokeWidth=".9">
          {OUTER.map((d, i) => <path key={i} d={d} fill={`url(#${uid}-o)`} stroke="#041b12" />)}
          {MIDDLE.map((d, i) => <path key={i} d={d} fill={`url(#${uid}-m)`} stroke="#062619" />)}
          {INNER.map((d, i) => <path key={i} d={d} fill={`url(#${uid}-i)`} stroke="#0a3323" />)}
        </g>
        {/* Frost on the needle tips, a twelfth of the wreath at a time. */}
        <g fill="none" strokeLinecap="round">
          {frost.map((d, i) => <path key={i} className="fw-frost" d={d} stroke="#eef8ff" strokeWidth="1.1" style={{ "--i": i } as CSSProperties} />)}
        </g>
        <path d={DRIFTS} fill="#5f8fbd" transform="translate(.2 1.3)" />
        <path d={DRIFTS} fill={`url(#${uid}-snow)`} />
        {CONES.map(([a, r, turn, s], i) => {
          const [x, y] = polar(a, r);
          return (
            <g key={i} transform={`translate(${r1(x)} ${r1(y)}) rotate(${turn}) scale(${s})`}><Cone uid={uid} /></g>
          );
        })}
        {STARS.map(([a, r, s], i) => {
          const [x, y] = polar(a, r);
          return (
            <g key={i} transform={`translate(${r1(x)} ${r1(y)}) rotate(${i * 13 - 10}) scale(${s})`}>
              <g className="fw-star di" style={{ "--i": i } as CSSProperties}>
                <path d={STAR5} fill={`url(#${uid}-silver)`} stroke="#3c4d61" strokeWidth={r1(9 / s) / 10} strokeLinejoin="round" />
                <path d="M0 -.86V0L-.8 -.26M0 0L-.5 .68" fill="none" stroke="#fff" strokeWidth=".12" opacity=".8" />
              </g>
            </g>
          );
        })}
        {BERRIES.map(([a, r, s], i) => {
          const [x, y] = polar(a, r);
          return (
            <g key={i} transform={`translate(${r1(x)} ${r1(y)})`}>
              <circle r={s} fill={`url(#${uid}-berry)`} stroke="#45060f" strokeWidth=".9" />
              <path d={`M${-s * 0.86} ${-s * 0.2}A${s * 0.88} ${s * 0.88} 0 0 1 ${s * 0.7} ${-s * 0.5}Q${s * 0.1} ${-s * 0.5} ${-s * 0.2} ${-s * 0.1}Q${-s * 0.6} ${s * 0.1} ${-s * 0.86} ${-s * 0.2}Z`} fill="#fff" opacity=".82" />
              <circle className="fw-lit" r={s * 0.95} fill="#ffd9cf" style={{ "--i": (((a + 90) % 360) / 360) * SECTORS } as CSSProperties} />
            </g>
          );
        })}
        {/* The bow, with long tails. */}
        <g transform="translate(100 161) scale(1.2)">
          <g className="fw-tail fw-tail-l di"><g className="fw-gust fw-gust-l"><g transform="rotate(8) scale(1 1.12)"><BowTail rib={velvet} /></g></g></g>
          <g className="fw-tail di"><g className="fw-gust"><g transform="rotate(-8) scale(1 1.12)"><BowTail rib={velvet} flip /></g></g></g>
          <g className="fw-loop fw-loop-l"><BowLoop rib={velvet} /></g>
          <g className="fw-loop"><BowLoop rib={velvet} flip /></g>
          <BowKnot rib={velvet} />
        </g>
        {play && FALL.map((p, i) => (
          <g key={`${cycle}-${i}`} transform={`translate(${p.x} ${p.y})`}>
            <path className="fw-fall" d={CRYSTAL} fill="none" stroke="#fff" strokeWidth=".3" strokeLinecap="round" style={{ "--s": p.s, "--d": `${p.d}ms`, "--dx": `${p.dx}px`, "--dy": `${p.dy}px` } as CSSProperties} />
          </g>
        ))}
      </g>
    </>
  );
}

export const frostedWinterWreath: DesignSpec = {
  cycleMs: 3300,
  gapMs: 1500,
  front: (p) => <Front {...p} />,
};
