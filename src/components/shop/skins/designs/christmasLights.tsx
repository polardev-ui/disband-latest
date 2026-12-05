import type { CSSProperties } from "react";
import type { SkinProps } from "../Skin";
import { BulbLight, LightDefs, LIGHTS, UnlitBulb, WIRE } from "../../lightBulb";
import { Defs, Piece, rand, round } from "./parts";
import "./christmasLights.css";

/*
 Christmas Lights: the card wrapped up in fairy lights, to match the avatar
 decoration. Two strings cross along the top, wind round both sides (in and
 out over the edge) and cross again along the bottom.

 Each colour is its own circuit, on a layer that only fades, so the whole
 card twinkles without redrawing. Hovering the card makes them flicker.
*/

interface Bulb { x: number; y: number; turn: number; scale: number; light: number }

/** Crossing swags along one edge; `up` mirrors them to stand on the bottom. */
function swags(up: boolean) {
  const bulbs: Bulb[] = [];
  const wires: string[] = [];
  const flip = (y: number) => (up ? 52 - y : y);
  [{ from: -12, gap: 81, sag: 30 }, { from: -52, gap: 81, sag: 17 }].forEach(({ from, gap, sag }, s) => {
    for (let k = 0; from + k * gap < 304; k++) {
      const x0 = from + k * gap;
      wires.push(`M${x0} ${flip(-1)}Q${x0 + gap / 2} ${flip(sag)} ${x0 + gap} ${flip(-1)}`);
      [0.2, 0.5, 0.8].forEach((t, i) => {
        const n = s * 40 + k * 3 + i;
        bulbs.push({
          x: round(x0 + gap * t),
          y: round(flip(-1 + 2 * t * (1 - t) * (sag + 1))),
          turn: (up ? 180 : 0) + (up ? -1 : 1) * (t - 0.5) * -34 + (rand(n, 3) - 0.5) * 22,
          scale: 1,
          light: (k * 3 + i + s * 2) % 4,
        });
      });
    }
  });
  return { wires, bulbs };
}

const TOP = swags(false);
const BOTTOM = swags(true);

/** Down the left edge. Longer than any card; the card clips the rest. */
const TALL = 1200;
const WIND = 54;
const SIDE = (() => {
  const wind = (phase: number) => `M${Array.from({ length: TALL / 6 + 1 }, (_, i) => `${round(1 + 5.5 * Math.sin((i * 12 * Math.PI) / WIND + phase))} ${i * 6}`).join("L")}`;
  const bulbs: Bulb[] = Array.from({ length: Math.floor(TALL / 27) }, (_, i) => ({
    x: 6,
    y: round(40.5 + i * 27),
    turn: -62 + (rand(i, 8) - 0.5) * 30,
    scale: 0.82,
    light: (i * 3 + 1) % 4,
  }));
  return { wires: [wind(0), wind(Math.PI)], bulbs };
})();

function Strings({ art, vb, style, uid }: { art: { wires: string[]; bulbs: Bulb[] }; vb: string; style: CSSProperties; uid: string }) {
  const place = (b: Bulb) => `translate(${b.x} ${b.y}) rotate(${round(b.turn)}) scale(${b.scale})`;
  return (
    <>
      <Piece vb={vb} style={style}>
        {art.wires.map((d, i) => (
          <g key={i} fill="none" strokeLinecap="round">
            <path d={d} stroke={WIRE.line} strokeWidth="2.2" />
            <path d={d} stroke={WIRE.body} strokeWidth="1.3" />
          </g>
        ))}
        {art.bulbs.map((b, i) => <g key={i} transform={place(b)}><UnlitBulb light={b.light} /></g>)}
      </Piece>
      {LIGHTS.map((l, n) => (
        <Piece key={l.id} vb={vb} style={{ ...style, "--n": n } as CSSProperties} className="chl-circuit">
          {art.bulbs.map((b, i) => b.light === n && <g key={i} transform={place(b)}><BulbLight light={n} uid={uid} /></g>)}
        </Piece>
      ))}
    </>
  );
}

export function ChristmasLights({ uid }: SkinProps) {
  return (
    <>
      <Defs><LightDefs uid={uid} /></Defs>
      <Strings uid={uid} art={SIDE} vb={`0 0 20 ${TALL}`} style={{ left: 0, top: 0, width: `${100 / 15}%` }} />
      <span className="chl-right">
        <Strings uid={uid} art={SIDE} vb={`0 0 20 ${TALL}`} style={{ left: 0, top: 0, width: `${100 / 15}%` }} />
      </span>
      <Strings uid={uid} art={BOTTOM} vb="0 0 300 52" style={{ left: 0, bottom: 0, width: "100%" }} />
      <Strings uid={uid} art={TOP} vb="0 0 300 52" style={{ left: 0, top: 0, width: "100%" }} />
    </>
  );
}
