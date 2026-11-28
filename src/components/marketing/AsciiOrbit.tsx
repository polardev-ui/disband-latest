"use client";

/*
 The homepage's backdrop: the night Earth from orbit, in dots, with requests
 arcing from city to city. The scene is the "edge orbit" piece from ascii.rest
 (MIT, copied into src/lib/ascii so nothing is fetched from another site);
 this file only draws it.

 The piece hands back a 200 x 100 grid of dots and a colour for each. Here it
 sits along the bottom of the canvas, as wide as the canvas wherever that
 leaves the dots big enough to read, so the whole curve of the globe shows; a
 narrow screen gets bigger dots and a crop toward the sunrise. Whatever is
 left above is filled with more of the same sky. Dots near the mouse swell,
 and the empty grid around it shows faintly.

 A frame repaints only the cells that changed (a couple of hundred of the
 20,000), so it stays cheap on a phone. It stops while the tab is hidden and
 holds one still frame for anyone who prefers reduced motion.
*/

import { useEffect, useRef } from "react";

const COLS = 200;
const ROWS = 100;
/** The smallest a cell gets, in CSS pixels, before the scene is cropped instead. */
const MIN_CELL = 5;
/** The column the sunrise sits in, which a narrow crop keeps on screen. */
const SUN_COL = 189;
/** The row the top of the globe reaches, and how far down the canvas it is kept at least. */
const HORIZON_ROW = 48;
const HORIZON_AT = 0.66;
/** Dot radius, in cells, for a space and the piece's three dot sizes. */
const RADIUS = [0, 0.15, 0.29, 0.47];
/** How far the mouse reaches, in cells, and the palette colour of the grid it shows. */
const REACH = 9;
const GRID_COLOR = 3;
const UNDRAWN = 255;

/** A steady pseudo-random number in 0..1 for a cell of the sky. */
const hash = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

