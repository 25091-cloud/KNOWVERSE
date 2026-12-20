// Renders the Android launcher icons and splash screens from public/icon.svg (original artwork, no third-party logos).
// Usage: node tools/android-assets.mjs   (after `npx cap add android`; rerun whenever the icon changes)
import { chromium } from "playwright";
import { readFileSync, existsSync } from "node:fs";

const root = new URL("..", import.meta.url).pathname;
const res = `${root}android/app/src/main/res/`;
if (!existsSync(res)) throw new Error("android/ not found: run `npx cap add android` first");

const BG = "#0e1530";
const svg = readFileSync(`${root}public/icon.svg`, "utf8");
// The emblem without its rounded-square backdrop, for adaptive-icon foregrounds and the splash.
const emblem = svg.replace(/<rect[^>]*\/>/, "");
const font = readFileSync(`${root}node_modules/@fontsource/nunito/files/nunito-latin-900-normal.woff2`).toString("base64");
const uri = (s) => `data:image/svg+xml;base64,${Buffer.from(s).toString("base64")}`;

const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const SPLASH = { mdpi: [480, 320], hdpi: [800, 480], xhdpi: [1280, 720], xxhdpi: [1600, 960], xxxhdpi: [1920, 1280] };

const browser = await chromium.launch();
const page = await browser.newPage();

async function render(path, w, h, body, transparent = false) {
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(`<!doctype html><html><head><style>
    @font-face { font-family: N; src: url(data:font/woff2;base64,${font}) format("woff2"); font-weight: 900; }
    html, body { margin: 0; width: ${w}px; height: ${h}px; overflow: hidden; background: ${transparent ? "transparent" : BG}; }
    .c { width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; }
    img { display: block; }
  </style></head><body><div class="c">${body}</div></body></html>`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path, omitBackground: transparent });
}

for (const [d, k] of Object.entries(DENSITIES)) {
  const legacy = Math.round(48 * k), fg = Math.round(108 * k);
  const dir = `${res}mipmap-${d}/`;
  // Legacy square icon (pre-Android 8): the full rounded-square artwork.
  await render(`${dir}ic_launcher.png`, legacy, legacy, `<img src="${uri(svg)}" width="${legacy}" height="${legacy}">`, true);
  // Round legacy icon: navy disc with the emblem.
  await render(`${dir}ic_launcher_round.png`, legacy, legacy,
    `<div style="width:${legacy}px;height:${legacy}px;border-radius:50%;background:${BG};display:flex;align-items:center;justify-content:center">
       <img src="${uri(emblem)}" width="${Math.round(legacy * 0.86)}" height="${Math.round(legacy * 0.86)}"></div>`, true);
  // Adaptive foreground: emblem inside the 66/108 safe zone, transparent around it.
  const inner = Math.round(fg * 0.62);
  await render(`${dir}ic_launcher_foreground.png`, fg, fg, `<img src="${uri(emblem)}" width="${inner}" height="${inner}">`, true);
}

const splashBody = (w, h) => {
  const s = Math.min(w, h);
  return `<img src="${uri(emblem)}" width="${Math.round(s * 0.28)}" height="${Math.round(s * 0.28)}">
    <div style="font-family:N;font-weight:900;color:#ffcf3f;font-size:${Math.round(s * 0.085)}px;letter-spacing:${Math.round(s * 0.008)}px;margin-top:${Math.round(s * 0.03)}px;text-shadow:0 ${Math.round(s * 0.008)}px 0 #b86b00">KNOWVERSE</div>`;
};
for (const [d, [w, h]] of Object.entries(SPLASH)) {
  await render(`${res}drawable-land-${d}/splash.png`, w, h, splashBody(w, h));
  await render(`${res}drawable-port-${d}/splash.png`, h, w, splashBody(h, w));
}
await render(`${res}drawable/splash.png`, 480, 320, splashBody(480, 320));

await browser.close();
console.log("Android icons and splash screens written to android/app/src/main/res/");
