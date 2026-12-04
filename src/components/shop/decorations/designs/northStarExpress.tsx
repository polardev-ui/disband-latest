import type { CSSProperties, ReactNode } from "react";
import type { DecorationLayerProps, DesignSpec } from "../Decoration";
import { arcTail, behindClip, f, polar, rad } from "./kit";
import { GOLD_LINE, r1, SPARK, Stops, type Pt } from "./noel";
import "./northStarExpress.css";

/*
 North Star Express: a faceted gold North Star on a tilted orbit round the
 photo, its comet tail sweeping down one side and under the chin, with an
 icy blue companion and a few small stars on orbits of their own.

 Everything travels by the same trick as Moonlit Orbit: a turning group in
 a squashed frame, so the path is an exact ellipse however it is eased. The
 near side of the ellipse runs just below the photo and the far side behind
 it, so a lap never crosses the face.

 On hover the star leaves for one lap: a small run-up, away behind the head,
 round the far side, flaring as it passes in front, and home. The others
 follow at their own speeds. Its long tail draws out and fades, and the
 stardust it sheds hangs where it was dropped: each speck's delay is worked
 out from the same easing curve the star flies on.
*/

const O = { x: 104, y: 113 };
const TILT = -13;
const K = 0.54;
const CLIP = behindClip(O.x, O.y, TILT);
const HOME = -27;
const R = 79;

/* The lap, as written in northStarExpress.css: it must match ns-lap there. */
const LAP_MS = 3300;
const LEG = { from: 0.08, to: 0.84, back: 8, over: 364, ease: [0.4, 0, 0.55, 1] as const };

/** When (ms) the star has travelled `deg` from home. */
function whenAt(deg: number): number {
  const goal = (deg + LEG.back) / (LEG.back + LEG.over);
  const [x1, y1, x2, y2] = LEG.ease;
  const b = (a: number, c: number, t: number) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t * t * c + t ** 3;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 30; i++) {
    const m = (lo + hi) / 2;
    if (b(y1, y2, m) < goal) lo = m;
    else hi = m;
  }
  return Math.round(LAP_MS * (LEG.from + (LEG.to - LEG.from) * b(x1, x2, lo)));
}

/** A point of the orbit on the canvas. */
function onOrbit(deg: number, r: number): Pt {
  const [x, y] = polar(deg, r, 0, 0);
  const c = Math.cos(rad(TILT));
  const s = Math.sin(rad(TILT));
  return [O.x + x * c - y * K * s, O.y + x * s + y * K * c];
}

/** Stardust along the part of the lap you can see, a little scattered. */
const DUST = [20, 34, 128, 141, 153, 166, 180, 193, 206, 219, 232, 246, 259, 273, 288, 302, 318, 334].map((travelled, i) => {
  const [x, y] = onOrbit(HOME - travelled, R + ((i * 7) % 5) * 2.2 - 4.4);
  return { x: r1(x), y: r1(y), d: whenAt(travelled) + 60, s: 1.6 + ((i * 5) % 4) * 0.8, ice: i % 3 === 1 };
});

interface Facets { lit: string; dim: string; outline: string }
/** An eight-pointed star cut like a jewel: every point has a lit and a shaded half. */
function cut(long: [number, number, number, number], short: number, waist: number): Facets {
  const p = (deg: number, r: number) => polar(deg, r, 0, 0).map((n) => f(n)).join(" ");
  let lit = "";
  let dim = "";
  for (const i of [0, 1, 2, 3]) {
    const a = i * 90 - 45;
    // Diagonals first, so the long points sit on top.
    lit += `M0 0L${p(a - 45, waist * 0.9)}L${p(a, short)}Z`;
    dim += `M0 0L${p(a, short)}L${p(a + 45, waist * 0.9)}Z`;
  }
  const outline: string[] = [];
  for (const i of [0, 1, 2, 3]) {
    const a = i * 90 - 90;
    outline.push(p(a, long[i]), p(a + 24, waist * 1.12), p(a + 45, short), p(a + 66, waist * 1.12));
  }
  return { lit, dim, outline: `M${outline.join("L")}Z` };
}
/** The four long points, each split down its middle. */
function points(long: [number, number, number, number], waist: number): { lit: string; dim: string } {
  const p = (deg: number, r: number) => polar(deg, r, 0, 0).map((n) => f(n)).join(" ");
  let lit = "";
  let dim = "";
  for (const i of [0, 1, 2, 3]) {
    const a = i * 90 - 90;
    const near = `M0 0L${p(a - 45, waist)}L${p(a, long[i])}Z`;
    const far = `M0 0L${p(a, long[i])}L${p(a + 45, waist)}Z`;
    // Up and left faces the light; the other half of each point turns away.
    if (i === 0 || i === 3) { lit += i === 3 ? far : near; dim += i === 3 ? near : far; }
    else { lit += i === 1 ? near : far; dim += i === 1 ? far : near; }
  }
  return { lit, dim };
}
const LONG: [number, number, number, number] = [20, 15.4, 26, 15.4];
const BIG = cut(LONG, 10.4, 5);
const BIG_PTS = points(LONG, 5.2);
const ICE_LONG: [number, number, number, number] = [11, 8.8, 13.6, 8.8];
const ICE = cut(ICE_LONG, 5.6, 2.9);
const ICE_PTS = points(ICE_LONG, 3);