export function AsciiOrbit({ className = "" }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d", { alpha: false });
    if (!canvas || !ctx) return;
    let stop = () => {};
    let gone = false;

    // Loaded apart from the page: it builds its maps of the Earth when it
    // starts, which the first paint shouldn't wait for.
    void import("@/lib/ascii/edge-orbit").then(({ default: edgeOrbit, meta }) => {
      if (gone) return;
      const frame = edgeOrbit();
      const { palette, ground } = meta;
      const color = new Uint8Array(COLS * ROWS);
      let text = "";
      // The grid drawn is the scene with `extra` rows of sky on top of it.
      let extra = 0;
      let rows = ROWS;
      let sky = new Uint8Array(0);
      let skyColor = new Uint8Array(0);
      // What each cell shows now: its dot size and colour.
      let shownDot = new Uint8Array(0);
      let shownColor = new Uint8Array(0);
      // Whole-pixel edges of every column and row, so cells tile exactly.
      const xs = new Int32Array(COLS + 1);
      let ys = new Int32Array(0);
      let cell = 0;
      let left = 0;
      let top = 0;
      let firstCol = 0;
      let lastCol = COLS;
      let firstRow = 0;
      let lastRow = ROWS;
      let t = 24;
      // The mouse, in cells of the grid; far away when there is none.
      let mouseX = -1e6;
      let mouseY = -1e6;
      let moved = false;

      const layout = () => {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.round(canvas.clientWidth * dpr);
        const h = Math.round(canvas.clientHeight * dpr);
        if (!w || !h) return false;
        canvas.width = w;
        canvas.height = h;
        cell = Math.max(w / COLS, MIN_CELL * dpr);
        const across = w / cell;
        left = Math.max(0, Math.min(COLS - across, SUN_COL + 7 - across));
        // Along the bottom, unless that would lift the horizon above the middle.
        top = Math.max(h - ROWS * cell, HORIZON_AT * h - HORIZON_ROW * cell);
        extra = top > 0 ? Math.ceil(top / cell) : 0;
        rows = extra + ROWS;
        sky = new Uint8Array(extra * COLS);
        skyColor = new Uint8Array(extra * COLS);
        for (let r = 0; r < extra; r++) {
          for (let x = 0; x < COLS; x++) {
            // Matched to the piece's own sky: mostly faint navy, a few bright stars.
            const n = hash(x, extra - r);
            const k = r * COLS + x;
            if (n > 0.988) {
              sky[k] = n > 0.9996 ? 2 : 1;
              skyColor[k] = n > 0.991 ? 7 : 6;
            } else if (n < 0.12) {
              sky[k] = 1;
              skyColor[k] = 2;
            }
          }
        }
        shownDot = new Uint8Array(rows * COLS).fill(UNDRAWN);
        shownColor = new Uint8Array(rows * COLS);
        ys = new Int32Array(rows + 1);
        for (let x = 0; x <= COLS; x++) xs[x] = Math.round((x - left) * cell);
        for (let r = 0; r <= rows; r++) ys[r] = Math.round(top + (r - extra) * cell);
        firstCol = Math.max(0, Math.floor(left));
        lastCol = Math.min(COLS, Math.ceil(left + across));
        firstRow = Math.max(0, Math.floor(-top / cell) + extra);
        lastRow = Math.min(rows, Math.ceil((h - top) / cell) + extra);
        ctx.fillStyle = ground;
        ctx.fillRect(0, 0, w, h);
        return true;
      };

      const paint = () => {
        moved = false;
        for (let r = firstRow; r < lastRow; r++) {
          const sceneRow = r - extra;
          const line = sceneRow * (COLS + 1);
          const dy = r + 0.5 - mouseY;
          const near = dy > -REACH && dy < REACH;
          for (let x = firstCol; x < lastCol; x++) {
            let dot: number;
            let tint: number;
            if (sceneRow < 0) {
              dot = sky[r * COLS + x];
              tint = skyColor[r * COLS + x];
            } else {
              const code = text.charCodeAt(line + x);
              dot = code === 32 ? 0 : code === 0xb7 ? 1 : code === 0x2022 ? 2 : 3;
              tint = color[sceneRow * COLS + x];
            }
            if (near) {
              const dx = x + 0.5 - mouseX;
              const glow = 1 - (dx * dx + dy * dy) / (REACH * REACH);
              if (glow > 0) {
                if (dot) dot = Math.min(3, dot + (glow > 0.45 ? 2 : 1));
                else if (glow > 0.2) {
                  dot = 1;
                  tint = GRID_COLOR;
                }
              }
            }
            const k = r * COLS + x;
            const was = shownDot[k];
            if (dot === was && (dot === 0 || tint === shownColor[k])) continue;
            const x0 = xs[x];
            const y0 = ys[r];
            const cw = xs[x + 1] - x0;
            const ch = ys[r + 1] - y0;
            if (was !== UNDRAWN && was !== 0) {
              ctx.fillStyle = ground;
              ctx.fillRect(x0, y0, cw, ch);
            }
            if (dot) {
              ctx.fillStyle = palette[tint] ?? palette[0];
              ctx.beginPath();
              ctx.arc(x0 + cw / 2, y0 + ch / 2, RADIUS[dot] * cell, 0, Math.PI * 2);
              ctx.fill();
            }
            shownDot[k] = dot;
            shownColor[k] = tint;
          }
        }
      };

      const next = () => {
        text = frame(t, { color });
        paint();
      };

      const still = window.matchMedia("(prefers-reduced-motion: reduce)");
      // A little slower on phones and tablets, where it shares a smaller chip.
      const fps = window.matchMedia("(pointer: coarse)").matches ? 12 : meta.fps;
      let raf = 0;
      let last = 0;
      const tick = (now: number) => {
        raf = requestAnimationFrame(tick);
        const dt = now - last;
        // Between frames of the scene, only the mouse can change the picture.
        if (dt < 1000 / fps - 2) {
          if (moved) paint();
          return;
        }
        last = now;
        t += Math.min(dt, 100) / 1000;
        next();
      };
      const run = () => {
        const go = !document.hidden && !still.matches;
        if (go && !raf) {
          last = performance.now();
          raf = requestAnimationFrame(tick);
        } else if (!go && raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
      };

      const onMove = (e: PointerEvent) => {
        if (e.pointerType !== "mouse" || !cell) return;
        // Through the canvas's own box, which the page scales as it scrolls.
        const box = canvas.getBoundingClientRect();
        mouseX = left + (((e.clientX - box.left) / box.width) * canvas.width) / cell;
        mouseY = extra + (((e.clientY - box.top) / box.height) * canvas.height - top) / cell;
        moved = true;
      };
      const onLeave = () => {
        mouseX = mouseY = -1e6;
        moved = true;
      };

      const resize = new ResizeObserver(() => {
        if (layout()) next();
      });
      resize.observe(canvas);
      if (layout()) next();
      canvas.style.opacity = "1";
      run();
      document.addEventListener("visibilitychange", run);
      still.addEventListener("change", run);
      window.addEventListener("pointermove", onMove, { passive: true });
      document.documentElement.addEventListener("pointerleave", onLeave);

      stop = () => {
        resize.disconnect();
        cancelAnimationFrame(raf);
        document.removeEventListener("visibilitychange", run);
        still.removeEventListener("change", run);
        window.removeEventListener("pointermove", onMove);
        document.documentElement.removeEventListener("pointerleave", onLeave);
      };
    });

    return () => {
      gone = true;
      stop();
    };
  }, []);

  return (
    <canvas
      ref={ref}
      aria-hidden
      className={`block opacity-0 transition-opacity duration-1000 ease-out ${className}`}
    />
  );
}
