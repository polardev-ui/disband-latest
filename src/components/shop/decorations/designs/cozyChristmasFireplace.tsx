import type { CSSProperties } from "react";
import type { DecorationLayerProps, DesignSpec } from "../Decoration";
import { polar, seeded } from "./kit";
import { GOLD, r1, sprig, STAR5, Stops, type Pt } from "./noel";
import "./cozyChristmasFireplace.css";

/*
 Cozy Christmas Fireplace: the photo as the portrait over the mantel. A small
 brick hearth below it with a real fire in, two stockings, and an evergreen
 garland that climbs the photo's sides, strung with lights and baubles.

 The fire is seven tongues of flame that each flicker at their own rate, so
 the whole never repeats. On hover someone puts a log on: the flames stretch
 and brighten, embers drift up past the sides, the stockings stir in the
 warm air and the lights come on one after another from the mantel up.
*/

const LINE = "#2b0f08";

/* ------------------------------------------------------------------- bricks */

const ARCH = { x: 100, y: 180, rx: 27, ry: 16.5 };
const HOLE = `M${ARCH.x - ARCH.rx} 194V${ARCH.y}A${ARCH.rx} ${ARCH.ry} 0 0 1 ${ARCH.x + ARCH.rx} ${ARCH.y}V194Z`;
const ON_ARCH = (deg: number, grow: number): string => {
  const a = (deg * Math.PI) / 180;
  return `${r1(ARCH.x + (ARCH.rx + grow) * Math.cos(a))} ${r1(ARCH.y + (ARCH.ry + grow) * Math.sin(a))}`;
};

/** Bricks by tone, so each tone is one path. */
const BRICKS = (() => {
  const tone = ["", "", "", ""];
  let lit = "";
  for (let row = 0; row < 7; row++) {
    const y = 156.4 + row * 5.5;
    for (let col = -1; col < 10; col++) {
      const x = 51 + col * 11 + (row % 2 ? 5.5 : 0);
      const x0 = Math.max(51, x);
      const x1 = Math.min(149, x + 10.2);
      if (x1 - x0 < 2) continue;
      tone[Math.floor(seeded(row * 13 + col, 4) * 4)] += `M${r1(x0)} ${r1(y)}H${r1(x1)}V${r1(y + 4.7)}H${r1(x0)}Z`;
      lit += `M${r1(x0 + 0.6)} ${r1(y + 0.6)}H${r1(x1 - 0.8)}`;
    }
  }
  return { tone, lit };
})();
/** The arch's own bricks, fanned round the opening, with a keystone. */
const FAN = Array.from({ length: 9 }, (_, i) => {
  const a = 180 + i * 20 + 1.6;
  const b = a + 16.8;
  const g = i === 4 ? 8 : 6;
  return { d: `M${ON_ARCH(a, 0.8)}L${ON_ARCH(a, g)}L${ON_ARCH((a + b) / 2, g)}L${ON_ARCH(b, g)}L${ON_ARCH(b, 0.8)}L${ON_ARCH((a + b) / 2, 0.8)}Z`, key: i === 4 };
});

/* ------------------------------------------------------------------ garland */

/** One side's garland, from the mantel up round the photo, thinning as it goes. */
const GARLAND = (() => {
  const rows = [["", "", ""], ["", "", ""]];
  let tips = "";
  for (let i = 0; i < 13; i++) {
    const t = i / 12;
    const deg = 112 + t * 80;
    for (const k of [0, 1]) {
      const g = sprig(polar(deg + k * 3, 60.4 - k * 3.4 - t * 1.6), deg + 90 - (k ? 4 : 30 - t * 8) + (seeded(i, k) - 0.5) * 16, 10.4 - t * 3.4, i + k * 31, 0.98 - t * 0.24);
      rows[k][i % 3] += g.d;
      if (!k) tips += g.tips;
    }
  }
  return { rows, tips };
})();