/** Puts its children upright at `r` on the orbit, `home` degrees round. */
function Rider({ r, home, i, children }: { r: number; home: number; i: number; children: ReactNode }) {
  return (
    <g className="ns-ride" style={{ "--r": `${r}px`, "--a0": `${home}deg`, "--i": i } as CSSProperties}>
      <g transform={`scale(1 ${f(1 / K)})`}>
        <g transform={`rotate(${-TILT})`}>
          <g className="ns-depth" style={{ "--i": i } as CSSProperties}>{children}</g>
        </g>
      </g>
    </g>
  );
}

const TAIL = { long: arcTail(R, 5, 172, 15, 34), wide: arcTail(R, 3, 150, 16, 30), soft: arcTail(R, 3, 136, 11.5, 28), mid: arcTail(R, 3, 122, 7, 26), core: arcTail(R, 3, 96, 2.8, 22) };
const SLEEPERS = `1.2 ${f((2 * Math.PI * R) / 60 - 1.2)}`;
/** Four hair-thin rays, unit length. */
const RAYS = "M0 -1L.018 -.018L1 0L.018 .018L0 1L-.018 .018L-1 0L-.018 -.018Z";
const [endX, endY] = polar(134, R, 0, 0);

function Front({ uid, phase, cycle }: DecorationLayerProps) {
  const play = phase === "play";
  return (
    <>
      <defs>
        <clipPath id={`${uid}-behind`}><path d={CLIP} clipRule="evenodd" /></clipPath>
        <linearGradient id={`${uid}-tail`} gradientUnits="userSpaceOnUse" x1={R} y1="0" x2={f(endX)} y2={f(endY)}>
          <Stops s={[[0, "#ffe7a8", 0.95], [0.3, "#f6c667", 0.75], [0.62, "#9ed4ff", 0.5], [1, "#7fb9f2", 0]]} />
        </linearGradient>
        <linearGradient id={`${uid}-core`} gradientUnits="userSpaceOnUse" x1={R} y1="0" x2={f(endX)} y2={f(endY)}>
          <Stops s={[[0, "#fffef4", 1], [0.6, "#e9f6ff", 0.75], [1, "#d3ecff", 0]]} />
        </linearGradient>
        <radialGradient id={`${uid}-glow`}><Stops s={[[0, "#fff6d4", 0.95], [0.28, "#ffd777", 0.45], [0.6, "#ffb84a", 0.14], [1, "#ffb84a", 0]]} /></radialGradient>
        <radialGradient id={`${uid}-cold`}><Stops s={[[0, "#eefaff", 0.9], [0.35, "#8fd0ff", 0.42], [1, "#5aa8ee", 0]]} /></radialGradient>
        <linearGradient id={`${uid}-lit`} gradientUnits="userSpaceOnUse" x1="-12" y1="-16" x2="12" y2="20"><Stops s={[[0, "#fffdf0"], [0.45, "#ffe59c"], [1, "#eebb51"]]} /></linearGradient>
        <linearGradient id={`${uid}-dim`} gradientUnits="userSpaceOnUse" x1="-12" y1="-16" x2="12" y2="20"><Stops s={[[0, "#dba03a"], [0.6, "#a86f1d"], [1, "#7c4d10"]]} /></linearGradient>
        {/* The orbit line thins away where it nears the photo. */}
        <linearGradient id={`${uid}-line`} gradientUnits="userSpaceOnUse" x1={-R} y1="0" x2={R} y2="0">
          <Stops s={[[0, "#f3dca4", 0.75], [0.3, "#cfe6fb", 0.2], [0.7, "#cfe6fb", 0.2], [1, "#f3dca4", 0.75]]} />
        </linearGradient>
      </defs>
      <g className={play ? "ns-play" : undefined} clipPath={`url(#${uid}-behind)`}>
        <g transform={`translate(${O.x} ${O.y}) rotate(${TILT}) scale(1 ${K})`}>
          {/* The line it runs on: two rails of light and their sleepers. */}
          <g className="ns-rails" fill="none" stroke={`url(#${uid}-line)`}>
            <circle r={R - 2.6} strokeWidth=".9" />
            <circle r={R + 2.6} strokeWidth=".9" />
            <circle r={R} strokeWidth="9.6" strokeDasharray={SLEEPERS} opacity=".7" />
          </g>
          <g className="ns-sweep" style={{ "--a0": `${HOME}deg` } as CSSProperties}>
            <path className="ns-long" d={TAIL.long} fill={`url(#${uid}-tail)`} />
            <g className="ns-tail">
              <path d={TAIL.wide} fill={`url(#${uid}-tail)`} opacity=".26" />
              <path d={TAIL.soft} fill={`url(#${uid}-tail)`} opacity=".45" />
              <path d={TAIL.mid} fill={`url(#${uid}-tail)`} />
              <path d={TAIL.core} fill={`url(#${uid}-core)`} />
            </g>
          </g>
          {([[91, 206, 3.4, 2], [66, 238, 2.6, 3], [88, 62, 2.8, 4]] as const).map(([r, a, s, i]) => (
            <Rider key={i} r={r} home={a} i={i}>
              <g transform={`scale(${s})`}>
                <circle r="2.1" fill={`url(#${uid}-cold)`} opacity=".7" />
                <path className="ns-twinkle di" d={SPARK} fill="#f2faff" style={{ "--i": i } as CSSProperties} />
              </g>
            </Rider>
          ))}
          <Rider r={76} home={163} i={1}>
            <circle r="17" fill={`url(#${uid}-cold)`} />
            <g className="ns-bob di" style={{ "--i": 1 } as CSSProperties}>
              <path d={ICE.outline} fill="#2c6fa8" stroke="#163f66" strokeWidth="1.1" strokeLinejoin="round" />
              <path d={ICE.lit} fill="#bfe6ff" /><path d={ICE.dim} fill="#5b9fd6" />
              <path d={ICE_PTS.lit} fill="#f6fcff" /><path d={ICE_PTS.dim} fill="#86c4f0" />
            </g>
          </Rider>
          <Rider r={R} home={HOME} i={0}>
            <circle className="ns-glow di" r="30" fill={`url(#${uid}-glow)`} />
            <circle className="ns-bloom" r="26" fill={`url(#${uid}-glow)`} />
            <path className="ns-flare" d={RAYS} fill="#fffbe8" />
            <g className="ns-bob di" style={{ "--i": 0 } as CSSProperties}>
              <path d={BIG.outline} fill="#a36b1b" stroke={GOLD_LINE} strokeWidth="1.5" strokeLinejoin="round" />
              <path d={BIG.lit} fill="#f5cf78" /><path d={BIG.dim} fill="#b17822" />
              <path d={BIG_PTS.lit} fill={`url(#${uid}-lit)`} /><path d={BIG_PTS.dim} fill={`url(#${uid}-dim)`} />
              <path d="M0 -18.4V24.2M-14 0H14" stroke="#fffbe6" strokeWidth=".55" strokeLinecap="round" opacity=".85" />
              <circle r="2.1" fill="#fffef6" />
            </g>
          </Rider>
        </g>
        {play && DUST.map((p, i) => (
          <g key={`${cycle}-${i}`} transform={`translate(${p.x} ${p.y}) scale(${r1(p.s)})`}>
            <path className="ns-dust" d={SPARK} fill={p.ice ? "#cdeaff" : "#ffe9ae"} style={{ "--d": `${p.d}ms` } as CSSProperties} />
          </g>
        ))}
      </g>
    </>
  );
}

export const northStarExpress: DesignSpec = {
  cycleMs: 3700,
  gapMs: 1500,
  front: (p) => <Front {...p} />,
};
