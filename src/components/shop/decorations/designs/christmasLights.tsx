import type { CSSProperties } from "react";
import type { DecorationLayerProps, DesignSpec } from "../Decoration";
import { BulbLight, LightDefs, UnlitBulb, WIRE } from "../../lightBulb";
import { f, polar, seeded } from "./kit";
import "./christmasLights.css";

/*
 Christmas Lights: a string of lights wound round the photo, its two wires
 twisting over and under each other, with the plug left hanging.

 At rest the lights glow, each breathing slowly. On hover there's a loose
 connection: they flicker, go out, and come back on one after another.
*/

const TWISTS = 14;
const R = 54.2;
/** One wire between two crossings; the other is its mirror (side −1). */
function strand(k: number, side: 1 | -1) {
  const pts = Array.from({ length: 9 }, (_, i) => {
    const t = i / 8;
    const [x, y] = polar(((k + t) * 360) / TWISTS, R + side * (k % 2 ? -1 : 1) * 2.9 * Math.sin(Math.PI * t));
    return `${f(x)} ${f(y)}`;
  });
  return `M${pts.join("L")}`;
}

const BULBS = Array.from({ length: TWISTS }, (_, i) => {
  const at = ((i + 0.5) * 360) / TWISTS;
  const [x, y] = polar(at, R + 2.6);
  return { x: f(x), y: f(y), turn: f(at - 90 + (seeded(i, 4) - 0.5) * 34), light: (i * 3 + (i > 6 ? 1 : 0)) % 4 };
});

const TAIL = "M138 139C150 146 139 156 150 160C160 163 164 154 170 163";

function Cable({ d }: { d: string }) {
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} stroke={WIRE.line} strokeWidth="3.4" />
      <path d={d} stroke={WIRE.body} strokeWidth="2.2" />
      <path d={d} stroke={WIRE.shine} strokeWidth=".6" opacity=".8" />
    </g>
  );
}

function Front({ uid, phase, cycle }: DecorationLayerProps) {
  const play = phase === "play";
  return (
    <>
      <defs><LightDefs uid={uid} /></defs>
      <g className="xl-tail di">
        <Cable d={TAIL} />
        <g transform="translate(170 163) rotate(48)">
          <path d="M5.6 -1.8H10M5.6 1.8H10" stroke="#d8b25e" strokeWidth="1.3" strokeLinecap="round" />
          <path d="M-1.6 -1.8L1 -3.4H6V3.4H1L-1.6 1.8Z" fill={WIRE.body} stroke={WIRE.line} strokeWidth="1" strokeLinejoin="round" />
        </g>
      </g>
      {Array.from({ length: TWISTS }, (_, k) => (
        <g key={k}><Cable d={strand(k, 1)} /><Cable d={strand(k, -1)} /></g>
      ))}
      <g key={play ? cycle : "idle"} className={play ? "xl-play" : undefined}>
        {BULBS.map((b, i) => (
          <g key={i} transform={`translate(${b.x} ${b.y}) rotate(${b.turn}) scale(1.22)`} style={{ "--i": i } as CSSProperties}>
            <UnlitBulb light={b.light} />
            <g className={`xl-flicker xl-flicker-${i % 3}`}>
              <g className="xl-glow di"><BulbLight light={b.light} uid={uid} /></g>
            </g>
          </g>
        ))}
      </g>
    </>
  );
}

export const christmasLights: DesignSpec = {
  cycleMs: 3500,
  gapMs: 1400,
  front: (p) => <Front {...p} />,
};
