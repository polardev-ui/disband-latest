import type { ReactNode } from "react";
import type { DecorationLayerProps, DesignSpec } from "../Decoration";
import { LEFT, RIGHT, SHADOW, TONES } from "./darkGreenHoodCloth";
import "./darkGreenHood.css";

/*
 Dark green hood, sold as "Doom": heavy cloth drawn forward over the brow,
 its dark inside wrapping the photo down to a silver medallion at the chin.

 The folds aren't drawn, they're lit: darkGreenHoodCloth.ts holds the
 shading of a modelled piece of cloth, traced into tones.

 On hover a gust goes through it. The hood fills from the opening, left side
 first, its folds pulled smooth; the ends of the cloak are thrown out from
 under it; the medallion swings, and its engraving catches a green light.
 Then the air goes out of it and it hangs as it did.
*/

/** Tones laid over one another. The soft edge on each is half a step, so the steps don't show. */
function Cloth({ edge, layers, tones }: { edge: string; layers: string[]; tones: string[] }) {
  return (
    <>
      <path d={edge} fill={tones[0]} stroke={tones[0]} strokeWidth="1" strokeLinejoin="round" />
      {layers.map((d, i) => <path key={i} d={d} fill={tones[i + 1]} stroke={tones[i + 1]} strokeOpacity=".42" strokeWidth=".8" strokeLinejoin="round" fillRule="evenodd" />)}
    </>
  );
}

/** Hangs its contents from a point, which stays put as they move. On the centre line, the two sides still meet. */
function Hung({ part, side, x = 100, y, children }: { part: string; side: string; x?: number; y: number; children: ReactNode }) {
  return <g transform={`translate(${x} ${y})`}><g className={`dgh-${part} dgh-${side}`}><g transform={`translate(${-x} ${-y})`}>{children}</g></g></g>;
}

/**
 * The same cloth above and below a line it can bend at: the lower part leans,
 * and the line itself stays put. The lower part is flattened before it's cut
 * (that's all its opacity is for), or each tone is cut on its own and a faint
 * line shows along the join.
 */
function Bending({ uid, side, children }: { uid: string; side: string; children: ReactNode }) {
  return (
    <>
      <g clipPath={`url(#${uid}-upper)`}>{children}</g>
      <g transform="translate(0 98)">
        <g className={`dgh-flap dgh-${side}`}>
          <g className={`dgh-sway dgh-${side} di`}><g transform="translate(0 -98)" clipPath={`url(#${uid}-lower)`} opacity=".999">{children}</g></g>
        </g>
      </g>
    </>
  );
}

const SIDES = [["l", LEFT], ["r", RIGHT]] as const;

function Back({ phase }: DecorationLayerProps) {
  return (
    <g className="dgh-play">
      {/* The ends of the cloak hang out of sight, so they're only here while the wind has them. */}
      {phase === "play" && SIDES.map(([side, c]) => (
        <Hung key={side} part="cloak" side={side} x={side === "l" ? 74 : 126} y={96}><Cloth edge={c.cloakEdge} layers={c.cloak} tones={TONES.cloak} /></Hung>
      ))}
      {/* Darkness behind the photo, for when the hood swings clear of it. */}
      {SIDES.map(([side, c]) => <path key={side} d={c.collarEdge} fill="#010403" />)}
    </g>
  );
}

// The engraving: an eight-pointed star cut in facets, between two scrolls.
const STAR = Array.from({ length: 8 }, (_, i) => {
  const at = (turn: number, r: number) => `${(Math.sin(turn * Math.PI / 4) * r * 1.12).toFixed(2)} ${(-Math.cos(turn * Math.PI / 4) * r).toFixed(2)}`;
  const tip = at(i, i % 2 ? 3.1 : 5.2);
  return [`M0 0L${at(i - 0.5, 1.7)}L${tip}Z`, `M0 0L${tip}L${at(i + 0.5, 1.7)}Z`];
});
const SCROLL = "M5 2.6C6.8 2.6 8.3 1.5 8.2 -.2C8.1 -1.7 6.2 -2 5.8 -.8C5.5 .1 6.6 .6 7 -.1M4.6 -2.9C5.5 -3.4 6.6 -3.2 7.2 -2.6M5.2 2.7C5.8 3.4 6.6 3.2 7 2.6";

