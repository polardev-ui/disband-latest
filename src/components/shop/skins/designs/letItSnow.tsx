import type { CSSProperties, ReactNode } from "react";
import type { SkinProps } from "../Skin";
import { curve, Defs, GLINT, Layer, Particles, Piece, rand, type P, type Particle } from "./parts";
import "./letItSnow.css";

/*
 Let It Snow: nothing but snow. It falls the whole height of the card and
 gathers at the bottom, a dusting at first and deep drifts within a quarter of
 a minute, where it stays. Flakes land behind the nearest drift.

 The drifts are whole pieces slid up from below the card, so the pile grows
 without redrawing anything.
*/

const falling = (n: number, k: number, size: [number, number], dur: [number, number], opacity: number): Particle[] =>
  Array.from({ length: n }, (_, i) => ({
    x: (((i * 7) % n) + rand(i, k)) * (98 / n),
    size: size[0] + rand(i, k + 1) * size[1],
    dur: dur[0] + rand(i, k + 2) * dur[1],
    phase: rand(i, k + 3),
    sway: 1 + rand(i, k + 4) * 1.6,
    swayDur: 2.4 + rand(i, k + 5) * 2,
    opacity: opacity + rand(i, k + 6) * 0.2,
  }));
const FAR = falling(24, 11, [1.1, 0.9], [11, 6], 0.5);
const NEAR = falling(17, 31, [2.2, 1.8], [7, 4], 0.75);

/**
 * A drift's top edge: heaps (centre, half width, height) over a base
 * level, in 72 units of depth, barely roughened.
 */
function heaped(base: number, heaps: [number, number, number][], k: number): P[] {
  return Array.from({ length: 35 }, (_, i) => {
    const x = -4 + i * 9.06;
    const up = heaps.reduce((sum, [cx, half, h]) => sum + h * Math.exp(-(((x - cx) / half) ** 2)), 0);
    return [x, 72 - base - up - rand(i, k) * 0.8];
  });
}

/** Back to front: each drift's top edge, and when it has finished piling up. */
const DRIFTS: { edge: P[]; fill: string; from: number; secs: number }[] = [
  { edge: heaped(24, [[48, 48, 18], [226, 62, 25]], 51), fill: "far", from: 72, secs: 10 },
  { edge: heaped(18, [[0, 56, 22], [136, 48, 14], [296, 50, 21]], 52), fill: "mid", from: 62, secs: 14 },
  { edge: heaped(10, [[70, 46, 13], [200, 50, 15]], 53), fill: "near", from: 45, secs: 17 },
];
const GLINTS: P[] = [[52, 52], [96, 58], [158, 62], [206, 50], [262, 61]];

function Drift({ d, uid, children }: { d: (typeof DRIFTS)[number]; uid: string; children?: ReactNode }) {
  const top = curve(d.edge);
  return (
    <Piece vb="0 0 300 72" className="lis-drift" style={{ left: 0, bottom: -1, width: "100%", "--from": `${d.from}%`, "--t": `${d.secs}s` } as CSSProperties}>
      <path d={`${top}V74H-4Z`} fill={`url(#${uid}-${d.fill})`} />
      {children}
    </Piece>
  );
}

const flake = (uid: string) => <svg viewBox="-5 -5 10 10"><circle r="4.8" fill={`url(#${uid}-flake)`} /></svg>;

export function LetItSnow({ uid }: SkinProps) {
  return (
    <>
      <Defs>
        {/* The faint blue rim keeps flakes visible on pale cards. */}
        <radialGradient id={`${uid}-flake`}>
          <stop offset=".45" stopColor="#fff" />
          <stop offset=".75" stopColor="#e3effc" stopOpacity=".85" />
          <stop offset="1" stopColor="#9dbfe4" stopOpacity="0" />
        </radialGradient>
        {([["far", "#e3ecf7", "#b9cbe2"], ["mid", "#f3f8fe", "#c9d9ec"], ["near", "#ffffff", "#e2ecf8"]] as const).map(([id, a, b]) => (
          <linearGradient key={id} id={`${uid}-${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={a} /><stop offset="1" stopColor={b} /></linearGradient>
        ))}
      </Defs>
      <Layer><Particles items={FAR} render={() => flake(uid)} /></Layer>
      <Drift d={DRIFTS[0]} uid={uid} />
      <Drift d={DRIFTS[1]} uid={uid} />
      <Layer><Particles items={NEAR} render={() => flake(uid)} /></Layer>
      <Drift d={DRIFTS[2]} uid={uid}>
        {GLINTS.map(([x, y], i) => (
          <g key={i} transform={`translate(${x} ${y + 3}) scale(1.8)`}><path className="lis-glint" style={{ "--g": `${-i * 1.3}s` } as CSSProperties} d={GLINT} fill="#7fb2ea" /></g>
        ))}
      </Drift>
    </>
  );
}
