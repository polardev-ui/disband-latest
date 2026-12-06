import type { CSSProperties, ReactNode } from "react";
import type { DecorationLayerProps, DesignSpec } from "../Decoration";
import { arcPath, polar } from "./kit";
import { BowKnot, BowLoop, BowTail, CRYSTAL, GOLD, GOLD_LINE, r1, SPARK, STAR5, Stops, VELVET, type Ribbon } from "./noel";
import "./goldenOrnamentHalo.css";

/*
 Golden Ornament Halo: blown-glass baubles hung from a twisted gold hoop
 round the photo, heavy on one side and light on the other.

 Every bauble hangs by its own thread from a point on the hoop and swings
 about that point. On hover the hoop is nudged: they all swing, each at
 the rate its own length gives it (long threads slowly, short ones
 quickly), each swing a little smaller than the last. The big red one also
 turns on its thread, so the engraved stars slide round its waist, while a
 band of light passes over every glass.
*/

interface Bauble {
  /** Where on the hoop it hangs, degrees. */
  at: number;
  thread: number;
  r: number;
  glass: "red" | "green" | "gold" | "ice";
  shape: "ball" | "drop" | "ribbed";
  /** First swing in degrees, its sign the direction; and one full swing in ms. */
  swing: number;
  ms: number;
}

const HOOP = 54.6;
/** The lay of the wire: short S-turns across the hoop all the way round. */
const TWIST = Array.from({ length: 58 }, (_, i) => {
  const a = (i * 360) / 58;
  const [x0, y0] = polar(a, HOOP - 1.9);
  const [x1, y1] = polar(a + 4.4, HOOP + 1.9);
  return `M${r1(x0)} ${r1(y0)}L${r1(x1)} ${r1(y1)}`;
}).join("");

const BAUBLES: Bauble[] = [
  { at: 97, thread: 9, r: 7.2, glass: "ice", shape: "ball", swing: -15, ms: 780 },
  { at: 158, thread: 3, r: 8.6, glass: "gold", shape: "ribbed", swing: 13, ms: 700 },
  { at: 112, thread: 6, r: 10.6, glass: "green", shape: "drop", swing: 12, ms: 860 },
  { at: 135, thread: 5, r: 16, glass: "red", shape: "ball", swing: -10, ms: 1000 },
  { at: 34, thread: 4, r: 10, glass: "gold", shape: "ball", swing: 13, ms: 820 },
  { at: 12, thread: 3, r: 6.6, glass: "red", shape: "drop", swing: -15, ms: 660 },
  { at: 60, thread: 8, r: 6, glass: "green", shape: "ball", swing: -14, ms: 740 },
];

const GLASS: Record<Bauble["glass"], { body: [number, string][]; line: string; bounce: string }> = {
  red: { body: [[0, "#ff8a7a"], [0.2, "#e5293b"], [0.6, "#a80d22"], [0.88, "#5c0413"], [1, "#8f1526"]], line: "#3d030d", bounce: "#ff7a5c" },
  green: { body: [[0, "#9fe6bd"], [0.2, "#2fa069"], [0.6, "#0f6141"], [0.88, "#053322"], [1, "#1c6f4d"]], line: "#032217", bounce: "#7be0a8" },
  gold: { body: [[0, "#fffbe6"], [0.22, "#f5d68a"], [0.6, "#c48f33"], [0.88, "#744a10"], [1, "#b98532"]], line: "#4b2e08", bounce: "#ffe9ad" },
  ice: { body: [[0, "#ffffff"], [0.24, "#d8efff"], [0.62, "#86b9e0"], [0.88, "#3f6f9c"], [1, "#8fc1e6"]], line: "#23466a", bounce: "#ffffff" },
};

/** Outlines at unit radius, hanging from (0, −1). */
const SHAPE = {
  ball: "M0 -1A1 1 0 1 1 0 1A1 1 0 1 1 0 -1Z",
  ribbed: "M0 -1A1 1 0 1 1 0 1A1 1 0 1 1 0 -1Z",
  drop: "M0 -1C.62 -1 1 -.56 .98 -.06C.95 .52 .34 .78 .12 1.5Q0 1.78 -.12 1.5C-.34 .78 -.95 .52 -.98 -.06C-1 -.56 -.62 -1 0 -1Z",
};

