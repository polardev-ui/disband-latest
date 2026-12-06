import type { CSSProperties } from "react";
import type { DecorationLayerProps, DesignSpec } from "../Decoration";
import { polar, seeded } from "./kit";
import { BowKnot, BowLoop, BowTail, CRYSTAL, flow, GOLD, GOLD_LINE, r1, STAR5, Stops, type Pt, type Ribbon } from "./noel";
import "./theBigPresent.css";

/*
 The Big Present: a big glossy red box at the photo's lower left, two smaller
 ones beside it, and a length of gold ribbon that unwinds from its bow and
 twists up round the photo.

 The boxes are drawn from their corners in one shared projection, so every
 face, ribbon and lid agrees. The lid is hinged on the side nearest the
 photo, so it opens away from the face.

 On hover: the box crouches, the bow slackens, the lid lifts with a little
 bounce and gold light comes out, with stars and confetti riding up the
 outside of the photo. Then it closes softly and the bow pulls itself tight.
*/

/* -------------------------------------------------------------------- boxes */

const lerp = (p: Pt, q: Pt, t: number): Pt => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
const up = (p: Pt, h: number): Pt => [p[0], p[1] - h];
const poly = (...pts: Pt[]) => `M${pts.map((p) => `${r1(p[0])} ${r1(p[1])}`).join("L")}Z`;

/** A box seen from its corner: A left, B nearest, C right, `h` tall with a `lid` on. */
function box(A: Pt, B: Pt, C: Pt, h: number, lid: number, grow: number) {
  const D: Pt = [A[0] + C[0] - B[0], A[1] + C[1] - B[1]];
  const mid = lerp(A, C, 0.5);
  const out = (p: Pt): Pt => [mid[0] + (p[0] - mid[0]) * grow, mid[1] + (p[1] - mid[1]) * grow];
  const [a, b, c, d] = [A, B, C, D].map(out);
  const low = h - 1.6;
  const high = h + lid;
  /** The ribbon's share of an edge. */
  const [r0, r1_] = [0.4, 0.6];
  const wall = (p: Pt, q: Pt, from: number, to: number) => poly(up(p, from), up(q, from), up(q, to), up(p, to));
  return {
    front: wall(A, B, 0, h),
    side: wall(B, C, 0, h),
    mouth: poly(up(A, h), up(B, h), up(C, h), up(D, h)),
    bands: [wall(lerp(A, B, r0), lerp(A, B, r1_), 0, h), wall(lerp(B, C, r0), lerp(B, C, r1_), 0, h)],
    lidFront: wall(a, b, low, high),
    lidSide: wall(b, c, low, high),
    lidTop: poly(up(a, high), up(b, high), up(c, high), up(d, high)),
    lidBands: [
      wall(lerp(a, b, r0), lerp(a, b, r1_), low, high),
      wall(lerp(b, c, r0), lerp(b, c, r1_), low, high),
      poly(up(lerp(a, b, r0), high), up(lerp(a, b, r1_), high), up(lerp(d, c, r1_), high), up(lerp(d, c, r0), high)),
      poly(up(lerp(a, d, r0), high), up(lerp(a, d, r1_), high), up(lerp(b, c, r1_), high), up(lerp(b, c, r0), high)),
    ],
    under: poly(up(A, low), up(B, low), up(C, low), up(C, low - 3), up(B, low - 3.4), up(A, low - 3)),
    edge: `M${r1(a[0] + 0.8)} ${r1(a[1] - high + 0.9)}L${r1(b[0])} ${r1(b[1] - high + 0.9)}L${r1(c[0] - 0.8)} ${r1(c[1] - high + 0.9)}`,
    corner: `M${r1(B[0])} ${r1(B[1] - 1)}V${r1(B[1] - low + 3)}`,
    sheen: poly(up(lerp(A, B, 0.08), 2), up(lerp(A, B, 0.2), 1), up(lerp(A, B, 0.34), h - 5), up(lerp(A, B, 0.22), h - 5)),
    bow: up(mid, high - 0.6),
    hinge: up(c, low),
    at: (s: number, t: number): Pt => up(lerp(A, B, s), t),
  };
}
type Box = ReturnType<typeof box>;