function Medallion({ uid, lit }: { uid: string; lit: boolean }) {
  return (
    <>
      <ellipse cy=".35" rx="13.4" ry="9.5" fill="#000" opacity=".3" />
      {/* Rim, its turned edge, and a string of beads in the channel between. */}
      <ellipse rx="13" ry="9.2" fill={`url(#${uid}-rim)`} stroke="#14181b" strokeWidth=".7" />
      <ellipse rx="12.3" ry="8.5" fill="none" stroke="#fff" strokeOpacity=".55" strokeWidth=".35" />
      <ellipse rx="11.5" ry="7.75" fill="#23292d" />
      <ellipse rx="10.85" ry="7.1" fill="none" stroke="#0c0f11" strokeWidth="1.3" strokeLinecap="round" strokeDasharray="0 1.49" transform="translate(.12 .2)" />
      <ellipse rx="10.85" ry="7.1" fill="none" stroke={`url(#${uid}-rim)`} strokeWidth="1.12" strokeLinecap="round" strokeDasharray="0 1.49" />
      <ellipse rx="10.85" ry="7.1" fill="none" stroke="#fff" strokeOpacity=".85" strokeWidth=".4" strokeLinecap="round" strokeDasharray="0 1.49" transform="translate(-.14 -.2)" />
      {/* The face: darkened silver, with the relief polished bright. */}
      <ellipse rx="10" ry="6.25" fill={`url(#${uid}-under)`} />
      <ellipse rx="9.5" ry="5.75" fill={`url(#${uid}-face)`} />
      <g fill="none" strokeLinecap="round">
        {[1, -1].map((s) => (
          <g key={s} transform={`scale(${s} 1)`}>
            <path d={SCROLL} stroke="#20272c" strokeWidth="1" transform={`translate(${s * 0.16} .26)`} />
            <path d={SCROLL} stroke="#dbe2e6" strokeWidth=".7" />
            <path d={SCROLL} stroke="#fff" strokeOpacity=".8" strokeWidth=".24" transform={`translate(${s * -0.1} -.14)`} />
          </g>
        ))}
      </g>
      <path d={STAR.flat().join("")} fill="#1a2024" opacity=".8" transform="translate(.3 .42)" />
      {STAR.map(([a, b], i) => (
        // Each point has one face to the light and one away from it.
        <g key={i} stroke="#15191c" strokeWidth=".14" strokeLinejoin="round">
          <path d={a} fill={["#ffffff", "#f3f7f9", "#b9c4cb", "#78848c", "#69757d", "#7d8991", "#cdd6dc", "#ffffff"][i]} />
          <path d={b} fill={["#a9b5bd", "#75818a", "#667179", "#566169", "#b4bfc6", "#dfe7eb", "#ffffff", "#e3eaee"][i]} />
        </g>
      ))}
      <circle r="1.05" fill={`url(#${uid}-rim)`} stroke="#15191c" strokeWidth=".2" />
      {lit && (
        <g className="dgh-lit" fill="none" stroke="#6dffa8" strokeLinecap="round">
          <ellipse rx="9.5" ry="5.75" fill={`url(#${uid}-glow)`} stroke="none" />
          {[1, -1].map((s) => <path key={s} d={SCROLL} strokeWidth=".4" transform={`scale(${s} 1)`} />)}
          <circle r=".8" fill="#d6ffe6" stroke="none" />
        </g>
      )}
      {/* Polish. */}
      <path d="M-11.9 -2.6C-10.4 -6 -5.6 -8.5 0 -8.65" fill="none" stroke="#fff" strokeWidth=".75" strokeLinecap="round" />
      <path d="M7.5 7.1C9.6 6.1 11.2 4.6 11.9 2.8" fill="none" stroke="#e9f1f4" strokeOpacity=".7" strokeWidth=".5" strokeLinecap="round" />
    </>
  );
}

