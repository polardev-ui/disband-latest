import type { CSSProperties, ReactElement, ReactNode } from "react";
import type { DecorationLayerProps, DesignSpec } from "../Decoration";
import { polar, seeded } from "./kit";
import { CRYSTAL, GOLD, GOLD_LINE, r1, SPARK, Stops, type Pt } from "./noel";
import "./santaHat.css";

/*
 Santa Hat: red velvet with a deep fur brim, worn on top of the photo, its
 tail flopped over to one side under the weight of the pom-pom.

 The tail is a chain of short joints, each carrying the next, so a turn at the root runs
 down to the pom-pom and arrives late. All the outlines are under all
 the cloth, which is what makes the joints read as one piece of velvet.

 On hover the hat is tipped to you: it crouches, lifts off the photo (there
 is a lining and a far brim behind), the tail flies out sideways, then it
 drops back on with a puff of snow and the pom-pom swings itself to rest.
*/

const LINE = "#43040e";
const FUR_LINE = "#6d93b6";

/** A fluffy edge through points: every step is a soft round tuft. */
const fluff = (pts: Pt[]) => {
  const all = [...pts, pts[0]];
  return `M${all[0].map(r1).join(" ")}${all.slice(1).map((q, i) => {
    const d = Math.hypot(q[0] - all[i][0], q[1] - all[i][1]);
    return `A${r1(d * 0.58)} ${r1(d * 0.58)} 0 0 1 ${r1(q[0])} ${r1(q[1])}`;
  }).join("")}Z`;
};

/** A roll of fur lying along an arc about (cx, cy). */
function roll(from: number, to: number, r: number, half: number, n: number, seed: number) {
  const edge = (side: 1 | -1, count: number) => Array.from({ length: count + 1 }, (_, i): Pt => {
    const t = (i + (i && i < count ? (seeded(seed, i * side + 20) - 0.5) * 0.5 : 0)) / count;
    // Fullest in the middle, tucked in a little at the ends.
    const h = half * (0.78 + 0.22 * Math.sin(Math.PI * t)) * (0.94 + 0.12 * seeded(seed, i * side + 50));
    return polar(from + (to - from) * t, r + side * h) as Pt;
  });
  return fluff([...edge(1, n), ...edge(-1, n - 3).reverse()]);
}

const BRIM = roll(-142, -40, 54.4, 8.6, 13, 3);
/** The wisps combed into it. */
const COMB = Array.from({ length: 13 }, (_, i) => {
  const a = -138 + i * 8 + seeded(i, 4) * 3;
  const r = 50.4 + seeded(i, 5) * 7;
  const [p, q, s] = [polar(a, r + 2.4), polar(a + 2.2, r + 1.6), polar(a + 3.4, r - 1.4)];
  return `M${p.map(r1).join(" ")}Q${q.map(r1).join(" ")} ${s.map(r1).join(" ")}`;
}).join("");

const POM = fluff(Array.from({ length: 11 }, (_, i): Pt => {
  const a = (i / 11) * Math.PI * 2;
  const r = 9.6 + seeded(i, 8) * 1.3;
  return [r * Math.cos(a), r * Math.sin(a)];
}));

/** The hat's body, from the brim up to the fold the tail falls from. */
const CROWN = "M58.6 62C59 45 70 26.4 91.6 16.8C100 13.1 110.6 11.7 117 13.8C124.6 16.4 125 25.9 120.6 32.1C124 38.3 133.4 44 141.6 62A56.5 56.5 0 0 0 58.6 62Z";
const ROOT: Pt = [113, 23.6];
/** The tail's joints: how far each turns from the last. Short ones, so it bends like cloth. */
const TURNS = [-4, 3, 7, 9, 11, 12, 11, 9, 7];
const STEP = 6.9;
/** The tail's half-width at each joint. */
const wide = (i: number) => r1(11 - 6.6 * (i / TURNS.length) ** 0.9);

