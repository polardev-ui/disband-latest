#!/usr/bin/env node
/*
 Films avatar decorations for the iOS and Android apps: one hover performance
 each, as a looping animated WebP (public/decorations/<id>.webp) that the apps
 play on profile-sized avatars. It starts and ends in the pose of the still
 from export-decorations.sh.

   node scripts/shop/export-decoration-motion.mjs ring-santa-hat ring-dark-green-hood ...

 Needs the web app's dev server on $BASE (default http://localhost:3000),
 Google Chrome, and img2webp (brew install webp).
*/
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = process.env.BASE ?? "http://localhost:3000";
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OUT = fileURLToPath(new URL("../../public/decorations/", import.meta.url));
/** The photo is 240px of this: pieces swing further out than the stills' frame, so the apps draw these 8/3 the photo's size. */
const SIZE = 640;
const FRAME_MS = 1000 / 30;
/** How long the last frame holds before the performance comes round again. */
const REST_MS = 3500;
const QUALITY = process.env.QUALITY ?? "62";

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const work = mkdtempSync(join(tmpdir(), "decorations-"));
const chrome = spawn("nice", ["-n", "10", CHROME, "--headless=new", "--hide-scrollbars", "--no-first-run",
  "--remote-debugging-port=0", `--user-data-dir=${join(work, "profile")}`, `--window-size=${SIZE},${SIZE}`, "about:blank"]);

const browserUrl = await new Promise((found, fail) => {
  let log = "";
  chrome.stderr.on("data", (chunk) => {
    log += chunk;
    const url = log.match(/ws:\/\/\S+/)?.[0];
    if (url) found(url);
  });
  chrome.on("exit", () => fail(new Error(`Chrome closed:\n${log}`)));
});
const [page] = (await (await fetch(`http://${new URL(browserUrl).host}/json`)).json()).filter((t) => t.type === "page");
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((open) => socket.addEventListener("open", open));
const waiting = new Map();
socket.addEventListener("message", ({ data }) => {
  const { id, result, error } = JSON.parse(data);
  const call = waiting.get(id);
  waiting.delete(id);
  if (error) call?.fail(new Error(error.message));
  else call?.done(result);
});
let calls = 0;
const send = (method, params = {}) => new Promise((done, fail) => {
  waiting.set(++calls, { done, fail });
  socket.send(JSON.stringify({ id: calls, method, params }));
});
const run = async (expression) => {
  const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
};

/*
 Every animation is stopped and set by hand, so a frame is exactly its moment.
 Idle loops don't fit the performance's length, so each is paced to a whole
 number of turns (or held still, if it's much longer): that's what lets the
 clip loop without a jump.
*/
const pose = (t, length) => `(async () => {
  for (const a of document.querySelector(".lab-export").getAnimations({ subtree: true })) {
    const { duration, iterations, delay, direction } = a.effect.getComputedTiming();
    a.pause();
    if (iterations !== Infinity) { a.currentTime = ${t}; continue; }
    const turn = duration * (direction.startsWith("alternate") ? 2 : 1);
    a.currentTime = Math.max(0, delay) + ${t / length} * Math.round(${length} / turn) * turn;
  }
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
})()`;

try {
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: SIZE, height: SIZE, deviceScaleFactor: 1, mobile: false });
  await send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  for (const id of process.argv.slice(2)) {
    await send("Page.navigate", { url: `${BASE}/decorations-lab?export=${id}&play=1` });
    let length = 0;
    for (let tries = 0; tries < 120 && !length; tries++) {
      await wait(500);
      length = await run(`document.querySelector('.lab-export .deco[data-phase="play"]') ? Number(document.querySelector(".lab-export").dataset.cycle) : 0`).catch(() => 0);
    }
    if (!length) throw new Error(`${id} never started playing`);
    await wait(400);
    const frames = Math.round(length / FRAME_MS);
    const args = ["-loop", "0", "-lossy", "-q", QUALITY, "-m", "5", "-d", String(Math.round(FRAME_MS))];
    for (let i = 0; i <= frames; i++) {
      await run(pose((i / frames) * length, length));
      const { data } = await send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true });
      const file = join(work, `${String(i).padStart(3, "0")}.png`);
      writeFileSync(file, Buffer.from(data, "base64"));
      if (i === frames) args.push("-d", String(REST_MS));
      args.push(file);
    }
    execFileSync("nice", ["-n", "10", "img2webp", ...args, "-o", join(OUT, `${id}.webp`)], { stdio: "ignore" });
    console.log(`${id}.webp  ${frames + 1} frames  ${Math.round(statSync(join(OUT, `${id}.webp`)).size / 1024)} KB`);
  }
} finally {
  socket.close();
  chrome.kill();
  await wait(500);
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
