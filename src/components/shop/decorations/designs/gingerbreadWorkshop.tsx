import type { CSSProperties } from "react";
import type { DecorationLayerProps, DesignSpec } from "../Decoration";
import { rad, seeded } from "./kit";
import { flow, r1, SNOW, SPARK, Stops, type Pt } from "./noel";
import "./gingerbreadWorkshop.css";

/*
 Gingerbread Workshop: a gingerbread house whose big round window is the
 photo. The walls, roof and chimney stand behind the photo, so the opening
 needs no hole cut in them; only the piped icing round the window and the
 snow on the doorstep come in front, at its rim.

 At rest a thread of smoke leaves the chimney and the windows glow low. On
 hover the oven is stoked: the chimney takes a breath and puffs, the
 gumdrops hop along the roof in a wave from the peak, the windows warm up
 and sugar glints run along the icing.
*/

const LINE = "#4a220b";

/* Both roof slopes share one frame: `s` down the slope from the peak, `d` out from it. */
const PEAK: Pt = [100, 27];
const SLOPE = 83;
const PITCH = 33;
const COS = Math.cos(rad(PITCH));
const SIN = Math.sin(rad(PITCH));
const roof = (side: 1 | -1, s: number, d: number): Pt => [PEAK[0] + side * (s * COS + d * SIN), PEAK[1] + s * SIN - d * COS];

function slab(side: 1 | -1) {
  const p = (s: number, d: number) => roof(side, s, d).map(r1).join(" ");
  const board = `M${p(0, 4.4)}L${p(SLOPE, 4.4)}Q${p(SLOPE + 3.4, 4)} ${p(SLOPE + 3, 0)}Q${p(SLOPE + 2.6, -6.4)} ${p(SLOPE - 2, -6.4)}L${p(-6, -6.4)}Z`;
  // Icing: a soft top edge, and drips of uneven length over the board.
  const drips = [5, 2.4, 6.2, 3.2, 1.8, 5.4, 2.6, 6, 2.2, 4.4];
  const step = (SLOPE + 1) / drips.length;
  let under = "";
  for (let i = drips.length - 1; i >= 0; i--) {
    const a = (i + 1) * step;
    const m = a - step / 2;
    const low = 1.2 - drips[i];
    under += `C${p(a, low - 1.4)} ${p(m + step * 0.28, low - 1.8)} ${p(m, low - 1.8)}C${p(m - step * 0.3, low - 1.8)} ${p(i * step + 0.6, low)} ${p(i * step, 1.4)}`;
  }
  const top: Pt[] = [];
  for (let i = 0; i <= 12; i++) top.push(roof(side, -1 + (SLOPE * i) / 12, 8 + (i % 2 ? 0.8 : -0.4)));
  return {
    board,
    // The last of it rolls over the eave in one fat drop.
    icing: `${flow(top)}C${p(SLOPE + 7, 8.4)} ${p(SLOPE + 9.4, -5)} ${p(SLOPE + 4.4, -5.4)}C${p(SLOPE + 1.6, -5.6)} ${p(SLOPE + 2.4, -0.4)} ${p(SLOPE + 1, 1.2)}${under}L${p(-4, 1)}Z`,
    shine: flow(Array.from({ length: 5 }, (_, i) => roof(side, 8 + i * 9, 6.2))) + flow([52, 60, 68].map((s) => roof(side, s, 6.2))),
    lip: `M${p(2, -5)}L${p(SLOPE - 3, -5)}`,
  };
}
const RIGHT = slab(1);
const LEFT = slab(-1);

const SWEETS = ["#e0263c", "#2f9b62", "#f2b632", "#4aa9e0", "#d6479a"];
const DROPS = ([-1, 1] as const).flatMap((side) =>
  [18, 36, 54, 72].map((s, i) => {
    const [x, y] = roof(side, s, 7.6);
    return { x: r1(x), y: r1(y), a: side * PITCH, c: SWEETS[(i * 2 + (side > 0 ? 1 : 0)) % 5], i };
  }),
);

/** Baked-in flecks of spice, kept off the photo. */
const FLECKS = (() => {
  let d = "";
  for (let i = 0; i < 90; i++) {
    const x = 46 + seeded(i, 1) * 108;
    const y = 30 + seeded(i, 2) * 132;
    const inRoof = Math.abs(x - 100) * 0.65 > y - 44;
    if (Math.hypot(x - 100, y - 100) < 54 || inRoof) continue;
    d += `M${r1(x)} ${r1(y)}h.01`;
  }
  return d;
})();