/** One joint's outline: round at both ends, so a bend never opens a gap. */
const joint = (i: number) => {
  const [w, next] = [wide(i), wide(i + 1)];
  return `M0 ${-w}A${w} ${w} 0 0 0 0 ${w}L${STEP} ${next}A${next} ${next} 0 0 0 ${STEP} ${-next}Z`;
};
/** A band of cloth along a joint, between two lines given as shares of its width. It laps back under the joint before. */
const band = (i: number, from: number, to: number) => {
  const [w, next] = [wide(i), wide(i + 1)];
  return `M-2.4 ${r1(w * from)}L${STEP} ${r1(next * from)}V${r1(next * to)}L-2.4 ${r1(w * to)}Z`;
};
/** The velvet's tones, from its lit edge to its shadow. */
const TONES: [string, number, number][] = [
  ["#c81f36", -1, 1], ["#d93549", -0.88, -0.1], ["#e64b5b", -0.78, -0.3], ["#f27078", -0.66, -0.46],
  ["#b3172d", 0.14, 1], ["#9a1024", 0.4, 1], ["#7f0a1b", 0.68, 1],
];

/** The tail, in two passes: its outline, then its cloth. */
function Tail({ cloth, children }: { cloth?: boolean; children?: ReactNode }) {
  return TURNS.reduceRight<ReactNode>((inner, turn, i) => (
    <g transform={`rotate(${turn})`}>
      <g className="sh-joint" style={{ "--i": i } as CSSProperties}>
        <g className={i % 3 ? undefined : "sh-sway di"} style={{ "--i": i } as CSSProperties}>
          {cloth ? TONES.map(([c, from, to]) => <path key={c} d={band(i, from, to)} fill={c} />) : <path d={joint(i)} fill={LINE} stroke={LINE} strokeWidth="3" />}
          <g transform={`translate(${STEP} 0)`}>{inner}</g>
        </g>
      </g>
    </g>
  ), children) as ReactElement;
}

/** Snowflakes embroidered in gold thread. */
const THREAD: [number, number, number][] = [[80, 30.6, 4], [98.4, 23.4, 5.4]];

/** Snow knocked off the brim when it lands. */
const PUFF = Array.from({ length: 16 }, (_, i) => {
  const side = i % 2 ? 1 : -1;
  const t = (i >> 1) / 7;
  const [x, y] = polar(-63 + side * (40 + t * 22), 62);
  return { x: r1(x), y: r1(y), dx: r1(side * (5 + seeded(i, 12) * 22)), dy: r1(-3 - seeded(i, 13) * 15), s: r1(0.8 + seeded(i, 14) * 1.1), d: 1290 + Math.round(seeded(i, 15) * 220), flake: i % 5 < 2 };
});

/** Puts a group's origin at the middle of the brim, which the hat moves about. */
function Hat({ play, children }: { play: boolean; children: ReactNode }) {
  return (
    <g transform="rotate(27 100 100)">
      <g className={play ? "sh-play" : undefined}>
        <g transform="translate(100 60)"><g className="sh-hat"><g transform="translate(-100 -60)">{children}</g></g></g>
      </g>
    </g>
  );
}

const BACK_RIM = (() => {
  const pts = Array.from({ length: 12 }, (_, i): Pt => [63 + (i / 11) * 74, 66 + 12 * Math.sin((Math.PI * i) / 11)]);
  return fluff([...pts.map(([x, y]): Pt => [x, y - 5]), ...pts.map(([x, y]): Pt => [x, y + 5]).reverse()]);
})();

function Back({ phase }: DecorationLayerProps) {
  return (
    <Hat play={phase === "play"}>
      <path d="M60 62C72 40 128 40 140 62C132 80 68 80 60 62Z" fill="#3a030c" />
      <path d={BACK_RIM} fill="#bcd2e6" stroke={FUR_LINE} strokeWidth="1.1" />
    </Hat>
  );
}