function Glass({ b, i, uid }: { b: Bauble; i: number; uid: string }) {
  const g = GLASS[b.glass];
  const d = SHAPE[b.shape];
  let pattern: ReactNode = null;
  if (b.shape === "ribbed") {
    pattern = <path d="M-.36 -.95C-.95 -.4 -.95 .4 -.36 .95M.36 -.95C.95 -.4 .95 .4 .36 .95M0 -1V1" fill="none" stroke="#6b430d" strokeWidth=".06" opacity=".6" />;
  } else if (b.glass === "red" && b.r > 12) {
    // An engraved waistband that slides as the bauble turns on its thread.
    pattern = (
      <g>
        <path d="M-1.1 -.34Q0 -.1 1.1 -.34V.3Q0 .56 -1.1 .3Z" fill="#7d0717" opacity=".55" />
        <path d="M-1.1 -.36Q0 -.12 1.1 -.36M-1.1 .32Q0 .58 1.1 .32" fill="none" stroke={`url(#${uid}-gold)`} strokeWidth=".085" />
        <g className="go-spin">
          {[-3, -2, -1, 0, 1, 2].map((k) => (
            <g key={k} transform={`translate(${r1(k * 7.2) / 10} ${k % 2 ? 0.08 : 0.1})`}>
              {k % 2 ? <path d={CRYSTAL} transform="scale(.2)" fill="none" stroke="#ffe6a8" strokeWidth=".3" strokeLinecap="round" /> : <path d={STAR5} transform="scale(.22)" fill="#ffdf94" />}
            </g>
          ))}
        </g>
      </g>
    );
  } else if (b.shape === "drop") {
    pattern = <path d="M-1 -.2Q0 .04 1 -.2M-1 .02Q0 .26 1 .02" fill="none" stroke="#ffe3a0" strokeWidth=".09" opacity=".85" />;
  } else if (b.glass === "ice") {
    pattern = <path d={CRYSTAL} transform="translate(.06 .1) scale(.62)" fill="none" stroke="#fff" strokeWidth=".11" strokeLinecap="round" />;
  } else if (b.r > 9) {
    pattern = <path d="M-1 .02Q-.75 .34 -.5 .1Q-.25 .42 0 .16Q.25 .42 .5 .1Q.75 .34 1 .02" fill="none" stroke="#8b5a14" strokeWidth=".09" opacity=".65" />;
  }
  return (
    <g transform={`scale(${b.r})`}>
      <path d={d} fill={g.line} stroke={g.line} strokeWidth={r1(20 / b.r) / 10} />
      <g clipPath={`url(#${uid}-g${i})`}>
        <path d={d} fill={`url(#${uid}-glass-${b.glass})`} />
        {pattern}
        {/* Light coming back through from the far side, then the window, then a passing band. */}
        <path d="M-.7 .56A.9 .9 0 0 0 .74 .5A1.02 1.02 0 0 1 -.7 .56Z" fill={g.bounce} opacity=".6" />
        <g transform="rotate(24)"><rect className="go-pass" x="-.24" y="-1.6" width=".48" height="3.4" fill="#fff" /></g>
      </g>
      <path d="M-.72 -.22C-.7 -.52 -.5 -.74 -.22 -.8C-.14 -.66 -.16 -.5 -.26 -.4C-.38 -.3 -.5 -.2 -.54 -.06C-.62 -.04 -.7 -.1 -.72 -.22Z" fill="#fff" opacity=".92" />
      <path d="M-.66 .14A.1 .1 0 0 1 -.5 .18A.1 .1 0 0 1 -.6 .32Z" fill="#fff" opacity=".7" />
    </g>
  );
}

/** Crimped metal cap and loop, its top at the thread. */
function Cap({ uid, r }: { uid: string; r: number }) {
  const s = 0.62 + r / 30;
  return (
    <g transform={`scale(${r1(s * 10) / 10})`}>
      <circle cy="-5" r="1.8" fill="none" stroke={GOLD_LINE} strokeWidth="1.9" />
      <circle cy="-5" r="1.8" fill="none" stroke="#f6d88f" strokeWidth=".9" />
      <path d="M-3 -3.4Q0 -4.6 3 -3.4L3.7 .7L2.5 0L1.3 1L0 .2L-1.3 1L-2.5 0L-3.7 .7Z" fill={`url(#${uid}-gold)`} stroke={GOLD_LINE} strokeWidth=".8" strokeLinejoin="round" />
    </g>
  );
}

