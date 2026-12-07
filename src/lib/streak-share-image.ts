"use client";

import { FLAME_CORE_PATH, FLAME_PATH, STREAK_COLOURS, streakLevel } from "@/lib/streak";

/*
 The picture people share when a streak reaches a milestone: a 1080×1920
 story (Snapchat, Instagram, TikTok all take that size) with the flame in the
 streak's colour, the day count, who it's with, and "Download on the App
 Store" at the bottom. Drawn on a canvas in the browser; nothing is uploaded.
*/

export interface StreakShareInput {
  days: number;
  /** You. */
  me: { name: string; avatarUrl?: string | null };
  /** The friend, for a friend streak; absent for your own daily streak. */
  friend?: { name: string; avatarUrl?: string | null } | null;
}

const W = 1080;
const H = 1920;

function loadImage(src: string, crossOrigin = true): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    // Avatars come from the CDN, which sends CORS headers; without them the
    // canvas couldn't be exported, so a failure falls back to an initial.
    if (crossOrigin) img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * An avatar the canvas can export. The app's own <img> tags load avatars
 * without CORS, and the browser may hand that cached copy back without the
 * CORS headers, so a failure tries once more with a query that skips the cache.
 */
async function loadAvatar(src: string): Promise<HTMLImageElement | null> {
  if (src.startsWith("data:") || src.startsWith("blob:")) return loadImage(src, false);
  return (await loadImage(src)) ?? loadImage(`${src}${src.includes("?") ? "&" : "?"}share=1`);
}

function fontFamily(): string {
  if (typeof document === "undefined") return "sans-serif";
  const family = getComputedStyle(document.body).fontFamily;
  return family || "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";
}