function Gumdrop({ c }: { c: string }) {
  return (
    <g>
      <path d="M-5 .6C-5.4 -5.6 -3 -9.4 0 -9.4C3 -9.4 5.4 -5.6 5 .6Q0 2.6 -5 .6Z" fill={c} stroke={LINE} strokeWidth="1" strokeLinejoin="round" />
      <path d="M1.4 -8.6C3.8 -7 4.6 -3.4 4.4 .4Q2.6 1.4 .6 1.5C3 -1.4 3.2 -5.4 1.4 -8.6Z" fill="#000" opacity=".2" />
      <path d="M-2.8 -2.4C-2.9 -4.8 -2.2 -6.6 -1 -7.4" fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" opacity=".85" />
      <path d="M.8 -5.2h.01M2.4 -2.6h.01M-.6 -1h.01M1 .2h.01M-3.6 -.6h.01" stroke="#fff" strokeWidth=".9" strokeLinecap="round" opacity=".8" />
    </g>
  );
}

/** A twist of peppermint, seen flat on. Only the swirl turns: the light on it stays put. */
function Mint({ r, spin }: { r: number; spin?: string }) {
  return (
    <g transform={`scale(${r / 8})`}>
      <circle r="8" fill="#fffaf3" stroke="#5c0a14" strokeWidth="1.3" />
      <g className={spin}>
        {Array.from({ length: 6 }, (_, i) => (
          <path key={i} d="M0 0C2.2 -1.6 3 -4.6 1.8 -7.2A7.4 7.4 0 0 1 6.1 -4.2C4.4 -2 2.2 -.6 0 0Z" fill="#d81f35" transform={`rotate(${i * 60})`} />
        ))}
      </g>
      <circle r="7.4" fill="none" stroke="#8b0d20" strokeWidth="1" opacity=".3" />
      <path d="M-5.2 -2.6C-4.6 -4.2 -3.4 -5.2 -2 -5.8" fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" />
    </g>
  );
}

function Pane({ uid, d, bars, cx, cy, r }: { uid: string; d: string; bars: string; cx: number; cy: number; r: number }) {
  return (
    <g>
      <circle className="gw-halo" cx={cx} cy={cy} r={r} fill={`url(#${uid}-halo)`} />
      <path d={d} fill="#5b2a0e" stroke="#fffaf2" strokeWidth="3" strokeLinejoin="round" />
      <path d={d} fill="#c9701f" />
      <path className="gw-pane di" d={d} fill={`url(#${uid}-warm)`} />
      <path d={bars} stroke="#fffaf2" strokeWidth="1.2" strokeLinecap="round" />
    </g>
  );
}

/** One billow of smoke, about unit radius. */
const PUFF = "M-.9 .15A.5 .5 0 0 1 -.65 -.6A.56 .56 0 0 1 .25 -.88A.5 .5 0 0 1 .95 -.25A.5 .5 0 0 1 .65 .62A.55 .55 0 0 1 -.28 .8A.48 .48 0 0 1 -.9 .15Z";
const PUFFS = [
  { r: 4.4, d: 260, dx: 6, dy: -27 }, { r: 5.4, d: 400, dx: 12, dy: -36 }, { r: 4, d: 520, dx: 3, dy: -23 }, { r: 5.8, d: 860, dx: 15, dy: -33 }, { r: 4.6, d: 1000, dx: 8, dy: -26 },
];