function Front({ uid, phase, cycle }: DecorationLayerProps) {
  const play = phase === "play";
  return (
    <>
      <defs>
        <clipPath id={`${uid}-photo`}><circle cx="100" cy="100" r="50.3" /></clipPath>
        <linearGradient id={`${uid}-rim`} gradientUnits="userSpaceOnUse" x1="-9" y1="-9" x2="9" y2="9"><stop offset="0" stopColor="#fff" /><stop offset=".22" stopColor="#c3ccd2" /><stop offset=".42" stopColor="#7b868e" /><stop offset=".55" stopColor="#dde4e8" /><stop offset=".72" stopColor="#6a757d" /><stop offset="1" stopColor="#333c43" /></linearGradient>
        <linearGradient id={`${uid}-under`} x1="0" y1="0" x2="1" y2="1"><stop offset=".1" stopColor="#3a444b" /><stop offset=".9" stopColor="#f1f5f7" /></linearGradient>
        <radialGradient id={`${uid}-face`} cx=".36" cy=".26" r=".85"><stop offset="0" stopColor="#dfe6ea" /><stop offset=".5" stopColor="#98a4ac" /><stop offset="1" stopColor="#525d65" /></radialGradient>
        <radialGradient id={`${uid}-glow`}><stop offset="0" stopColor="#35e07f" stopOpacity=".75" /><stop offset="1" stopColor="#0f7a41" stopOpacity=".1" /></radialGradient>
        <clipPath id={`${uid}-upper`}><path d="M0 0H200V99.5H0Z" /></clipPath>
        <clipPath id={`${uid}-lower`}><path d="M0 98H200V200H0Z" /></clipPath>
        {SIDES.map(([side, c]) => <g key={side} id={`${uid}-cloth-${side}`}><Cloth edge={c.edge} layers={c.calm} tones={TONES.calm} /></g>)}
        <pattern id={`${uid}-weave`} width="1.8" height="1.8" patternUnits="userSpaceOnUse" patternTransform="rotate(38)"><path d="M0 .45H1.8" stroke="#bfe0cb" strokeWidth=".5" /><path d="M.45 0V1.8" stroke="#000" strokeWidth=".5" /></pattern>
      </defs>
      <g className={play ? "dgh-play" : undefined}>
        <g clipPath={`url(#${uid}-photo)`}>{SHADOW.map((d, i) => <path key={i} d={d} fill="#010504" opacity=".04" fillRule="evenodd" />)}</g>
        {SIDES.map(([side, c]) => (
          <Hung key={side} part="collar" side={side} y={150}><Cloth edge={c.collarEdge} layers={c.collar} tones={TONES.collar} /></Hung>
        ))}
        <g transform="translate(0 32)"><g className="dgh-lift"><g transform="translate(0 -32)">
          {SIDES.map(([side, c]) => (
            <Hung key={side} part="hood" side={side} y={50}>
              <Bending uid={uid} side={side}>
                <use href={`#${uid}-cloth-${side}`} />
                {/* The same cloth with the wind in it, only there while it blows. */}
                {play && <g key={cycle} className={`dgh-fill dgh-${side}`}><Cloth edge={c.edge} layers={c.wind} tones={TONES.wind} /></g>}
                <path d={c.edge} fill={`url(#${uid}-weave)`} opacity=".04" />
                <path d={c.stitch} fill="none" stroke="#7fb094" strokeWidth=".5" strokeDasharray="1.6 1.5" strokeLinecap="round" opacity=".45" />
              </Bending>
            </Hung>
          ))}
          <path d="M100 32V68.5" stroke="#020806" strokeWidth=".75" strokeLinecap="round" />
          <path d="M99.4 35V64" stroke="#6fa88a" strokeWidth=".3" strokeLinecap="round" opacity=".5" />
        </g></g></g>
        <g transform="translate(100 155.4)"><g className="dgh-medal"><Medallion uid={uid} lit={play} /></g></g>
      </g>
    </>
  );
}

export const darkGreenHood: DesignSpec = {
  cycleMs: 3700,
  gapMs: 1500,
  back: (p) => <Back {...p} />,
  front: (p) => <Front {...p} />,
};