const BIG = box([-31, -7], [8, 0], [30, -10.4], 35, 10, 1.1);
const MED = box([-17, -4], [3, 0], [17, -6], 19, 6.4, 1.12);
const SMALL = box([-12, -2.8], [3, 0], [12, -4.4], 12.6, 4.8, 1.13);
/** Snowflakes printed on the big one's paper. */
const PRINT: [number, number, number][] = [[0.13, 27, 3.4], [0.28, 13.4, 2.8], [0.1, 7, 2.2], [0.74, 25, 3], [0.88, 12, 3.4], [0.7, 6.4, 2]];

interface Paper { id: string; front: string; side: string; top: string; line: string }

function Wrapped({ b, p, uid, print }: { b: Box; p: Paper; uid: string; print?: boolean }) {
  return (
    <g strokeLinejoin="round">
      <path d={b.front} fill={p.front} stroke={p.line} strokeWidth="1.5" />
      <path d={b.side} fill={p.side} stroke={p.line} strokeWidth="1.5" />
      {print && PRINT.map(([s, t, r], i) => {
        const [x, y] = b.at(s, t);
        return <path key={i} d={CRYSTAL} transform={`translate(${r1(x)} ${r1(y)}) skewY(10) scale(${r})`} fill="none" stroke="#ff8f88" strokeWidth=".24" strokeLinecap="round" opacity=".75" />;
      })}
      <path d={b.sheen} fill="#fff" opacity=".2" />
      <path d={b.bands[0]} fill={`url(#${uid}-rib)`} stroke={GOLD_LINE} strokeWidth=".9" />
      <path d={b.bands[1]} fill="#b27a26" stroke={GOLD_LINE} strokeWidth=".9" />
      <path d={b.corner} stroke="#fff" strokeWidth=".8" opacity=".45" />
    </g>
  );
}

function Lid({ b, p, uid }: { b: Box; p: Paper; uid: string }) {
  return (
    <g strokeLinejoin="round">
      <path d={b.lidFront} fill={p.front} stroke={p.line} strokeWidth="1.5" />
      <path d={b.lidSide} fill={p.side} stroke={p.line} strokeWidth="1.5" />
      <path d={b.lidTop} fill={p.top} stroke={p.line} strokeWidth="1.5" />
      <path d={b.lidBands[0]} fill={`url(#${uid}-rib)`} stroke={GOLD_LINE} strokeWidth=".8" />
      <path d={b.lidBands[1]} fill="#b27a26" stroke={GOLD_LINE} strokeWidth=".8" />
      <path d={b.lidBands[2]} fill="#f1cb76" stroke={GOLD_LINE} strokeWidth=".7" />
      <path d={b.lidBands[3]} fill="#f9dd98" stroke={GOLD_LINE} strokeWidth=".7" />
      <path d={b.edge} fill="none" stroke="#fff" strokeWidth=".9" strokeLinecap="round" opacity=".6" />
    </g>
  );
}

/* ------------------------------------------------------------------- ribbon */

