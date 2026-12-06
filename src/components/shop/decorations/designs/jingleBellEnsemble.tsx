import type { CSSProperties } from "react";
import type { DecorationLayerProps, DesignSpec } from "../Decoration";
import { polar } from "./kit";
import { BowKnot, BowLoop, flow, GOLD, GOLD_LINE, r1, Stops, VELVET, type Pt, type Ribbon } from "./noel";
import "./jingleBellEnsemble.css";

/*
 Jingle Bell Ensemble: a sleigh harness. A red velvet strap, gold-edged and
 studded, buckled round the photo under a bow and holly, with three polished
 bells hanging from it.

 On hover they're rung, not knocked: each bell builds up over two pulls,
 rings, and dies away, on its own beat. The clapper is a separate pendulum
 inside it that always arrives late, so it strikes the side the bell has
 just left. The ribbon answers with a flutter, and a flash of light crosses
 each bell as it tops its swing.
*/

const STRAP = 54.4;

const BELLS = [
  // Back one first: the small bell tucks in behind its big neighbour.
  { at: 139, out: 60, s: 0.7, lean: 5, a: 15, ms: 2300, d: 160, cd: 60 },
  { at: 174, out: 60.5, s: 1.08, lean: 2, a: 13, ms: 2650, d: 0, cd: 90 },
  { at: 9, out: 60.5, s: 0.96, lean: -3, a: -14, ms: 2500, d: 90, cd: 80 },
].map((b) => {
  const [x, y] = polar(b.at, b.out);
  return { ...b, x: r1(x), y: r1(y), ring: polar(b.at, STRAP + 2).map(r1) as Pt };
});

/** A ribbon end lying along the strap: a wavering band with a notched tip. Left side; the right is its mirror. */
const STREAMER = (() => {
  const band = (w: number) =>
    Array.from({ length: 9 }, (_, i) => polar(-92 - i * 6.2, 58.6 + 3.2 * Math.sin(i * 0.95) + w * (0.75 + i * 0.045)));
  const tip = polar(-137.5, 60.6);
  return {
    body: `${flow(band(4.6))}L${r1(tip[0])} ${r1(tip[1])}${flow(band(-4.6).reverse(), "L")}Z`,
    fold: `${flow(band(-0.6))}${flow(band(-4.6).reverse(), "L")}Z`,
    light: flow(band(2.4).slice(2, 8)),
  };
})();

const BELL = "M-4.6 3.6C-8.8 5 -10.2 9.6 -10.6 15.6C-11 21 -12.4 24.6 -15.4 28.4C-10 33.4 10 33.4 15.4 28.4C12.4 24.6 11 21 10.6 15.6C10.2 9.6 8.8 5 4.6 3.6Q0 2 -4.6 3.6Z";

function Bell({ uid, i }: { uid: string; i: number }) {
  return (
    <g>
      {/* Loop it hangs from. */}
      <circle cy="1.4" r="2.6" fill="none" stroke={GOLD_LINE} strokeWidth="2.5" />
      <circle cy="1.4" r="2.6" fill="none" stroke="#f3d07a" strokeWidth="1.2" />
      <path d={BELL} fill={`url(#${uid}-bell)`} stroke={GOLD_LINE} strokeWidth="1.4" strokeLinejoin="round" />
      <g clipPath={`url(#${uid}-b)`}>
        {/* Shoulder light, the darker foot, and the bands turned into the metal. */}
        <path d="M-16 2H16V9Q0 13.5 -16 9Z" fill="#fff6d2" opacity=".28" />
        <path d="M-17 22.6Q0 28 17 22.6V36H-17Z" fill="#5a370b" opacity=".2" />
        <path d="M-12 17.2Q0 21.4 12 17.2M-12.6 20.4Q0 25 12.6 20.4" fill="none" stroke="#6b430d" strokeWidth=".9" opacity=".8" />
        <path d="M-12 18.2Q0 22.4 12 18.2M-12.6 21.4Q0 26 12.6 21.4" fill="none" stroke="#fff4c8" strokeWidth=".7" opacity=".85" />
        <g transform="rotate(18)"><rect className="jb-flash" x="-3" y="-8" width="6" height="52" fill="#fff" style={{ "--i": i } as CSSProperties} /></g>
      </g>
      <path d="M-7 8C-8.2 11.2 -8.2 14.6 -8.6 18" fill="none" stroke="#fffdf0" strokeWidth="1.9" strokeLinecap="round" opacity=".95" />
      <path d="M7.8 9C8.6 12 8.6 15 9 17.6" fill="none" stroke="#ffefb9" strokeWidth=".9" strokeLinecap="round" opacity=".7" />
      {/* The mouth, seen from just below, with the clapper in it. */}
      <ellipse cy="28.6" rx="15.6" ry="4.5" fill={`url(#${uid}-lip)`} stroke={GOLD_LINE} strokeWidth="1.2" />
      <ellipse cy="29" rx="12.8" ry="3" fill="#3a2106" />
      <path d="M-12 28.2Q0 24.6 12 28.2Q0 26.6 -12 28.2Z" fill="#a87224" opacity=".8" />
      <g transform="translate(0 8)">
        <g className="jb-clap">
          <path d="M0 19V23" stroke="#6b430d" strokeWidth="1.6" />
          <circle cy="24.6" r="3.9" fill={`url(#${uid}-ball)`} stroke={GOLD_LINE} strokeWidth="1.1" />
          <circle cx="-1.2" cy="23.2" r="1" fill="#fffbe6" />
        </g>
      </g>
    </g>
  );
}