function hexToRgba(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Shrinks `text` until it fits `maxWidth`, starting from `size` px. */
function fitFont(ctx: CanvasRenderingContext2D, text: string, weight: number, size: number, maxWidth: number, family: string) {
  let s = size;
  ctx.font = `${weight} ${s}px ${family}`;
  while (s > 20 && ctx.measureText(text).width > maxWidth) {
    s -= 4;
    ctx.font = `${weight} ${s}px ${family}`;
  }
}

async function drawAvatar(
  ctx: CanvasRenderingContext2D,
  person: { name: string; avatarUrl?: string | null },
  cx: number,
  cy: number,
  r: number,
  ring: string,
  family: string,
) {
  // Ring in the flame's colour.
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r + 10, 0, Math.PI * 2);
  ctx.fillStyle = ring;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
  ctx.fillStyle = "#0d0d14";
  ctx.fill();
  ctx.restore();

  const img = person.avatarUrl ? await loadAvatar(person.avatarUrl) : null;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  if (img) {
    // Cover the circle, cropping the longer side.
    const scale = Math.max((r * 2) / img.width, (r * 2) / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
  } else {
    ctx.fillStyle = "#2b2d3a";
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.fillStyle = "#ffffff";
    ctx.font = `800 ${Math.round(r * 0.9)}px ${family}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText((person.name.trim()[0] ?? "?").toUpperCase(), cx, cy + r * 0.04);
  }
  ctx.restore();
}

/** Draws the share picture and returns it as a PNG. */
export async function renderStreakShareImage(input: StreakShareInput): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas isn't available");
  const family = fontFamily();
  const level = streakLevel(input.days);
  const { flame, core } = STREAK_COLOURS[level];

  // Background: near-black with the flame's colour glowing through.
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#0d0d14");
  bg.addColorStop(0.55, "#120f1a");
  bg.addColorStop(1, "#08080c");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(W / 2, 760, 40, W / 2, 760, 900);
  glow.addColorStop(0, hexToRgba(flame, 0.55));
  glow.addColorStop(0.45, hexToRgba(flame, 0.16));
  glow.addColorStop(1, hexToRgba(flame, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // A few embers drifting up from the flame (fixed, so every export matches).
  const embers = [
    [250, 560, 9], [820, 480, 7], [330, 360, 5], [760, 300, 10], [180, 820, 6],
    [900, 760, 8], [540, 220, 6], [420, 470, 4], [680, 520, 5], [120, 420, 4],
  ];
  for (const [x, y, r] of embers) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(core, 0.55);
    ctx.fill();
  }

  // Header: the Disband mark and name.
  const logo = await loadImage("/logo-white.png", false);
  ctx.textBaseline = "middle";
  ctx.font = `800 52px ${family}`;
  const brand = "Disband";
  const brandW = ctx.measureText(brand).width;
  const logoSize = 72;
  const headerX = (W - (logoSize + 20 + brandW)) / 2;
  if (logo) ctx.drawImage(logo, headerX, 130 - logoSize / 2, logoSize, logoSize);
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "left";
  ctx.fillText(brand, headerX + (logo ? logoSize + 20 : 0), 132);

  // The flame.
  const flameSize = 560;
  ctx.save();
  ctx.translate(W / 2 - flameSize / 2, 470 - flameSize / 2 + 40);
  ctx.scale(flameSize / 24, flameSize / 24);
  ctx.shadowColor = hexToRgba(flame, 0.9);
  ctx.shadowBlur = 80;
  ctx.fillStyle = flame;
  ctx.fill(new Path2D(FLAME_PATH));
  ctx.shadowBlur = 0;
  ctx.fillStyle = core;
  ctx.fill(new Path2D(FLAME_CORE_PATH));
  ctx.restore();

  // The count, then what it counts.
  ctx.textAlign = "center";
  ctx.fillStyle = "#ffffff";
  ctx.shadowColor = hexToRgba(flame, 0.7);
  ctx.shadowBlur = 40;
  ctx.font = `900 260px ${family}`;
  ctx.fillText(String(input.days), W / 2, 1020);
  ctx.shadowBlur = 0;

  ctx.fillStyle = flame;
  ctx.font = `800 64px ${family}`;
  ctx.fillText(input.friend ? "DAY STREAK" : "DAYS IN A ROW", W / 2, 1180);

  if (level > 0) {
    const pill = `LEVEL ${level}`;
    ctx.font = `800 34px ${family}`;
    const pw = ctx.measureText(pill).width + 56;
    ctx.fillStyle = hexToRgba(flame, 0.18);
    ctx.beginPath();
    ctx.roundRect(W / 2 - pw / 2, 1240, pw, 64, 32);
    ctx.fill();
    ctx.fillStyle = core;
    ctx.fillText(pill, W / 2, 1273);
  }

  // Who it's with.
  const peopleY = 1460;
  if (input.friend) {
    await drawAvatar(ctx, input.me, W / 2 - 110, peopleY, 84, flame, family);
    await drawAvatar(ctx, input.friend, W / 2 + 110, peopleY, 84, flame, family);
    const names = `${input.me.name} & ${input.friend.name}`;
    ctx.fillStyle = "#ffffff";
    fitFont(ctx, names, 800, 56, W - 160, family);
    ctx.fillText(names, W / 2, peopleY + 150);
  } else {
    await drawAvatar(ctx, input.me, W / 2, peopleY, 84, flame, family);
    ctx.fillStyle = "#ffffff";
    fitFont(ctx, input.me.name, 800, 56, W - 160, family);
    ctx.fillText(input.me.name, W / 2, peopleY + 150);
  }

  // Footer: the App Store badge and the site.
  const badge = await loadImage("/appstore-badge.png", false);
  if (badge) {
    const bw = 420;
    const bh = (badge.height / badge.width) * bw;
    ctx.drawImage(badge, W / 2 - bw / 2, 1720 - bh / 2, bw, bh);
  } else {
    ctx.fillStyle = "#ffffff";
    ctx.font = `700 40px ${family}`;
    ctx.fillText("Download Disband on the App Store", W / 2, 1720);
  }
  ctx.fillStyle = "rgba(255,255,255,0.6)";
  ctx.font = `600 34px ${family}`;
  ctx.fillText("disband.dev", W / 2, 1835);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn't make the image"))), "image/png");
  });
}

/** A file name for the download: disband-streak-30-days.png. */
export function streakShareFileName(days: number, friendName?: string | null): string {
  const who = friendName ? `-${friendName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}` : "";
  return `disband-streak${who}-${days}-days.png`;
}