/** Satin ribbon laid round the photo, turning over now and then to show its other side. */
const STREAMER = (() => {
  // Where it turns over, as a share of its length. Both ends stay flat.
  const turns = [0.33, 0.58, 0.81];
  const ends = [0, ...turns, 1];
  const steps = 22;
  const at = (t: number): Pt =>
    // Off the bow, round the photo's edge, then a flick outwards at the end.
    polar(137 + t * 182, 57.4 + 9 * Math.max(0, 1 - t * 6) ** 2 + 15 * Math.max(0, (t - 0.8) / 0.2) ** 2 + 0.35 * Math.sin(t * 24));
  /** How far each edge sits from the middle: full width, but edge-on at a turn. */
  const half = (t: number) => {
    const d = Math.min(1, Math.min(...turns.map((x) => Math.abs(t - x))) / 0.062);
    return (4.3 - 0.5 * t) * (0.08 + 0.92 * Math.sin((d * Math.PI) / 2));
  };
  const faces = ["", ""];
  let light = "";
  for (let k = 0; k < ends.length - 1; k++) {
    const outer: Pt[] = [];
    const inner: Pt[] = [];
    for (let j = 0; j <= steps; j++) {
      const t = ends[k] + ((ends[k + 1] - ends[k]) * j) / steps;
      const a = at(t - 0.004);
      const b = at(t + 0.004);
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n: Pt = [((b[1] - a[1]) / d) * half(t), ((a[0] - b[0]) / d) * half(t)];
      const p = at(t);
      outer.push([p[0] + n[0], p[1] + n[1]]);
      inner.push([p[0] - n[0], p[1] - n[1]]);
    }
    // The loose end is cut to a swallowtail.
    const notch = k === ends.length - 2 ? `L${at(0.955).map(r1).join(" ")}` : "";
    faces[k % 2] += `${flow(outer)}${notch}${flow([...inner].reverse(), "L")}Z`;
    light += flow(outer.slice(5, 17).map((q, i) => lerp(q, inner[i + 5], k % 2 ? 0.8 : 0.22)));
  }
  return { faces, light };
})();

const FLAKES: [number, number, number][] = [[-7, 66, 7.4], [-28, 74, 5], [14, 70, 4.6], [33, 63, 3.8]];
const STARS: [number, number, number][] = [[-17, 80, 2.4], [-62, 74, 2.4], [5, 79, 2.3], [23, 61, 2.2], [205, 70, 2.3], [240, 69, 2.7]];

/** Beams out of the gap on the lid's open side. */
const BEAMS = [-176, -159, -141, -124, -108].map((a, i) => {
  const far = 52 - (i % 2) * 10;
  return poly([-14, -42], polar(a - 4, far, -14, -42), polar(a + 4, far, -14, -42));
}).join("");

const POP = Array.from({ length: 16 }, (_, i) => ({
  x: -22 + seeded(i, 1) * 16,
  // Up the outside of the photo, fanning left; never across it.
  dx: -34 + seeded(i, 2) * 42,
  dy: -40 - ((i * 5) % 16) * 4.4,
  d: 980 + i * 70,
  star: i % 3 === 0,
  s: 1.6 + seeded(i, 4) * 1.6,
  c: ["#ffe08a", "#fff6d8", "#ff6a6a", "#8fe0b4", "#a9dcff"][i % 5],
  t: 200 + seeded(i, 5) * 320,
}));

