import type { CSSProperties } from "react";
import type { DecorationLayerProps, DesignSpec } from "../Decoration";
import { arcPath, f, polar } from "./kit";
import "./lifeline.css";

/*
 Lifeline: the December 2026 supporter decoration, for the people who kept
 Disband online.

 A polished gold band sits tight round the photo. Just outside it runs a
 heart-monitor trace, three heartbeats to the circle, its spikes standing
 out from the band. A pulse of green light sweeps the trace end to end
 with a fading tail, bright at its head, the way a monitor draws. At the
 bottom a ruby heart, set in gold, hangs on the band and beats, lub-dub,
 with a soft glow behind it; a few gold glints twinkle round the top.

 Hover: the heart pumps twice, hard, and each beat sends a ring of gold
 light out across the trace, which flares while it passes.
*/

/** The trace's baseline radius; the photo is r 50, the band r 53. */
const TRACE_R = 61;
/** Heartbeats round the circle. Started so the spikes stand at the top and
 * either side of the heart: -90°, 30° and 150°. */
const BEATS = 3;
const START = -90 - 0.36 * (360 / BEATS);

/** One heartbeat as [fraction of the beat, height above the baseline]. */
const QRS: [number, number][] = [
  [0.3, 0],
  [0.325, -2.2],
  [0.36, 13],
  [0.395, -4.6],
  [0.425, 0],
];

/** A smooth bump between two fractions of the beat. */
function bump(from: number, to: number, height: number, steps: number): [number, number][] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    return [from + (to - from) * t, height * Math.sin(Math.PI * t)];
  });
}

/**
 * The monitor trace: flat stretches as arcs, the waves as points. Also
 * returns its length, since the pulse's dashes are sized in real units (a
 * pathLength attribute does not reliably scale an animated dash offset).
 */
function tracePath(): { d: string; length: number } {
  const span = 360 / BEATS;
  const at = (beat: number, u: number, h: number) => polar(START + span * (beat + u), TRACE_R + h);
  const pt = ([x, y]: [number, number]) => `${f(x)} ${f(y)}`;
  let last = at(0, 0, 0);
  let lastU = 0;
  let length = 0;
  let d = `M${pt(last)}`;
  const lineTo = (p: [number, number]) => {
    length += Math.hypot(p[0] - last[0], p[1] - last[1]);
    d += `L${pt(p)}`;
    last = p;
  };
  const arcTo = (beat: number, u: number) => {
    const p = at(beat, u, 0);
    length += TRACE_R * ((span * (beat + u - lastU)) * Math.PI) / 180;
    d += `A${TRACE_R} ${TRACE_R} 0 0 1 ${pt(p)}`;
    last = p;
    lastU = beat + u;
  };
  const wave = (beat: number, points: [number, number][]) => {
    for (const [u, h] of points) lineTo(at(beat, u, h));
    lastU = beat + points[points.length - 1][0];
  };
  for (let b = 0; b < BEATS; b++) {
    // P wave, the QRS spike, then the T wave, with flat line between.
    arcTo(b, 0.17);
    wave(b, bump(0.17, 0.25, 1.7, 8).slice(1));
    arcTo(b, QRS[0][0]);
    wave(b, QRS.slice(1));
    arcTo(b, 0.54);
    wave(b, bump(0.54, 0.7, 3.2, 12).slice(1));
    arcTo(b, 1);
  }
  return { d, length };
}

const { d: TRACE, length: TRACE_LEN } = tracePath();

/** The pulse, lengths as fractions of the trace: dashes of growing length
 * sharing one head make the fading tail. */
const PULSE = [
  { len: 0.34, width: 5.5, color: "#3ddc84", opacity: 0.1 },
  { len: 0.22, width: 3, color: "#3ddc84", opacity: 0.22 },
  { len: 0.22, width: 1.2, color: "#3ddc84", opacity: 0.6 },
  { len: 0.1, width: 1.6, color: "#7dffb4", opacity: 0.95 },
  { len: 0.026, width: 2.2, color: "#f2fff7", opacity: 1 },
];

/** A heart two units wide, its point at the bottom. */
const HEART = "M0 .9C-.9 .25-1.05-.35-.75-.75C-.5-1.05-.1-.95 0-.55C.1-.95.5-1.05.75-.75C1.05-.35.9.25 0 .9Z";
const HEART_Y = 157.5;

const GLINTS = [
  { at: -128, r: 70, s: 1.5, d: 0 },
  { at: -101, r: 75, s: 1, d: 0.9 },
  { at: -62, r: 72, s: 1.3, d: 1.7 },
  { at: -35, r: 68, s: 0.9, d: 2.6 },
  { at: -150, r: 64.5, s: 0.8, d: 3.3 },
];
const GLINT = "M0-1.6L.32-.32L1.6 0L.32.32L0 1.6L-.32.32L-1.6 0L-.32-.32Z";

