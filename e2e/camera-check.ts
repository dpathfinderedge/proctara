import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { chromium, firefox, webkit, expect } from "@playwright/test";
import process from "node:process";

const engine = process.argv[2] ?? "chromium";
const physical = process.argv[3] === "--physical";
if (!["chrome", "msedge", "chromium", "firefox", "webkit"].includes(engine))
  throw Error("Choose chrome, msedge, chromium, firefox or webkit");
const browserType =
  engine === "firefox" ? firefox : engine === "webkit" ? webkit : chromium;
const camera = stripTypeScriptTypes(
  await readFile(
    new URL("../apps/web/components/learner/camera.ts", import.meta.url),
    "utf8",
  ),
);
const browser = await browserType.launch({
  headless: !physical,
  timeout: 300000,
  ...(engine === "chrome" || engine === "msedge" ? { channel: engine } : {}),
});
try {
  const page = await browser.newPage({ serviceWorkers: "block" });
  // Serve just this document and the production camera module in memory.
  // No browser permissions are pre-granted. Never take screenshots or traces.
  const origin = "http://127.0.0.1:4178";
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url === origin + "/camera.js")
      return route.fulfill({ contentType: "text/javascript", body: camera });
    if (url !== origin + "/") return route.abort();
    return route.fulfill({
      contentType: "text/html",
      headers: {
        "Permissions-Policy": "microphone=(), camera=(self)",
        "Content-Security-Policy":
          "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'",
      },
      body: `<!doctype html><html lang="en"><meta charset="utf-8"><title>Proctara · Camera check</title>
      <style>video{position:fixed;top:0;left:0;pointer-events:none;width:1px;height:1px;opacity:0}body{font:18px/1.55 system-ui;max-width:34rem;margin:12vh auto;padding:1rem;color:#182139}button{background:#4338ca;color:white;padding:.8rem 1.2rem;border:0;border-radius:.6rem;font:inherit}button:disabled{background:#475569}output{display:block;margin-top:1rem}</style>
      <main><strong>Proctara</strong><h1>Local camera check</h1>
      <p>${physical ? "Point your camera at a blank wall. Allow video when prompted. This checks one still in memory, then stops the camera." : "Synthetic video only."}</p>
      <p>No audio, uploads, saved images or account access. Close this window to cancel.</p>
      <button disabled>Check camera</button> <button id="stop" hidden>Stop</button>
      <output aria-live="polite">Preparing check…</output></main>
      <script type="module">
      import {ExamCamera} from "/camera.js";
      const camera=new ExamCamera(), button=document.querySelector("button"), stop=document.querySelector("#stop"), result=document.querySelector("output");
      let pending=false;
      stop.onclick=()=>camera.stop();
      window.addEventListener("pagehide",()=>camera.stop());
      document.addEventListener("visibilitychange",()=>{if(document.hidden)camera.stop()});
      button.onclick=async()=>{
        if(pending || document.hidden)return;
        pending=true; button.disabled=true;stop.hidden=false;result.textContent="Checking video…";
        const trackBefore = camera.track;
        try{
          setTimeout(() => {
            const video = camera.video;
            if (video) console.log("Synthetic playback", video.readyState, video.paused, video.videoWidth, video.error?.code);
          }, 5000);
          await camera.open();
          const track=camera.track;
          if(trackBefore || !track || track.kind!=="video" || !camera.available())throw Error("No live video");
          const image=await camera.still();
          if(!camera.available() || !image.size || image.type!=="image/jpeg")throw Error("Still unavailable");
          camera.stop();
          if(document.querySelector('video'))throw Error('Camera element left attached');
          if(track.readyState!=="ended" || camera.available())throw Error("Track did not stop");
          result.textContent="Passed. Video stopped.";
        }catch(error){result.textContent=error.message}
        finally{camera.stop();button.disabled=false;stop.hidden=true;pending=false}
      };
      result.textContent="Ready";button.disabled=false;
      </script></html>`,
    });
  });
  if (!physical) {
    page.on("console", (event) => {
      if (event.text().startsWith("Synthetic ")) console.log(event.text());
    });
    await page.addInitScript(() => {
      // Synthetic input only. Do not fall back to a physical device.
      const devices = {
        async getUserMedia(constraints: MediaStreamConstraints) {
          if (constraints.audio !== false || constraints.video !== true)
            throw Error("Unexpected media request");
          const canvas = document.createElement("canvas");
          canvas.width = 800;
          canvas.height = 600;
          const ctx = canvas.getContext("2d");
          if (!ctx) throw Error("Canvas unavailable");
          // Keep a visible, changing source for engines that capture on paint.
          canvas.style.width = "160px";
          document.body.append(canvas);
          ctx.fillStyle = "#4338ca";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          const stream = canvas.captureStream(10);
          let frame = 0;
          const timer = setInterval(() => {
            if (!stream.active) {
              canvas.remove();
              clearInterval(timer);
              return;
            }
            ctx.fillStyle = "#4338ca";
            ctx.fillRect(0, 0, 800, 600);
            ctx.fillStyle = "#ffffff";
            ctx.fillRect((frame++ * 12) % 760, 100, 40, 40);
          }, 80);
          setTimeout(() => {
            if (stream.active) {
              const track = stream.getVideoTracks()[0];
              console.log(
                "Synthetic input",
                track?.readyState,
                track?.muted,
                frame,
              );
            }
          }, 5000);
          return stream;
        },
      };
      Object.defineProperty(navigator, "mediaDevices", { value: devices });
    });
  }
  await page.goto(origin, { timeout: 180000, waitUntil: "domcontentloaded" });
  const result = page.locator("output");
  await expect(result).toHaveText("Ready", { timeout: 60000 });
  console.log(engine, "ready");
  if (physical) {
    await expect(result).toHaveText("Passed. Video stopped.", {
      timeout: 180000,
    });
    await page.waitForTimeout(1800);
  } else {
    const button = page.getByRole("button", { name: "Check camera" });
    for (let run = 0; run < 2; run++) {
      await button.click();
      await expect(result).toHaveText("Passed. Video stopped.", {
        timeout: 25000,
      });
    }
  }
  console.log(
    engine,
    browser.version(),
    physical ? "physical" : "synthetic",
    "camera check passed",
  );
} finally {
  await browser.close();
}
