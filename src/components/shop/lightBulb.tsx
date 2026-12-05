/*
 One Christmas light, shared by the Christmas Lights decoration and its
 matching profile skin. The socket is at (0, 0) and the glass hangs 12.6 units
 down from it. The unlit bulb and its light are separate, so a light goes out
 by fading the second alone.
*/

export const LIGHTS = [
  { id: "r", pale: "#ffe3dc", mid: "#ff4b43", deep: "#b5121d", off: "#5d1218" },
  { id: "y", pale: "#fffbe0", mid: "#ffc83d", deep: "#d98408", off: "#6b4310" },
  { id: "g", pale: "#e2ffe6", mid: "#3fd673", deep: "#0f8a45", off: "#0f4a2a" },
  { id: "b", pale: "#e0f3ff", mid: "#4aa8ff", deep: "#1a5fd0", off: "#143568" },
] as const;

export const WIRE = { line: "#0a2417", body: "#1f6a43", shine: "#58a87c" };

const GLASS = "M-1.9 2.2C-3.8 3.9 -3.7 7.6 -1.9 10.2C-1 11.5 -.4 12.2 0 12.6C.4 12.2 1 11.5 1.9 10.2C3.7 7.6 3.8 3.9 1.9 2.2Z";

export function LightDefs({ uid }: { uid: string }) {
  return (
    <>
      {LIGHTS.map((l) => (
        <g key={l.id}>
          <radialGradient id={`${uid}-lit-${l.id}`} cx=".46" cy=".42" r=".68">
            <stop offset="0" stopColor={l.pale} />
            <stop offset=".42" stopColor={l.mid} />
            <stop offset="1" stopColor={l.deep} />
          </radialGradient>
          <radialGradient id={`${uid}-halo-${l.id}`}>
            <stop offset="0" stopColor={l.mid} stopOpacity=".62" />
            <stop offset=".45" stopColor={l.mid} stopOpacity=".2" />
            <stop offset="1" stopColor={l.mid} stopOpacity="0" />
          </radialGradient>
        </g>
      ))}
    </>
  );
}

/** The bulb with its light out. */
export function UnlitBulb({ light }: { light: number }) {
  return (
    <>
      <path d={GLASS} fill={LIGHTS[light].off} stroke="#150d10" strokeWidth=".7" />
      <path d="M-1.7 4.6C-2.3 6 -2 7.8 -1.4 9" fill="none" stroke="#fff" strokeWidth=".6" strokeLinecap="round" opacity=".35" />
      <path d="M-2.1 -1.4H2.1L2.4 2.8H-2.4Z" fill={WIRE.body} stroke={WIRE.line} strokeWidth=".8" strokeLinejoin="round" />
    </>
  );
}

/** Its light: the glow and the lit glass, drawn over the unlit bulb. */
export function BulbLight({ light, uid }: { light: number; uid: string }) {
  const { id } = LIGHTS[light];
  return (
    <>
      <circle cy="7" r="12" fill={`url(#${uid}-halo-${id})`} />
      <path d={GLASS} fill={`url(#${uid}-lit-${id})`} />
      <ellipse cx="-1.2" cy="5.6" rx=".65" ry="1.7" fill="#fff" opacity=".85" />
    </>
  );
}