function Back({ uid, phase, cycle }: DecorationLayerProps) {
  const id = `${uid}b`;
  const play = phase === "play";
  return (
    <>
      <defs>
        <radialGradient id={`${id}-dough`} gradientUnits="userSpaceOnUse" cx="86" cy="84" r="98">
          <Stops s={[[0.45, "#d98b45"], [0.78, "#bd6c2c"], [1, "#8d4718"]]} />
        </radialGradient>
        <linearGradient id={`${id}-board`} x1="0" y1="0" x2="0" y2="1"><Stops s={[[0, "#a4581f"], [1, "#6d340f"]]} /></linearGradient>
        <linearGradient id={`${id}-snow`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="84"><Stops s={[[0, "#fff"], [0.6, "#f4f8fd"], [1, "#c9dcee"]]} /></linearGradient>
        <radialGradient id={`${id}-warm`} cx=".5" cy=".62" r=".7"><Stops s={[[0, "#fff4c4"], [0.5, "#ffcb58"], [1, "#f08a26"]]} /></radialGradient>
        <radialGradient id={`${id}-halo`}><Stops s={[[0.25, "#ffc659", 0.75], [1, "#ff9f3c", 0]]} /></radialGradient>
        <radialGradient id={`${id}-smoke`} cx=".4" cy=".35" r=".65"><Stops s={[[0, "#ffffff", 0.95], [0.55, "#eaf0f7", 0.8], [1, "#b9c8da", 0.42]]} /></radialGradient>
      </defs>
      <g className={play ? "gw-play" : undefined}>
        {/* Smoke: a thin idle thread, and the stoked puffs. */}
        <g transform="translate(145 24)">
          {[0, 1, 2].map((i) => <path key={i} className="gw-wisp di" d={PUFF} fill={`url(#${id}-smoke)`} style={{ "--i": i } as CSSProperties} />)}
          {play && PUFFS.map((p, i) => (
            <path key={`${cycle}-${i}`} className="gw-puff" d={PUFF} fill={`url(#${id}-smoke)`} style={{ "--d": `${p.d}ms`, "--dx": `${p.dx}px`, "--dy": `${p.dy}px`, "--r": p.r } as CSSProperties} />
          ))}
        </g>
        {/* Chimney. */}
        <g transform="translate(145 60)">
          <g className="gw-chimney">
            <path d="M-7 4V-31H7V4Z" fill="#b5642a" stroke={LINE} strokeWidth="1.3" strokeLinejoin="round" />
            <path d="M2.6 4V-31H7V4Z" fill="#6d340f" opacity=".55" />
            <path d="M-7 -8H7M-7 -18H7M-1 -8V2M3 -18V-8M-3 -28V-18" stroke="#fff3e2" strokeWidth="1" opacity=".75" />
            <path d="M-9.4 -29.4C-10.4 -33.6 -7.4 -36 -4 -35.4C-1.6 -37.4 3 -37.2 4.8 -35.2C8.6 -35.8 10.4 -32.8 9.2 -29.4C8 -27 6.6 -29 5.4 -27.4C4.2 -25.6 2.6 -28.4 .8 -28.2C-1 -28 -2 -24.8 -4 -27C-5.4 -28.6 -8 -26.4 -9.4 -29.4Z" fill="#fff" stroke="#b4cbe2" strokeWidth=".7" />
          </g>
        </g>
        {/* Front wall. */}
        <path d="M100 32L157 68L158.6 167H41.4L43 68Z" fill={`url(#${id}-dough)`} stroke={LINE} strokeWidth="1.8" strokeLinejoin="round" />
        <path d={FLECKS} stroke="#7a3b12" strokeWidth="1.5" strokeLinecap="round" opacity=".5" />
        {/* The roof's shadow on the wall, and icing piped along the wall's edges. */}
        <path d="M100 33L152 66.8V76.4L100 42.6L48 76.4V66.8Z" fill="#5a2708" opacity=".34" />
        <path d="M47 90C48.6 93 45.6 95 47 98C48.4 101 45.6 103 46.8 106M152.8 90C151.4 93 154.4 95 153 98C151.6 101 154.4 103 153.2 106" fill="none" stroke="#fffaf2" strokeWidth="1.5" strokeLinecap="round" />
        <Pane uid={id} cx={53} cy={149} r={18} d="M47.4 156V147.4A5.6 5.6 0 0 1 58.6 147.4V156Z" bars="M53 142V156M47.4 149.4H58.6" />
        {/* The door, with a wreath's worth of icing and a gold knob. */}
        <path d="M140.6 163V149A6.6 6.6 0 0 1 153.8 149V163Z" fill="#a31426" stroke="#fffaf2" strokeWidth="2.6" strokeLinejoin="round" />
        <path d="M147.2 143.4V163" stroke="#6d0a18" strokeWidth=".9" />
        <path d="M143.6 150V159M150.8 150V159" stroke="#d8485a" strokeWidth="1.2" strokeLinecap="round" />
        <circle className="gw-pane di" cx="147.2" cy="149.2" r="2.5" fill="#ffd067" stroke="#fffaf2" strokeWidth=".9" />
        <circle cx="150.2" cy="156.4" r="1" fill="#ffe29a" />
        {/* Roof, left slope then right, then what sits on it. */}
        {[LEFT, RIGHT].map((s, i) => (
          <g key={i}>
            <path d={s.board} fill={`url(#${id}-board)`} stroke={LINE} strokeWidth="1.6" strokeLinejoin="round" />
            <path d={s.lip} stroke="#d98b45" strokeWidth="1" strokeLinecap="round" opacity=".6" />
            <path d={s.icing} fill="#7fa3c8" opacity=".55" transform="translate(0 1.5)" />
            <path d={s.icing} fill={`url(#${id}-snow)`} />
            <path d={s.shine} fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" />
          </g>
        ))}
        {DROPS.map((g, i) => (
          <g key={i} transform={`translate(${g.x} ${g.y}) rotate(${g.a})`}>
            <g className="gw-hop" style={{ "--i": g.i } as CSSProperties}><Gumdrop c={g.c} /></g>
          </g>
        ))}
        <g transform="translate(100 27.6)"><Mint r={7.6} spin="gw-mint" /></g>
        {/* Sugar catching the light on the icing. */}
        {[[80, 36], [119, 34], [62, 48], [136, 46], [42, 61], [160, 62]].map(([x, y], i) => (
          <g key={i} transform={`translate(${x} ${y})`}><path className="gw-glint" d={SPARK} fill="#fff" style={{ "--i": i } as CSSProperties} /></g>
        ))}
      </g>
    </>
  );
}

const RING = 2 * Math.PI * 52.8;
const BEADS = `0 ${r1(RING / 46 * 100) / 100}`;

function Front({ uid, phase }: DecorationLayerProps) {
  return (
    <>
      <defs>
        <linearGradient id={`${uid}-drift`} x1="0" y1="0" x2="0" y2="1"><Stops s={SNOW.map(([o, c]) => [o, c])} /></linearGradient>
      </defs>
      <g className={phase === "play" ? "gw-play" : undefined}>
        {/* Icing beads piped round the window, with a shadow and a highlight each. */}
        <g fill="none" strokeLinecap="round">
          <circle cx="100.3" cy="101" r="52.8" stroke="#7a3f17" strokeWidth="6.4" strokeDasharray={BEADS} opacity=".55" />
          <circle cx="100" cy="100" r="52.8" stroke="#dbe8f5" strokeWidth="6" strokeDasharray={BEADS} />
          <circle cx="99.6" cy="99.5" r="52.8" stroke="#fff" strokeWidth="4.6" strokeDasharray={BEADS} />
        </g>
        {/* Snow on the doorstep, and the sweets stuck in it. */}
        <path d="M29 172C27 165.6 33 162.4 39 163.6C44 159.6 54 160.6 60 163C70 159.2 80 161.4 90 160.2C102 158.8 112 162 122 160.4C132 158.8 138 163 146 162C154 160.2 162 160.4 165 164C171.6 163.4 174 168.6 171 172C160 178.4 40 178.4 29 172Z" fill={`url(#${uid}-drift)`} stroke="#9dbbd9" strokeWidth=".8" />
        <path d="M40 168C54 166 66 168.6 78 166.8M96 165.6C112 167.4 124 165.2 138 167" fill="none" stroke="#fff" strokeWidth="1.4" strokeLinecap="round" />
        <g transform="translate(79 168.4) scale(.86)"><g className="gw-hop" style={{ "--i": 3 } as CSSProperties}><Gumdrop c="#2f9b62" /></g></g>
        <g transform="translate(91 165.4)"><g className="gw-hop" style={{ "--i": 2 } as CSSProperties}><g transform="translate(0 0)"><Mint r={5.4} /></g></g></g>
        <g transform="translate(103 168.8) scale(.86)"><g className="gw-hop" style={{ "--i": 4 } as CSSProperties}><Gumdrop c="#e0263c" /></g></g>
        <g transform="translate(114.4 169) scale(.74)"><g className="gw-hop" style={{ "--i": 5 } as CSSProperties}><Gumdrop c="#f2b632" /></g></g>
      </g>
    </>
  );
}

export const gingerbreadWorkshop: DesignSpec = {
  cycleMs: 2800,
  gapMs: 1600,
  back: (p) => <Back {...p} />,
  front: (p) => <Front {...p} />,
};
