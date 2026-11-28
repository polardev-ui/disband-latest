/** Types for the vendored ascii.rest piece beside this file. */
export declare const meta: {
  name: string;
  cols: number;
  rows: number;
  fps: number;
  ground: string;
  palette: readonly string[];
};

/**
 * Builds the scene once and returns its frame function: the picture at `t`
 * seconds as `rows` lines of `cols` characters (a space or one of three dot
 * sizes), writing one palette index a cell into `env.color`.
 */
export default function edgeOrbit(): (t: number, env?: { paper?: boolean; color?: Uint8Array }) => string;