function Front({ uid, phase, cycle }: DecorationLayerProps) {
  const play = phase === "play";
  const satin: Ribbon = { fill: `url(#${uid}-satin)`, inside: "#a56a17", shade: "#6b410c", line: GOLD_LINE, hi: "#fffdf0" };
  const red: Paper = { id: "red", front: `url(#${uid}-red)`, side: `url(#${uid}-redS)`, top: "#f0525c", line: "#43040e" };
  const green: Paper = { id: "green", front: `url(#${uid}-green)`, side: "#0b4630", top: "#3fa377", line: "#042318" };
  const ice: Paper = { id: "ice", front: `url(#${uid}-ice)`, side: "#6f9cc4", top: "#eef8ff", line: "#26486a" };
  return (
    <>
      <defs>
        <linearGradient id={`${uid}-red`} x1="0" y1="0" x2="1" y2="1"><Stops s={[[0, "#ee4150"], [0.45, "#cf1b30"], [1, "#9c0c20"]]} /></linearGradient>
        <linearGradient id={`${uid}-redS`} x1="0" y1="0" x2="1" y2="1"><Stops s={[[0, "#970d20"], [1, "#5c0412"]]} /></linearGradient>
        <linearGradient id={`${uid}-green`} x1="0" y1="0" x2="1" y2="1"><Stops s={[[0, "#34966a"], [1, "#11583c"]]} /></linearGradient>
        <linearGradient id={`${uid}-ice`} x1="0" y1="0" x2="1" y2="1"><Stops s={[[0, "#f4fbff"], [1, "#a9cfec"]]} /></linearGradient>
        <linearGradient id={`${uid}-rib`} x1="0" y1="0" x2="1" y2="0"><Stops s={[[0, "#c48a30"], [0.3, "#fff0bd"], [0.55, "#efc468"], [1, "#b57d27"]]} /></linearGradient>
        <linearGradient id={`${uid}-satin`} x1="0" y1="0" x2=".3" y2="1"><Stops s={[[0, "#fff3c6"], [0.35, "#f2c766"], [0.75, "#c68a2c"], [1, "#935d14"]]} /></linearGradient>
        <linearGradient id={`${uid}-tape`} gradientUnits="userSpaceOnUse" x1="45" y1="60" x2="150" y2="110"><Stops s={GOLD} /></linearGradient>
        <linearGradient id={`${uid}-tapeB`} gradientUnits="userSpaceOnUse" x1="45" y1="60" x2="150" y2="110"><Stops s={[[0, "#a56c1d"], [0.5, "#d19c40"], [1, "#9a6419"]]} /></linearGradient>
        <radialGradient id={`${uid}-in`} cx=".45" cy=".5" r=".6"><Stops s={[[0, "#fffbe0"], [0.5, "#ffd560"], [1, "#e88a1c"]]} /></radialGradient>
        <radialGradient id={`${uid}-burst`} gradientUnits="userSpaceOnUse" cx="-18" cy="-46" r="45"><Stops s={[[0, "#fff3bd", 0.95], [0.3, "#ffd468", 0.5], [0.65, "#ffbd42", 0.14], [1, "#ffb02e", 0]]} /></radialGradient>
        <radialGradient id={`${uid}-floor`}><Stops s={[[0, "#000", 0.45], [1, "#000", 0]]} /></radialGradient>
      </defs>
      <g className={play ? "bp-play" : undefined}>
        {/* The ribbon off the bow, round the photo. */}
        <g className="bp-tape">
          <path d={STREAMER.faces[1]} fill={`url(#${uid}-tapeB)`} stroke={GOLD_LINE} strokeWidth=".9" strokeLinejoin="round" />
          <path d={STREAMER.faces[0]} fill={`url(#${uid}-tape)`} stroke={GOLD_LINE} strokeWidth=".9" strokeLinejoin="round" />
          <path d={STREAMER.light} fill="none" stroke="#fffdf0" strokeWidth=".9" strokeLinecap="round" opacity=".85" />
        </g>
        {FLAKES.map(([a, r, s], i) => {
          const [x, y] = polar(a, r);
          return (
            <g key={i} transform={`translate(${r1(x)} ${r1(y)})`}>
              <g className="bp-flake di" style={{ "--i": i } as CSSProperties}>
                <path d={CRYSTAL} transform={`scale(${s})`} fill="none" stroke="#4f86b5" strokeWidth={r1(27 / s) / 10} strokeLinecap="round" />
                <path d={CRYSTAL} transform={`scale(${s})`} fill="none" stroke="#f1faff" strokeWidth={r1(13 / s) / 10} strokeLinecap="round" />
              </g>
            </g>
          );
        })}
        {STARS.map(([a, r, s], i) => {
          const [x, y] = polar(a, r);
          return <g key={i} transform={`translate(${r1(x)} ${r1(y)}) rotate(${i * 23}) scale(${s})`}><path className="bp-star di" d={STAR5} fill="#ffdf8c" style={{ "--i": i } as CSSProperties} /></g>;
        })}
        <ellipse cx="80" cy="195.6" rx="72" ry="5" fill={`url(#${uid}-floor)`} />
        {/* The middle one stands behind the other two. */}
        <g transform="translate(125 195)">
          <g className="bp-nudge" style={{ "--i": 2 } as CSSProperties}>
            <Wrapped b={MED} p={green} uid={uid} /><Lid b={MED} p={green} uid={uid} />
            <g transform={`translate(${r1(MED.bow[0])} ${r1(MED.bow[1])}) scale(.5)`}><BowLoop rib={satin} /><BowLoop rib={satin} flip /><BowKnot rib={satin} /></g>
          </g>
        </g>
        {/* The big one. */}
        <g transform="translate(53 197) scale(.87)">
          <g className="bp-box">
            <Wrapped b={BIG} p={red} uid={uid} print />
            <path d={BIG.under} fill="#3d030c" opacity=".42" />
            <path d={BIG.mouth} fill="#5c0412" />
            <path className="bp-inside" d={BIG.mouth} fill={`url(#${uid}-in)`} />
            <g className="bp-burst" fill={`url(#${uid}-burst)`}>
              <circle cx="-18" cy="-46" r="46" opacity=".75" />
              <path d={BEAMS} opacity=".7" />
            </g>
            {play && POP.map((c, i) => (
              <g key={`${cycle}-${i}`} transform={`translate(${r1(c.x)} -42)`}>
                <g className="bp-pop" style={{ "--d": `${c.d}ms`, "--dx": `${r1(c.dx)}px`, "--dy": `${r1(c.dy)}px`, "--t": `${r1(c.t)}deg` } as CSSProperties}>
                  {c.star ? <path d={STAR5} transform={`scale(${r1(c.s + 0.8)})`} fill="#ffe08a" stroke="#b27a26" strokeWidth=".2" /> : <rect x={r1(-c.s)} y={r1(-c.s * 0.5)} width={r1(c.s * 2)} height={r1(c.s)} rx=".4" fill={c.c} />}
                </g>
              </g>
            ))}
            <g transform={`translate(${r1(BIG.hinge[0])} ${r1(BIG.hinge[1])})`}>
              <g className="bp-lid">
                <g transform={`translate(${r1(-BIG.hinge[0])} ${r1(-BIG.hinge[1])})`}>
                  <Lid b={BIG} p={red} uid={uid} />
                  <g transform={`translate(${r1(BIG.bow[0])} ${r1(BIG.bow[1])}) scale(.88)`}>
                    <g className="bp-end bp-end-l"><g transform="rotate(40) scale(.8)"><BowTail rib={satin} /></g></g>
                    <g className="bp-end"><g transform="rotate(-34) scale(.8)"><BowTail rib={satin} flip /></g></g>
                    <g className="bp-loop bp-loop-l"><g transform="rotate(30) scale(.78)"><BowLoop rib={satin} /></g></g>
                    <g className="bp-loop"><g transform="rotate(-30) scale(.78)"><BowLoop rib={satin} flip /></g></g>
                    <g className="bp-loop bp-loop-l"><BowLoop rib={satin} /></g>
                    <g className="bp-loop"><BowLoop rib={satin} flip /></g>
                    <g className="bp-knot"><BowKnot rib={satin} /></g>
                  </g>
                </g>
              </g>
            </g>
          </g>
        </g>
        <g transform="translate(97 198)">
          <g className="bp-nudge" style={{ "--i": 1 } as CSSProperties}>
            <Wrapped b={SMALL} p={ice} uid={uid} /><Lid b={SMALL} p={ice} uid={uid} />
            <g transform={`translate(${r1(SMALL.bow[0])} ${r1(SMALL.bow[1])}) scale(.38)`}><BowLoop rib={satin} /><BowLoop rib={satin} flip /><BowKnot rib={satin} /></g>
          </g>
        </g>
      </g>
    </>
  );
}

export const theBigPresent: DesignSpec = {
  cycleMs: 4000,
  gapMs: 1500,
  front: (p) => <Front {...p} />,
};