const LEAF = "M0 0Q2.8 -2 3.6 -6Q6 -3.4 9 -7.6Q11 -3.8 15 -6Q16.2 -2.2 21 0Q16.2 2.2 15 6Q11 3.8 9 7.6Q6 3.4 3.6 6Q2.8 2 0 0Z";
const LEAF_TOP = "M0 0Q2.8 -2 3.6 -6Q6 -3.4 9 -7.6Q11 -3.8 15 -6Q16.2 -2.2 21 0Z";

function Leaf({ uid, x, y, a, s = 1, i }: { uid: string; x: number; y: number; a: number; s?: number; i: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${a}) scale(${s})`}>
      <g className="jb-leaf" style={{ "--i": i } as CSSProperties}>
        <path d={LEAF} fill={`url(#${uid}-leaf)`} stroke="#062a1c" strokeWidth="1.1" strokeLinejoin="round" />
        <path d={LEAF_TOP} fill="#58a77d" opacity=".5" />
        <path d="M1 0H18.6M5.6 0L7.4 -3M10 0L11.8 -3.2M5.6 0L7.4 3M10 0L11.8 3.2" fill="none" stroke="#0a3a27" strokeWidth=".8" strokeLinecap="round" />
        <path d="M4 -4.6Q6.2 -2.6 8.8 -6" fill="none" stroke="#c9f0da" strokeWidth=".8" strokeLinecap="round" opacity=".9" />
      </g>
    </g>
  );
}

const BERRIES: [number, number, number][] = [[76, 44.4, 3.5], [71.4, 49.2, 2.9], [81.4, 48.6, 2.7], [124.6, 44, 3.4], [129, 48.8, 2.8]];
const STUDS = `0 ${r1((2 * Math.PI * STRAP) / 24 * 100) / 100}`;