const GLINTS: [number, number, number, number][] = [[42, 128, 4.6, 260], [73, 172, 3.4, 700], [158, 148, 4.4, 480], [120, 178, 3, 980], [32, 162, 3.6, 1250], [168, 116, 3, 1120]];

function Front({ uid, phase, cycle }: DecorationLayerProps) {
  const play = phase === "play";
  const satin: Ribbon = { fill: `url(#${uid}-satin)`, inside: "#8a1526", shade: "#4a0510", line: "#42060f", hi: "#ff9a94" };
  return (
    <>
      <defs>
        <linearGradient id={`${uid}-satin`} x1="0" y1="0" x2="0" y2="1"><Stops s={VELVET} /></linearGradient>
        <linearGradient id={`${uid}-gold`} x1="0" y1="0" x2="1" y2=".5"><Stops s={GOLD} /></linearGradient>
        <linearGradient id={`${uid}-hoop`} gradientUnits="userSpaceOnUse" x1="50" y1="40" x2="150" y2="165"><Stops s={GOLD} /></linearGradient>
        {Object.entries(GLASS).map(([k, g]) => (
          <radialGradient key={k} id={`${uid}-glass-${k}`} gradientUnits="userSpaceOnUse" cx="-.18" cy="-.22" r="1.28" fx="-.36" fy="-.44"><Stops s={g.body} /></radialGradient>
        ))}
        {BAUBLES.map((b, i) => <clipPath key={i} id={`${uid}-g${i}`}><path d={SHAPE[b.shape]} /></clipPath>)}
      </defs>
      {/* The hoop: two gold wires twisted together. */}
      <g fill="none" strokeLinecap="round">
        <circle cx="100" cy="100" r={HOOP} stroke={GOLD_LINE} strokeWidth="5" />
        <circle cx="100" cy="100" r={HOOP} stroke={`url(#${uid}-hoop)`} strokeWidth="3.6" />
        <path d={TWIST} stroke="#6a4210" strokeWidth=".9" opacity=".75" />
        <path d={arcPath(HOOP + 0.7, 190, 290)} stroke="#fffbe8" strokeWidth="1" strokeDasharray="3.4 2.5" opacity=".9" />
      </g>
      <g className={play ? "go-play" : undefined}>
        {BAUBLES.map((b, i) => {
          const [x, y] = polar(b.at, HOOP);
          const drop = b.thread + b.r + 4;
          return (
            <g key={i} transform={`translate(${r1(x)} ${r1(y)})`}>
              <g className="go-swing" style={{ "--a": `${b.swing}deg`, "--ms": `${b.ms}ms`, "--d": `${i * 45}ms` } as CSSProperties}>
                <g className="go-sway di" style={{ "--t": `${r1(b.ms / 32) / 10 + 0.4}s`, "--o": `${-i * 0.7}s` } as CSSProperties}>
                  <path d={`M0 0V${b.thread}`} stroke={GOLD_LINE} strokeWidth="1.5" />
                  <path d={`M0 0V${b.thread}`} stroke="#f3d488" strokeWidth=".8" />
                  <g transform={`translate(0 ${drop})`}>
                    <Glass b={b} i={i} uid={uid} />
                    <g transform={`translate(0 ${-b.r})`}><Cap uid={uid} r={b.r} /></g>
                  </g>
                </g>
              </g>
              <circle r="1.7" fill={`url(#${uid}-gold)`} stroke={GOLD_LINE} strokeWidth=".7" />
            </g>
          );
        })}
        {/* A satin bow where the heaviest one hangs. */}
        <g transform="translate(59.6 139.4) rotate(-14) scale(.5)">
          <BowTail rib={satin} /><BowTail rib={satin} flip />
          <g className="go-loop go-loop-l di"><BowLoop rib={satin} /></g>
          <g className="go-loop di"><BowLoop rib={satin} flip /></g>
          <BowKnot rib={satin} />
        </g>
        {play && GLINTS.map(([x, y, s, d], i) => (
          <g key={`${cycle}-${i}`} transform={`translate(${x} ${y}) scale(${s})`}>
            <path className="go-glint" d={SPARK} fill="#ffe9ae" style={{ "--d": `${d}ms` } as CSSProperties} />
          </g>
        ))}
      </g>
    </>
  );
}

export const goldenOrnamentHalo: DesignSpec = {
  cycleMs: 3200,
  gapMs: 1500,
  front: (p) => <Front {...p} />,
};