/** Lights, in the order they come on: both sides climbing together. */
const LIGHTS = Array.from({ length: 14 }, (_, i) => {
  const side = i % 2 ? 1 : -1;
  const step = Math.floor(i / 2);
  const [x, y] = polar(116 + step * 12.4, 58.8 + (step % 2 ? 3.4 : -2.2));
  return { x: r1(side < 0 ? x : 200 - x), y: r1(y), i: step * 2 + (side > 0 ? 1 : 0), a: side * (30 + step * 8) };
});

const BAUBLES: { at: Pt; r: number; c: "red" | "gold" | "ice" }[] = [
  { at: [51.5, 142], r: 5.6, c: "red" }, { at: [41.6, 124], r: 4.2, c: "gold" }, { at: [149, 142.6], r: 5.2, c: "gold" }, { at: [158.4, 125.4], r: 4.4, c: "ice" }, { at: [160.6, 106], r: 3.4, c: "red" }, { at: [38.8, 101.6], r: 3.4, c: "ice" },
];

/* --------------------------------------------------------------------- fire */

const FLAME = "M0 -27C2.6 -20.4 9.8 -17 9.5 -8.6C9.3 -3 5 0 0 0C-5 0 -9.3 -3 -9.5 -8.6C-9.7 -14.2 -4.6 -15.4 -3.5 -20.4C-2.7 -18.2 -1.4 -17 -.8 -15.8C.2 -19 -1.2 -23 0 -27Z";
const TONGUES: { x: number; s: [number, number]; k: "red" | "orange" | "gold" | "core"; ms: number }[] = [
  { x: -15, s: [0.92, 0.66], k: "red", ms: 830 }, { x: 15.4, s: [-0.95, 0.72], k: "red", ms: 930 }, { x: 1, s: [1.36, 1], k: "red", ms: 1010 },
  { x: -8, s: [0.8, 0.7], k: "orange", ms: 690 }, { x: 8.6, s: [-0.84, 0.74], k: "orange", ms: 770 },
  { x: 0, s: [0.74, 0.62], k: "gold", ms: 610 }, { x: 0.6, s: [0.4, 0.36], k: "core", ms: 530 },
];
const EMBERS = [
  { x: 84, d: 260, p: [-30, -30, -42, -86], s: 1.3 }, { x: 92, d: 520, p: [-40, -24, -54, -70], s: 1 }, { x: 80, d: 900, p: [-24, -22, -34, -104], s: 1.1 }, { x: 88, d: 1300, p: [-36, -30, -46, -92], s: 0.9 },
  { x: 116, d: 160, p: [32, -28, 44, -84], s: 1.1 }, { x: 108, d: 660, p: [42, -26, 52, -98], s: 1.2 }, { x: 120, d: 1040, p: [24, -24, 36, -72], s: 0.9 }, { x: 112, d: 1440, p: [36, -30, 48, -88], s: 1 },
];

function Stocking({ uid, kind }: { uid: string; kind: "red" | "green" }) {
  const accent = kind === "red" ? "#f4e3bb" : "#e2b65c";
  return (
    <g>
      <path d="M0 -3V2" stroke="#e8c272" strokeWidth="1.2" />
      <path d="M-5.6 6V15.4C-5.8 18 -9.4 19 -11.4 21C-14.2 23.8 -12.2 28.6 -8 28.2C-3 27.8 3.8 26 5.2 22.6C6.2 20.2 5.8 12 5.8 6Z" fill={`url(#${uid}-${kind === "red" ? "sock" : "sockg"})`} stroke={LINE} strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M-11.4 21C-14.2 23.8 -12.2 28.6 -8 28.2C-7 28.1 -6 28 -5 27.8C-5 24.4 -7.6 20.8 -10 19.9C-10.5 20.2 -11 20.6 -11.4 21ZM5.7 15.6C2.4 16.4 1.8 21.4 4.4 24C4.8 23.6 5 23.1 5.2 22.6C5.8 21.2 5.9 18.4 5.7 15.6Z" fill={accent} opacity=".92" />
      <path d={STAR5} transform="translate(.3 12.2) scale(2.7)" fill={accent} />
      <path d="M-3.9 9V15.4" stroke="#fff" strokeWidth="1.1" strokeLinecap="round" opacity=".4" />
      <path d="M-7.2 1.8C-7.6 .4 -5.8 -.4 -4.6 .2C-3.4 -.8 -1.4 -.6 -.4 .2C1 -.7 3 -.7 4 .2C5.6 -.5 7.8 .4 7.4 1.9C8.4 3.2 8 5.6 6.8 6.4C5.8 7.8 3.8 7.6 2.8 6.9C1.6 7.9 -.6 7.9 -1.6 6.9C-2.8 7.8 -4.8 7.7 -5.6 6.5C-7.6 6.4 -8.4 3.4 -7.2 1.8Z" fill="#fffaf2" stroke="#7b5a4a" strokeWidth=".8" />
      <path d="M-5 5.4Q-3.4 6.4 -1.8 5.5M1 5.8Q3 6.6 5 5.4" fill="none" stroke="#d9c6b4" strokeWidth=".8" strokeLinecap="round" />
    </g>
  );
}