function Front({ uid, phase }: DecorationLayerProps) {
  const velvet: Ribbon = { fill: `url(#${uid}-velvet)`, inside: "#6f0917", shade: "#3d030c", line: "#38040c", hi: "#ff8d90" };
  return (
    <>
      <defs>
        <linearGradient id={`${uid}-velvet`} x1="0" y1="0" x2=".2" y2="1"><Stops s={VELVET} /></linearGradient>
        <linearGradient id={`${uid}-edge`} gradientUnits="userSpaceOnUse" x1="50" y1="45" x2="150" y2="160"><Stops s={GOLD} /></linearGradient>
        <linearGradient id={`${uid}-strap`} gradientUnits="userSpaceOnUse" x1="62" y1="55" x2="140" y2="150"><Stops s={[[0, "#e0303f"], [0.45, "#b01326"], [1, "#7f0a1a"]]} /></linearGradient>
        <linearGradient id={`${uid}-bell`} gradientUnits="userSpaceOnUse" x1="-15" y1="10" x2="15" y2="16">
          <Stops s={[[0, "#6a420e"], [0.12, "#c48f36"], [0.26, "#fff5cd"], [0.38, "#f1c969"], [0.54, "#b67d26"], [0.68, "#7a4c11"], [0.82, "#e0b257"], [0.92, "#ffe7a3"], [1, "#8d5d1b"]]} />
        </linearGradient>
        <linearGradient id={`${uid}-lip`} x1="0" y1="0" x2="1" y2="0"><Stops s={GOLD} /></linearGradient>
        <radialGradient id={`${uid}-ball`} cx=".36" cy=".3" r=".8"><Stops s={[[0, "#fff6d6"], [0.45, "#dba644"], [1, "#6d430f"]]} /></radialGradient>
        <linearGradient id={`${uid}-leaf`} x1="0" y1="0" x2="1" y2="1"><Stops s={[[0, "#2f8a5e"], [1, "#0d4630"]]} /></linearGradient>
        <radialGradient id={`${uid}-berry`} cx=".36" cy=".3" r=".8"><Stops s={[[0, "#ff8577"], [0.4, "#dc2236"], [1, "#78091a"]]} /></radialGradient>
        <clipPath id={`${uid}-b`}><path d={BELL} /></clipPath>
      </defs>
      <g className={phase === "play" ? "jb-play" : undefined}>
        {/* The strap: gold edge, velvet, a soft shine, studs. */}
        <g fill="none">
          <circle cx="100" cy="100" r={STRAP} stroke="#38040c" strokeWidth="9.4" />
          <circle cx="100" cy="100" r={STRAP} stroke={`url(#${uid}-edge)`} strokeWidth="7.8" />
          <circle cx="100" cy="100" r={STRAP} stroke="#5f0715" strokeWidth="5.9" />
          <circle cx="100" cy="100" r={STRAP} stroke={`url(#${uid}-strap)`} strokeWidth="5.3" />
          <g strokeLinecap="round" strokeDasharray={STUDS}>
            <circle cx="100" cy="100" r={STRAP} stroke="#3f0510" strokeWidth="3.7" />
            <circle cx="100" cy="100" r={STRAP} stroke="#e2b256" strokeWidth="2.7" />
            <circle cx="99.6" cy="99.5" r={STRAP} stroke="#fffbe4" strokeWidth="1" />
          </g>
        </g>
        {BELLS.map((b, i) => (
          <g key={i}>
            {/* The ring that links it to the strap. */}
            <path d={`M${b.ring[0]} ${b.ring[1]}L${b.x} ${b.y}`} stroke={GOLD_LINE} strokeWidth="4.2" strokeLinecap="round" />
            <path d={`M${b.ring[0]} ${b.ring[1]}L${b.x} ${b.y}`} stroke="#e9bf68" strokeWidth="2.3" strokeLinecap="round" />
            <g transform={`translate(${b.x} ${b.y}) rotate(${b.lean}) scale(${b.s})`}>
              <g className="jb-swing" style={{ "--a": `${b.a}deg`, "--ms": `${b.ms}ms`, "--d": `${b.d}ms`, "--cd": `${b.cd}ms`, "--i": i } as CSSProperties}>
                <g className="jb-sway di" style={{ "--i": i } as CSSProperties}><Bell uid={uid} i={i} /></g>
              </g>
            </g>
          </g>
        ))}
        {/* The crown: ribbon ends along the strap, holly, then the bow. */}
        {[0, 1].map((k) => (
          <g key={k} transform={k ? "translate(200 0) scale(-1 1)" : undefined}>
            <g transform="translate(100 42)">
              <g className={`jb-tail ${k ? "" : "jb-tail-l"}`}>
                <g transform="translate(-100 -42)">
                  <path d={STREAMER.body} fill={`url(#${uid}-velvet)`} stroke="#38040c" strokeWidth="1.2" strokeLinejoin="round" />
                  <path d={STREAMER.fold} fill="#3d030c" opacity=".4" />
                  <path d={STREAMER.light} fill="none" stroke="#ff8d90" strokeWidth="1.1" strokeLinecap="round" opacity=".7" />
                </g>
              </g>
            </g>
          </g>
        ))}
        <Leaf uid={uid} x={81} y={43} a={206} s={1.02} i={2} />
        <Leaf uid={uid} x={119} y={43} a={-26} s={1.02} i={3} />
        <Leaf uid={uid} x={82} y={45} a={158} s={1.06} i={0} />
        <Leaf uid={uid} x={118} y={45} a={22} s={1.06} i={1} />
        <g transform="translate(100 39) scale(1.04)">
          <g className="jb-loop jb-loop-l"><BowLoop rib={velvet} /></g>
          <g className="jb-loop"><BowLoop rib={velvet} flip /></g>
          <BowKnot rib={velvet} />
        </g>
        {BERRIES.map(([x, y, r], i) => (
          <g key={i} transform={`translate(${x} ${y})`}>
            <circle r={r} fill={`url(#${uid}-berry)`} stroke="#4d0612" strokeWidth=".9" />
            <circle cx={-r * 0.32} cy={-r * 0.36} r={r * 0.26} fill="#fff" />
          </g>
        ))}
      </g>
    </>
  );
}

export const jingleBellEnsemble: DesignSpec = {
  cycleMs: 3000,
  gapMs: 1500,
  front: (p) => <Front {...p} />,
};