function Front({ uid, cycle }: DecorationLayerProps) {
  return (
    <>
      <defs>
        <linearGradient id={`${uid}-gold`} gradientUnits="userSpaceOnUse" x1="60" y1="45" x2="140" y2="160">
          <stop offset="0" stopColor="#fff4c7" />
          <stop offset=".22" stopColor="#e9bd4f" />
          <stop offset=".48" stopColor="#9a6d16" />
          <stop offset=".7" stopColor="#f2cf6b" />
          <stop offset="1" stopColor="#7c5410" />
        </linearGradient>
        <linearGradient id={`${uid}-rim`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff1b8" />
          <stop offset=".5" stopColor="#d6a63a" />
          <stop offset="1" stopColor="#6e480c" />
        </linearGradient>
        <radialGradient id={`${uid}-ruby`} cx=".38" cy=".3" r=".85">
          <stop offset="0" stopColor="#ff9aa8" />
          <stop offset=".3" stopColor="#f0284a" />
          <stop offset=".7" stopColor="#a30a26" />
          <stop offset="1" stopColor="#5a0414" />
        </radialGradient>
        <radialGradient id={`${uid}-glow`}>
          <stop offset="0" stopColor="#ff3d5e" stopOpacity=".55" />
          <stop offset="1" stopColor="#ff3d5e" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* The gold band, with a highlight travelling slowly round it. */}
      <circle cx="100" cy="100" r="53.2" fill="none" stroke="#000" strokeWidth="3.4" opacity=".28" />
      <circle cx="100" cy="100" r="53" fill="none" stroke={`url(#${uid}-gold)`} strokeWidth="2.5" />
      <circle cx="100" cy="100" r="51.9" fill="none" stroke="#5a3d08" strokeWidth=".35" opacity=".7" />
      <circle cx="100" cy="100" r="54.15" fill="none" stroke="#fff3c4" strokeWidth=".3" opacity=".55" />
      <g className="ll-sheen di">
        <path d={arcPath(53, -150, -80)} fill="none" stroke="#fffbe8" strokeWidth=".9" strokeLinecap="round" opacity=".75" />
      </g>

      {/* The monitor: the whole trace faintly, the pulse sweeping it. */}
      <path d={TRACE} fill="none" stroke="#3ddc84" strokeWidth=".85" strokeLinejoin="round" className="ll-trace" />
      {PULSE.map((p, i) => (
        <path
          key={i}
          d={TRACE}
          fill="none"
          stroke={p.color}
          strokeWidth={p.width}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={`${f(p.len * TRACE_LEN)} ${f((1 - p.len) * TRACE_LEN)}`}
          opacity={p.opacity}
          className="ll-pulse di"
          style={{ "--d0": `${f(p.len * TRACE_LEN)}px`, "--d1": `${f((p.len - 1) * TRACE_LEN)}px` } as CSSProperties}
        />
      ))}

      {GLINTS.map((g, i) => {
        const [x, y] = polar(g.at, g.r);
        return (
          <g key={i} transform={`translate(${f(x)} ${f(y)}) scale(${g.s})`}>
            <path d={GLINT} fill="#fff1b8" className="ll-glint di" style={{ "--gd": `${g.d}s` } as CSSProperties} />
          </g>
        );
      })}

      {/* Hover: two rings of light, one per hard beat. */}
      <g key={cycle} className="ll-shocks">
        <circle cx="100" cy="100" r="54" fill="none" stroke="#ffe08a" strokeWidth="1.4" className="ll-shock" />
        <circle cx="100" cy="100" r="54" fill="none" stroke="#7dffb4" strokeWidth=".9" className="ll-shock ll-shock-2" />
      </g>

      {/* The ruby heart, hung on the band at the bottom. */}
      <g transform={`translate(100 ${HEART_Y})`}>
        <circle r="18" fill={`url(#${uid}-glow)`} className="ll-heart-glow di" />
        <g key={cycle} className="ll-pump">
          <g className="ll-heart di">
            <path d={HEART} transform="translate(.4 .8) scale(10.6)" fill="#000" opacity=".3" />
            <path d={HEART} transform="scale(10.6)" fill={`url(#${uid}-rim)`} />
            <path d={HEART} transform="translate(0 .3) scale(8.4)" fill={`url(#${uid}-ruby)`} />
            <path d="M-5.4-4.5C-4.3-6.5-2-6.4-1.3-4.5" fill="none" stroke="#ffe3e8" strokeWidth=".9" strokeLinecap="round" opacity=".85" />
            <circle cx="3.7" cy="-3.9" r=".95" fill="#fff" opacity=".7" />
          </g>
        </g>
      </g>
    </>
  );
}

export const lifeline: DesignSpec = {
  cycleMs: 1300,
  gapMs: 500,
  front: (p) => <Front {...p} />,
};