function Back({ uid }: DecorationLayerProps) {
  return (
    <>
      <defs><radialGradient id={`${uid}b-warm`}><Stops s={[[0.3, "#ff9d3c", 0.5], [0.7, "#ff7a1f", 0.16], [1, "#ff7a1f", 0]]} /></radialGradient></defs>
      {/* Firelight on the wall behind the portrait. */}
      <ellipse className="cf-wall" cx="100" cy="150" rx="84" ry="56" fill={`url(#${uid}b-warm)`} />
    </>
  );
}

function Front({ uid, phase, cycle }: DecorationLayerProps) {
  const play = phase === "play";
  return (
    <>
      <defs>
        <clipPath id={`${uid}-hole`}><path d={HOLE} /></clipPath>
        <radialGradient id={`${uid}-soot`} cx=".5" cy=".95" r=".9"><Stops s={[[0, "#8a2c0a"], [0.5, "#3a1006"], [1, "#150503"]]} /></radialGradient>
        {([["red", "#ff8a2b", "#e8350f", "#a3140a"], ["orange", "#ffc24a", "#ff8a1f", "#ee4f12"], ["gold", "#fff0a6", "#ffcf4d", "#ff9f26"], ["core", "#ffffff", "#fffbe0", "#ffe68a"]] as const).map(([k, a, b, c]) => (
          <linearGradient key={k} id={`${uid}-f-${k}`} x1="0" y1="1" x2="0" y2="0"><Stops s={[[0, a], [0.5, b], [1, c]]} /></linearGradient>
        ))}
        <radialGradient id={`${uid}-fire`} gradientUnits="userSpaceOnUse" cx="100" cy="184" r="48"><Stops s={[[0.3, "#ffb04d", 0.62], [0.7, "#ff7a22", 0.2], [1, "#ff6a1a", 0]]} /></radialGradient>
        <linearGradient id={`${uid}-wood`} x1="0" y1="0" x2="0" y2="1"><Stops s={[[0, "#b5713c"], [0.35, "#8a4c22"], [1, "#4d240d"]]} /></linearGradient>
        <linearGradient id={`${uid}-log`} x1="0" y1="0" x2="0" y2="1"><Stops s={[[0, "#8b5027"], [1, "#3a1a0a"]]} /></linearGradient>
        <linearGradient id={`${uid}-sock`} x1="0" y1="0" x2="1" y2="1"><Stops s={[[0, "#e63446"], [1, "#8c0d1f"]]} /></linearGradient>
        <linearGradient id={`${uid}-sockg`} x1="0" y1="0" x2="1" y2="1"><Stops s={[[0, "#2f9468"], [1, "#0b4630"]]} /></linearGradient>
        <linearGradient id={`${uid}-firb`} x1="0" y1="0" x2="1" y2="1"><Stops s={[[0, "#23704f"], [1, "#0b3524"]]} /></linearGradient>
        <linearGradient id={`${uid}-firf`} x1="0" y1="0" x2="1" y2="1"><Stops s={[[0, "#49a47c"], [1, "#175a40"]]} /></linearGradient>
        <radialGradient id={`${uid}-red`} cx=".35" cy=".3" r=".8"><Stops s={[[0, "#ff9186"], [0.35, "#dc2538"], [1, "#6b0716"]]} /></radialGradient>
        <radialGradient id={`${uid}-gold`} cx=".35" cy=".3" r=".8"><Stops s={[[0, "#fffbe4"], [0.4, "#eab953"], [1, "#7c4d11"]]} /></radialGradient>
        <radialGradient id={`${uid}-ice`} cx=".35" cy=".3" r=".8"><Stops s={[[0, "#ffffff"], [0.4, "#b9dcf5"], [1, "#4b80b0"]]} /></radialGradient>
        <radialGradient id={`${uid}-bulb`}><Stops s={[[0, "#fff6cf", 1], [0.25, "#ffd567", 0.75], [1, "#ffb02e", 0]]} /></radialGradient>
        <linearGradient id={`${uid}-trim`} x1="0" y1="0" x2="1" y2="0"><Stops s={GOLD} /></linearGradient>
      </defs>
      <g className={play ? "cf-play" : undefined}>
        {/* Brickwork, its arch, and the hearth slab. */}
        <path d="M49.6 154H150.4V195H49.6Z" fill="#3b1a12" stroke={LINE} strokeWidth="1.6" strokeLinejoin="round" />
        {BRICKS.tone.map((d, i) => <path key={i} d={d} fill={["#a8472f", "#b9573a", "#96402c", "#c2654a"][i]} />)}
        <path d={BRICKS.lit} stroke="#e39a7c" strokeWidth=".7" opacity=".55" />
        {FAN.map((b, i) => <path key={i} d={b.d} fill={b.key ? `url(#${uid}-trim)` : i % 2 ? "#c9694c" : "#b04e34"} stroke="#3b1a12" strokeWidth="1" strokeLinejoin="round" />)}
        <path d={HOLE} fill={`url(#${uid}-soot)`} stroke={LINE} strokeWidth="1.2" />
        <g clipPath={`url(#${uid}-hole)`}>
          <path d={HOLE} fill={`url(#${uid}-fire)`} />
          <g transform="translate(100 191)">
            <g className="cf-fire">
              {TONGUES.map((t, i) => (
                <g key={i} transform={`translate(${t.x} 0) scale(${t.s[0]} ${t.s[1]})`}>
                  <path className="cf-tongue di" d={FLAME} fill={`url(#${uid}-f-${t.k})`} style={{ "--ms": `${t.ms}ms`, "--i": i } as CSSProperties} />
                </g>
              ))}
            </g>
            {/* Two logs, ends to the room. */}
            <g transform="rotate(-9)"><rect x="-21" y="-3.6" width="40" height="5.6" rx="2.8" fill={`url(#${uid}-log)`} stroke={LINE} strokeWidth="1" /></g>
            <g transform="rotate(7)"><rect x="-19" y="-3.4" width="41" height="6" rx="3" fill={`url(#${uid}-log)`} stroke={LINE} strokeWidth="1" /><circle cx="-16.4" cy="-.4" r="2" fill="#d69a5f" stroke="#5a2c10" strokeWidth=".7" /><path d="M-9 -1.6H2M5 .6H15" stroke="#ff9a3c" strokeWidth=".9" strokeLinecap="round" opacity=".8" /></g>
          </g>
        </g>
        <path className="cf-cast" d={`M49.6 154H150.4V195H49.6Z${HOLE}`} fillRule="evenodd" fill={`url(#${uid}-fire)`} />
        <path d="M43 193.4H157C158.6 193.4 159 195 158.6 196.4L157.8 198.6H42.2L41.4 196.4C41 195 41.4 193.4 43 193.4Z" fill="#8d8078" stroke={LINE} strokeWidth="1.2" strokeLinejoin="round" />
        <path d="M44 194.8H156" stroke="#d3c5b9" strokeWidth="1" strokeLinecap="round" />
        {/* Mantel: a moulded walnut shelf with a gilt line. */}
        <path d="M47.4 151H152.6L150.2 157.4H49.8Z" fill="#5d2e12" stroke={LINE} strokeWidth="1.2" strokeLinejoin="round" />
        <path d="M51 154.6H149" stroke={`url(#${uid}-trim)`} strokeWidth="1.1" />
        <rect x="42" y="145.8" width="116" height="6" rx="2" fill={`url(#${uid}-wood)`} stroke={LINE} strokeWidth="1.3" />
        <path d="M44.4 147.4H155" stroke="#e7b07a" strokeWidth=".9" strokeLinecap="round" opacity=".8" />
        {/* Stockings, hung from the shelf. */}
        {(["red", "green"] as const).map((kind, i) => (
          <g key={kind} transform={`translate(${i ? 141.6 : 58.4} 152.6)${i ? " scale(-1 1)" : ""}`}>
            <g className="cf-sock" style={{ "--i": i } as CSSProperties}><g className="cf-hang di" style={{ "--i": i } as CSSProperties}><Stocking uid={uid} kind={kind} /></g></g>
          </g>
        ))}
        {/* Garland up both sides of the portrait. */}
        {[0, 1].map((k) => (
          <g key={k} transform={k ? "translate(200 0) scale(-1 1)" : undefined} strokeLinejoin="round" strokeWidth=".9">
            {GARLAND.rows[0].map((d, i) => <path key={i} d={d} fill={`url(#${uid}-firb)`} stroke="#041b12" />)}
            {GARLAND.rows[1].map((d, i) => <path key={i} d={d} fill={`url(#${uid}-firf)`} stroke="#0a3323" />)}
            <path d={GARLAND.tips} fill="none" stroke="#dff3ea" strokeWidth=".9" strokeLinecap="round" opacity=".5" />
          </g>
        ))}
        {LIGHTS.map((l) => (
          <g key={l.i} transform={`translate(${l.x} ${l.y})`}>
            <circle className="cf-glow" r="7.6" fill={`url(#${uid}-bulb)`} style={{ "--i": l.i } as CSSProperties} />
            <g transform={`rotate(${l.a})`}>
              <path d="M0 -2.9C1.6 -1.4 1.7 .6 1.1 1.7H-1.1C-1.7 .6 -1.6 -1.4 0 -2.9Z" fill="#ffd877" stroke="#7a4a0c" strokeWidth=".6" />
              <path d="M-1.1 1.7H1.1V3H-1.1Z" fill="#1d3b2c" />
            </g>
          </g>
        ))}
        {BAUBLES.map((b, i) => (
          <g key={i} transform={`translate(${b.at[0]} ${b.at[1]}) scale(${b.r / 5})`}>
            <path d="M-1.5 -4.6H1.5V-6.6H-1.5Z" fill="#e8bd64" stroke="#5a370b" strokeWidth=".7" />
            <circle r="5" fill={`url(#${uid}-${b.c})`} stroke={b.c === "ice" ? "#23466a" : b.c === "gold" ? "#4b2e08" : "#3d030d"} strokeWidth="1" />
            <path d="M-3.3 -1.2C-3 -2.6 -2 -3.4 -.8 -3.6" fill="none" stroke="#fff" strokeWidth="1.1" strokeLinecap="round" opacity=".9" />
          </g>
        ))}
        {play && EMBERS.map((e, i) => (
          <g key={`${cycle}-${i}`} transform={`translate(${e.x} 178)`}>
            <circle className="cf-ember" r={e.s} fill="#ffc25a" style={{ "--d": `${e.d}ms`, "--x1": `${e.p[0]}px`, "--y1": `${e.p[1]}px`, "--x2": `${e.p[2]}px`, "--y2": `${e.p[3]}px` } as CSSProperties} />
          </g>
        ))}
      </g>
    </>
  );
}

export const cozyChristmasFireplace: DesignSpec = {
  cycleMs: 3500,
  gapMs: 1400,
  back: (p) => <Back {...p} />,
  front: (p) => <Front {...p} />,
};
