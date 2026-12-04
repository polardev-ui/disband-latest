import type { CSSProperties } from "react";
import type { DecorationLayerProps, DesignSpec } from "../Decoration";
import { polar, rad } from "./kit";
import { GOLD, GOLD_LINE, r1, SPARK, Stops, tube, type Pt } from "./noel";
import "./candyCaneCarousel.css";

/*
 Candy Cane Carousel: two big glossy canes chasing each other round the
 photo, one mounted behind it and one in front, with a fine gold rail
 between them.

 Each cane is a real tube (see `tube` in noel.tsx): the stripes wind round
 it as helices, so they bunch up at the edges, and the gloss follows the
 bend up the shaft and over the crook.

 On hover the pair takes one turn round the photo. The front cane leans out
 towards you as it goes while the back one shrinks and tucks in behind the
 head, a beat later; both overshoot a touch and settle. A full turn, so the
 last frame is the resting pose.
*/

/** Shaft hugging the photo, then a crook curling away from it. Radius, tail angle, where the crook starts, crook radius. */
function cane(r: number, tail: number, bend: number, crook: number) {
  const shaft = rad(bend - tail) * r;
  const turn = Math.PI * 1.16;
  const hook = turn * crook;
  const [bx, by] = polar(bend, r + crook, 0, 0);
  const centreline = (t: number): Pt => {
    const s = t * (shaft + hook);
    if (s <= shaft) return polar(tail + ((bend - tail) * s) / shaft, r, 0, 0);
    // Out of the bend the curve turns the other way, at the same heading.
    const a = rad(bend) + Math.PI - (s - shaft) / crook;
    return [bx + crook * Math.cos(a), by + crook * Math.sin(a)];
  };
  return tube(centreline, 7, 28);
}

function art(r: number, tail: number, bend: number) {
  const t = cane(r, tail, bend, 13);
  const pitch = 16;
  const wide: string[] = [];
  const fine: string[] = [];
  const glints: string[] = [];
  for (let s = -22; s < t.length + 16; s += pitch) {
    wide.push(t.stripe(s, 8, 13));
    fine.push(t.stripe(s + 11.3, 1.4, 13));
    // One wet highlight to a stripe: a single long one would cross-hatch them.
    glints.push(t.glint(s, 8, 13));
  }
  // The gold band: where the bow would be tied, near the top of the shaft.
  const at = t.length * 0.5;
  return {
    body: t.body,
    wide: wide.join(""),
    fine: fine.join(""),
    dark: t.shade(0.36),
    darker: t.shade(0.12),
    // Short wet glints rather than one long line, which would cross-hatch the stripes.
    glints: glints.join(""),
    sheen: t.gloss(0.01, 0.98),
    band: t.collar(at, 6.4),
    bandLip: t.collar(at + 0.6, 0.9, 1.04) + t.collar(at + 4.8, 0.9, 1.04),
    knot: t.on(at + 4.7, 0).map(r1) as Pt,
  };
}

// At rest the crooks sit on the diagonal, clear of the profile card's edges.
const FRONT = art(58.8, 198, 324);
const BACK = art(55.4, 378, 504);

const SUGAR = [
  { a: 214, r: 74, s: 3.4, d: 120 }, { a: 262, r: 82, s: 2.4, d: 420 }, { a: 318, r: 72, s: 3, d: 760 },
  { a: 12, r: 77, s: 2.2, d: 980 }, { a: 58, r: 72, s: 3.2, d: 1180 }, { a: 104, r: 78, s: 2.4, d: 1400 }, { a: 152, r: 72, s: 2.8, d: 1640 },
].map((p) => ({ ...p, at: polar(p.a, p.r, 0, 0) }));

function Cane({ uid, c }: { uid: string; c: ReturnType<typeof art> }) {
  return (
    <g>
      <path d={c.body} fill="#fffaf4" stroke="#5c0a14" strokeWidth="1.7" strokeLinejoin="round" />
      <g clipPath={`url(#${uid}-c)`}>
        <path d={c.wide} fill={`url(#${uid}-red)`} />
        <path d={c.fine} fill="#e2455a" />
        <path d={c.dark} fill="#6d1030" opacity=".2" />
        <path d={c.darker} fill="#4a0722" opacity=".3" />
      </g>
      <path d={c.band} fill={`url(#${uid}-gold)`} stroke={GOLD_LINE} strokeWidth=".8" strokeLinejoin="round" />
      <path d={c.bandLip} fill="#fff3cb" opacity=".75" />
      <path className="ccc-sheen" d={c.sheen} fill="none" stroke="#fff" strokeWidth="5.4" strokeLinecap="round" />
      <path d={c.glints} fill="none" stroke="#fff" strokeWidth="1.9" strokeLinecap="round" opacity=".9" />
      <g transform={`translate(${c.knot[0]} ${c.knot[1]})`}>
        <circle r="3" fill={`url(#${uid}-bead)`} stroke={GOLD_LINE} strokeWidth=".7" />
        <circle cx="-.9" cy="-1" r=".8" fill="#fffdf2" />
      </g>
    </g>
  );
}

function Defs({ uid, c }: { uid: string; c: ReturnType<typeof art> }) {
  return (
    <defs>
      <clipPath id={`${uid}-c`}><path d={c.body} /></clipPath>
      <linearGradient id={`${uid}-red`} gradientUnits="userSpaceOnUse" x1="-60" y1="-80" x2="60" y2="80">
        <Stops s={[[0, "#f03a4b"], [0.5, "#d11a30"], [1, "#b00f27"]]} />
      </linearGradient>
      <linearGradient id={`${uid}-gold`} x1="0" y1="0" x2="1" y2="1"><Stops s={GOLD} /></linearGradient>
      <radialGradient id={`${uid}-bead`} cx=".35" cy=".3" r=".8">
        <Stops s={[[0, "#fff6d6"], [0.45, "#e0ab48"], [1, "#7d4f14"]]} />
      </radialGradient>
    </defs>
  );
}

function Back({ uid, phase }: DecorationLayerProps) {
  const id = `${uid}b`;
  return (
    <>
      <Defs uid={id} c={BACK} />
      <g transform="translate(100 100)" className={phase === "play" ? "ccc-play" : undefined}>
        <circle r="55.4" fill="none" stroke={GOLD_LINE} strokeWidth="2.4" />
        <circle r="55.4" fill="none" stroke={`url(#${id}-gold)`} strokeWidth="1.5" />
        <g className="ccc-turn ccc-turn-b"><g className="ccc-sink"><g className="ccc-rock ccc-rock-b di"><Cane uid={id} c={BACK} /></g></g></g>
      </g>
    </>
  );
}

function Front({ uid, phase, cycle }: DecorationLayerProps) {
  const play = phase === "play";
  return (
    <>
      <Defs uid={uid} c={FRONT} />
      <g transform="translate(100 100)" className={play ? "ccc-play" : undefined}>
        <g className="ccc-turn"><g className="ccc-lean"><g className="ccc-rock di"><Cane uid={uid} c={FRONT} /></g></g></g>
        {play && SUGAR.map((p, i) => (
          <g key={`${cycle}-${i}`} transform={`translate(${p.at[0].toFixed(1)} ${p.at[1].toFixed(1)}) scale(${p.s})`}>
            <path className="ccc-sugar" d={SPARK} fill="#fff" style={{ "--d": `${p.d}ms` } as CSSProperties} />
          </g>
        ))}
      </g>
    </>
  );
}

export const candyCaneCarousel: DesignSpec = {
  cycleMs: 2700,
  gapMs: 1600,
  back: (p) => <Back {...p} />,
  front: (p) => <Front {...p} />,
};