function Front({ uid, phase, cycle }: DecorationLayerProps) {
  const play = phase === "play";
  return (
    <>
      <defs>
        <linearGradient id={`${uid}-crown`} gradientUnits="userSpaceOnUse" x1="72" y1="8" x2="128" y2="62"><Stops s={[[0, "#f04a57"], [0.3, "#d4203a"], [0.68, "#a50f25"], [1, "#6a0715"]]} /></linearGradient>
        <radialGradient id={`${uid}-fur`} gradientUnits="userSpaceOnUse" cx="100" cy="100" r="66"><Stops s={[[0.68, "#9fbfdb"], [0.76, "#dcebf7"], [0.86, "#ffffff"], [0.93, "#f4f9fd"], [1, "#cfe1f0"]]} /></radialGradient>
        <radialGradient id={`${uid}-pom`} cx=".38" cy=".32" r=".72"><Stops s={[[0, "#ffffff"], [0.5, "#f0f7fc"], [0.8, "#cbdff0"], [1, "#9dbcd8"]]} /></radialGradient>
        <linearGradient id={`${uid}-gold`} gradientUnits="userSpaceOnUse" x1="58" y1="60" x2="142" y2="40"><Stops s={GOLD} /></linearGradient>
      </defs>
      <Hat play={play}>
        <g transform={`translate(${ROOT.join(" ")})`}>
          <Tail />
          <Tail cloth>
            <g className="sh-pom">
              <g transform="translate(8.4 0)">
                {/* Turned back upright, so it's lit from the same side as the rest. */}
                <g transform={`rotate(${-TURNS.reduce((n, t) => n + t, 0)})`}>
                  <path d={POM} fill={`url(#${uid}-pom)`} stroke={FUR_LINE} strokeWidth="1.2" strokeLinejoin="round" />
                  <path d="M-5.6 -2.4Q-4.4 -5.6 -1.4 -6M1.4 -2.4Q3.4 -3.6 5 -2.2M-3.4 2.6Q-1.6 1 .6 2M2.6 4.6Q4.6 4.4 5.6 2.6M-5.4 5.2Q-3.6 6.6 -1.6 6" fill="none" stroke="#8fb2d0" strokeWidth=".9" strokeLinecap="round" opacity=".75" />
                </g>
              </g>
            </g>
          </Tail>
        </g>
        {/* The crown folds over the tail's root. */}
        <path d={CROWN} fill={`url(#${uid}-crown)`} stroke={LINE} strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M113.6 35.9C119.4 31.2 121 23.8 116 18M103 34.5C111 30.9 114.6 24.6 110.6 18.9M128 49C121.6 42.4 112 38.8 102.6 39.2" fill="none" stroke="#5a0613" strokeWidth="1.3" strokeLinecap="round" opacity=".55" />
        <path d="M66 48.6C69.4 35.5 79.4 24.7 93.6 18.8" fill="none" stroke="#ffa09d" strokeWidth="2.4" strokeLinecap="round" opacity=".7" />
        {THREAD.map(([x, y, s], i) => (
          <g key={i} transform={`translate(${x} ${y}) rotate(${i * 17 - 12}) scale(${s})`}>
            <path className="sh-thread" d={CRYSTAL} fill="none" stroke="#ffd98a" strokeWidth={r1(9 / s) / 10} strokeLinecap="round" style={{ "--i": i } as CSSProperties} />
          </g>
        ))}
        {/* Gold cord where the velvet meets the fur. */}
        <path d={`M${polar(-122, 65).map(r1).join(" ")}A65 65 0 0 1 ${polar(-60, 65).map(r1).join(" ")}`} fill="none" stroke={GOLD_LINE} strokeWidth="3.6" strokeLinecap="round" />
        <path d={`M${polar(-122, 65).map(r1).join(" ")}A65 65 0 0 1 ${polar(-60, 65).map(r1).join(" ")}`} fill="none" stroke={`url(#${uid}-gold)`} strokeWidth="2" strokeLinecap="round" />
        <path d={BRIM} fill={`url(#${uid}-fur)`} stroke={FUR_LINE} strokeWidth="1.3" strokeLinejoin="round" />
        <path d={COMB} fill="none" stroke="#8fb2d0" strokeWidth=".9" strokeLinecap="round" opacity=".7" />
      </Hat>
      {play && PUFF.map((p, i) => (
        <g key={`${cycle}-${i}`} transform={`translate(${p.x} ${p.y})`}>
          <g className="sh-puff" style={{ "--dx": `${p.dx}px`, "--dy": `${p.dy}px`, "--d": `${p.d}ms` } as CSSProperties}>
            {p.flake
              ? <path d={CRYSTAL} transform={`scale(${r1(p.s + 1.2)})`} fill="none" stroke="#fff" strokeWidth=".3" strokeLinecap="round" />
              : <circle r={p.s} fill="#fff" />}
          </g>
        </g>
      ))}
      {play && ([[90, 8, 5, 640], [66, 30, 3.8, 820], [146, 16, 4.4, 980]] as const).map(([x, y, s, d], i) => (
        <g key={`${cycle}s${i}`} transform={`translate(${x} ${y}) scale(${s})`}><path className="sh-spark" d={SPARK} fill="#fff1c4" style={{ "--d": `${d}ms` } as CSSProperties} /></g>
      ))}
    </>
  );
}

export const santaHat: DesignSpec = {
  cycleMs: 3400,
  gapMs: 1400,
  back: (p) => <Back {...p} />,
  front: (p) => <Front {...p} />,
};
