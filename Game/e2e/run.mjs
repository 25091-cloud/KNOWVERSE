// End-to-end tests: drive the real game in Chromium (WebGL via SwiftShader) with Supabase mocked.
// Usage: npm run e2e  (starts its own Vite preview server on port 4179 unless E2E_URL is set)
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createMock, defaultGenerator, SUPABASE } from "./mock.mjs";

const SHOTS = new URL("./screenshots/", import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });
let BASE = process.env.E2E_URL;
let current = null; // the env of the running test (for failure screenshots)
let server;
if (!BASE) {
  // Run Vite's own entry with node (not through npx) so that server.kill() really stops it.
  const root = new URL("..", import.meta.url).pathname;
  server = spawn(process.execPath, [`${root}node_modules/vite/bin/vite.js`, "preview", "--port", "4179", "--strictPort"], { cwd: root, stdio: "pipe" });
  let log = "";
  server.stderr.on("data", (d) => { log += d; });
  process.on("exit", () => server.kill());
  BASE = "http://localhost:4179/";
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`preview server did not start (run npm run build first)\n${log}`)), 30000);
    server.stdout.on("data", (d) => { if (String(d).includes("4179")) { clearTimeout(t); resolve(); } });
  });
}

const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const results = [];
const only = process.argv[2];

async function open({ mobile = false, mock = createMock(), offline = false, storage = null } = {}) {
  const ctx = await browser.newContext(mobile
    ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 }
    : { viewport: { width: 1280, height: 720 } });
  if (storage) await ctx.addInitScript((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, storage);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|ERR_|net::/.test(m.text())) errors.push(m.text()); });
  await page.route(`${SUPABASE}/**`, (r) => (offline ? r.abort("internetdisconnected") : mock.handle(r)));
  current = { ctx, page };
  await page.goto(`${BASE}?e2e=1`);
  await page.waitForFunction(() => window.__kv?.state().mode === "menu", null, { timeout: 120000 });
  return { ctx, page, mock, errors };
}

const state = (page) => page.evaluate(() => window.__kv.state());
const until = (page, fn, arg, timeout = 30000) => page.waitForFunction(fn, arg, { timeout });
function assert(cond, msg) { if (!cond) throw new Error(msg); }

async function enterWorld(page, hero = "zara", name = "Tester") {
  await page.click("[data-test=play]");
  await until(page, () => window.__kv.state().mode === "hero");
  await page.click(`[data-test=hero-${hero}]`);
  await page.fill("[data-test=name]", name);
  await page.click("[data-test=begin]");
  await until(page, () => window.__kv.state().mode === "play");
  const tut = await page.$("[data-test=tutorial-ok]");
  if (tut) await tut.click();
  await until(page, () => !window.__kv.state().panel);
}

/** Walks up to the objective NPC (teleport next to it), talks, and plays the quiz. */
async function playObjective(page, { correct = true } = {}) {
  const npc = await page.evaluate(() => window.__kv.objectiveNpc());
  assert(npc, "no objective NPC");
  await page.evaluate(({ x, z }) => window.__kv.teleport(x + 1.6, z + 0.6), npc);
  await page.waitForTimeout(300);
  await page.keyboard.press("KeyE");
  await page.waitForSelector("[data-test=start-mission]", { timeout: 15000 });
  await page.click("[data-test=start-mission]");
  await page.waitForSelector("[data-test=quiz]");
  for (let i = 0; i < 20; i++) {
    const idx = await page.evaluate(() => window.__kv.correctIndex());
    const choice = correct ? idx : (idx + 1) % 4;
    await page.click(`[data-test=option-${choice}]`);
    await page.click("[data-test=next]");
    if (await page.$("[data-test=results]")) break;
  }
  await page.waitForSelector("[data-test=results]");
  return npc;
}

async function finishResults(page) {
  await page.click("[data-test=results-continue]");
  await page.waitForSelector("[data-test=continue]");
  await page.click("[data-test=continue]");
}

async function test(name, fn) {
  if (only && !name.includes(only)) return;
  const started = Date.now();
  let env;
  try {
    env = await fn();
    results.push({ name, ok: true, ms: Date.now() - started });
    console.log(`✔ ${name} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
  } catch (e) {
    results.push({ name, ok: false, error: e.message });
    console.log(`✘ ${name}\n   ${e.message.split("\n").slice(0, 4).join("\n   ")}`);
    try { await current?.page?.screenshot({ path: `${SHOTS}FAIL-${name.replace(/\W+/g, "_")}.png` }); } catch { /* ignore */ }
  } finally { await (env ?? current)?.ctx?.close(); current = null; }
}

// ------------------------------------------------------------------------------------------------ tests

await test("boots to the main menu without errors, within the draw-call budget", async () => {
  const env = await open();
  const s = await state(env.page);
  assert(s.mode === "menu", "not in menu");
  assert(s.stats.calls > 0 && s.stats.calls <= 150, `draw calls ${s.stats.calls}`);
  assert(s.locked.join() === "false,true,true,true,true", `locks ${s.locked}`);
  await env.page.screenshot({ path: `${SHOTS}01-menu.png` });
  assert(env.errors.length === 0, "page errors: " + env.errors.join(" | "));
  return env;
});

await test("hero selection, name and profile sync", async () => {
  const env = await open();
  await enterWorld(env.page, "zara", "Amina");
  const s = await state(env.page);
  assert(s.hero === "zara" && s.name === "Amina", `hero ${s.hero} name ${s.name}`);
  await until(env.page, () => window.__kv.state().sync === "synced", null, 20000);
  const patch = env.mock.calls.find((c) => c.path === "/rest/v1/profiles" && c.body?.avatar === "zara");
  assert(patch && patch.body.username === "Amina", "profile PATCH not sent");
  assert(env.mock.calls.some((c) => c.path === "/auth/v1/signup"), "guest sign-in not attempted");
  await env.page.screenshot({ path: `${SHOTS}02-play.png` });
  assert(env.errors.length === 0, env.errors.join(" | "));
  return env;
});

await test("keyboard movement, jumping and terrain following", async () => {
  const env = await open();
  await enterWorld(env.page);
  const a = (await state(env.page)).player;
  await env.page.keyboard.down("KeyW");
  await env.page.waitForTimeout(1200);
  await env.page.keyboard.up("KeyW");
  const b = (await state(env.page)).player;
  assert(a.z - b.z > 1.5, `did not move forward: ${a.z} → ${b.z}`);
  await env.page.keyboard.press("Space");
  await env.page.waitForTimeout(150);
  const c = (await state(env.page)).player;
  assert(c.y > b.y + 0.2, `did not jump: ${b.y} → ${c.y}`);
  await env.page.waitForTimeout(1200);
  const d = (await state(env.page)).player;
  assert(Math.abs(d.y - b.y) < 0.6, `did not land: ${d.y} vs ${b.y}`);
  return env;
});

await test("locked barriers block the player and explain why (visiting never unlocks)", async () => {
  const env = await open();
  await enterWorld(env.page);
  // Forest centre (-66, 26), radius 24: start just outside on the road and walk inside.
  await env.page.evaluate(() => window.__kv.teleport(-40, 17));
  await env.page.evaluate(() => { const g = window.__kv.game; g.rig.yaw = Math.atan2(-40 + 66, 17 - 26); });
  await env.page.keyboard.down("KeyW");
  await env.page.waitForTimeout(2500);
  await env.page.keyboard.up("KeyW");
  const s = await state(env.page);
  const d = Math.hypot(s.player.x + 66, s.player.z - 26);
  assert(d >= 24, `entered locked forest (distance ${d.toFixed(2)})`);
  assert(s.locked[1], "forest got unlocked by visiting");
  const hint = await env.page.textContent(".hint");
  assert(/sealed/i.test(hint ?? ""), `no barrier hint: ${hint}`);
  await env.page.screenshot({ path: `${SHOTS}03-barrier.png` });
  return env;
});

await test("NPC mission: dialogue, quiz, rewards, server submission", async () => {
  const env = await open();
  await enterWorld(env.page);
  const before = await state(env.page);
  const npc = await playObjective(env.page, { correct: true });
  await env.page.screenshot({ path: `${SHOTS}04-results.png` });
  const xp = Number((await env.page.textContent("[data-test=xp-award]")).replace(/[^\d]/g, ""));
  assert(xp > 0, "no XP awarded");
  await finishResults(env.page);
  await until(env.page, () => window.__kv.state().mode === "play");
  const after = await state(env.page);
  assert(after.xp === before.xp + xp, `xp ${before.xp} + ${xp} != ${after.xp}`);
  assert(after.coins > before.coins, "no coins");
  const done = after.npcs.find((n) => Math.abs(n.x - npc.x) < 3 && Math.abs(n.z - npc.z) < 3);
  assert(done, "npc missing");
  await until(env.page, () => window.__kv.state().pendingSubmissions === 0, null, 20000);
  const sub = env.mock.calls.find((c) => c.path === "/rest/v1/rpc/submit_mission_result");
  assert(sub && Array.isArray(sub.body.p_answers) && sub.body.p_answers.every((a) => a >= 0 && a <= 3), "submission missing raw answers");
  assert(env.errors.length === 0, env.errors.join(" | "));
  return env;
});

await test("wrong answers fail the mission and offer a retry", async () => {
  const env = await open();
  await enterWorld(env.page);
  await playObjective(env.page, { correct: false });
  const title = await env.page.textContent("[data-test=results] h1");
  assert(/almost/i.test(title), `title ${title}`);
  assert(await env.page.$("text=↻ Retry"), "no retry button");
  const xp = Number((await env.page.textContent("[data-test=xp-award]")).replace(/[^\d]/g, ""));
  assert(xp === 0, `xp for 0 correct: ${xp}`);
  return env;
});

await test("completing level 1 unlocks the forest (and nothing else)", async () => {
  const env = await open();
  await enterWorld(env.page);
  for (let i = 0; i < 6; i++) {
    const s = await state(env.page);
    if (!s.locked[1]) break;
    const next = await env.page.evaluate(() => window.__kv.objectiveNpc());
    await playObjective(env.page);
    await finishResults(env.page);
    await until(env.page, () => ["play", "cinematic"].includes(window.__kv.state().mode));
    if (next.final) break;
  }
  await until(env.page, () => window.__kv.state().mode === "play", null, 20000);
  const s = await state(env.page);
  assert(s.locked.join() === "false,false,true,true,true", `locks after level 1: ${s.locked}`);
  await env.page.evaluate(() => window.__kv.teleport(-46, 20));
  await env.page.waitForTimeout(400);
  await env.page.screenshot({ path: `${SHOTS}05-forest-open.png` });
  // Walk into the forest now.
  await env.page.evaluate(() => { const g = window.__kv.game; g.rig.yaw = Math.atan2(-46 + 66, 20 - 26); });
  await env.page.keyboard.down("KeyW"); await env.page.waitForTimeout(2200); await env.page.keyboard.up("KeyW");
  const p = (await state(env.page)).player;
  assert(Math.hypot(p.x + 66, p.z - 26) < 24, "could not enter the unlocked forest");
  assert(env.errors.length === 0, env.errors.join(" | "));
  return env;
});

await test("full adventure: every level in order, all regions open, trophy appears", async () => {
  const env = await open();
  await enterWorld(env.page, "leo", "Finisher");
  const expected = ["false,false,true,true,true", "false,false,false,true,true", "false,false,false,false,true", "false,false,false,false,false"];
  let finals = 0;
  for (let i = 0; i < 20 && finals < 5; i++) {
    const next = await env.page.evaluate(() => window.__kv.objectiveNpc());
    assert(next, `no objective after ${finals} finals`);
    await playObjective(env.page);
    await finishResults(env.page);
    await until(env.page, () => window.__kv.state().mode === "play", null, 20000);
    if (next.final) {
      finals++;
      const s = await state(env.page);
      if (finals <= 4) assert(s.locked.join() === expected[finals - 1], `locks after level ${finals}: ${s.locked}`);
    }
  }
  const s = await state(env.page);
  assert(finals === 5, `only ${finals} finals played`);
  assert(s.complete && s.trophy, "adventure not complete or trophy hidden");
  assert(s.locked.every((l) => !l), `still locked: ${s.locked}`);
  assert(s.npcs.every((n) => n.marker !== "mission" && n.marker !== "final"), "an NPC still offers a quest");
  assert(s.achievements.length >= 3, `achievements: ${s.achievements}`);
  const submitted = new Set(env.mock.calls.filter((c) => c.path === "/rest/v1/rpc/submit_mission_result").map((c) => c.body?.p_attempt_id)).size;
  assert(submitted === 15, `server submissions: ${submitted}`);
  await env.page.evaluate(() => window.__kv.teleport(4, -62));
  await env.page.waitForTimeout(500);
  await env.page.screenshot({ path: `${SHOTS}07-temple-complete.png` });
  assert(env.errors.length === 0, env.errors.join(" | "));
  return env;
});

await test("treasure chest gives coins once and queues a server claim", async () => {
  const env = await open();
  await enterWorld(env.page);
  const before = (await state(env.page)).coins;
  await env.page.evaluate(() => window.__kv.teleport(-14, 13.6));
  await env.page.waitForTimeout(300);
  await env.page.keyboard.press("KeyE");
  await env.page.waitForTimeout(400);
  const after = (await state(env.page)).coins;
  assert(after === before + 20, `coins ${before} → ${after}`);
  await env.page.keyboard.press("KeyE");
  await env.page.waitForTimeout(300);
  assert((await state(env.page)).coins === after, "chest opened twice");
  await until(env.page, () => true);
  await env.page.waitForTimeout(1500);
  assert(env.mock.calls.some((c) => c.path === "/rest/v1/rpc/claim_reward" && c.body?.p_reward_key === "chest:village"), "claim not sent");
  return env;
});

await test("touch controls: joystick moves the hero on a phone screen", async () => {
  const env = await open({ mobile: true });
  await env.page.tap("[data-test=play]");
  await until(env.page, () => window.__kv.state().mode === "hero");
  await env.page.tap("[data-test=hero-kenji]");
  await env.page.tap("[data-test=begin]");
  await until(env.page, () => window.__kv.state().mode === "play");
  const tut = await env.page.$("[data-test=tutorial-ok]");
  if (tut) await tut.tap();
  const a = (await state(env.page)).player;
  const cdp = await env.ctx.newCDPSession(env.page);
  const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
  await touch("touchStart", 150, 280);
  for (let i = 1; i <= 6; i++) { await touch("touchMove", 150, 280 - i * 12); await env.page.waitForTimeout(30); }
  await env.page.waitForTimeout(1300);
  await touch("touchEnd");
  const b = (await state(env.page)).player;
  assert(Math.hypot(b.x - a.x, b.z - a.z) > 1.5, `joystick did not move the player (${a.x},${a.z}) → (${b.x},${b.z})`);
  const touchVisible = await env.page.$eval(".touch", (e) => !e.classList.contains("hidden"));
  assert(touchVisible, "touch controls hidden");
  await env.page.screenshot({ path: `${SHOTS}06-mobile.png` });
  assert(env.errors.length === 0, env.errors.join(" | "));
  return env;
});

await test("AI creator: generates (with one transient failure), previews and activates", async () => {
  const mock = createMock({ generator: defaultGenerator(true) });
  const env = await open({ mock });
  await env.page.click("text=Create with AI");
  await env.page.fill("[data-test=subject]", "Volcanoes");
  await env.page.click("[data-test=generate]");
  await env.page.waitForSelector("[data-test=start-adventure]", { timeout: 40000 });
  await env.page.screenshot({ path: `${SHOTS}07-preview.png` });
  const levelCalls = mock.calls.filter((c) => c.body?.action === "level").length;
  assert(levelCalls >= 3, `retry not performed (${levelCalls} level calls)`);
  await env.page.click("[data-test=start-adventure]");
  await until(env.page, () => window.__kv.state().adventure === "11111111-2222-4333-8444-555555555555", null, 30000);
  const s = await state(env.page);
  assert(s.library.length === 2, "not stored in library");
  const start = mock.calls.find((c) => c.body?.action === "start");
  assert(start.body.request.subject === "Volcanoes", "request not sent");
  assert(env.errors.length === 0, env.errors.join(" | "));
  return env;
});

await test("AI creator: non-retryable errors are explained", async () => {
  const mock = createMock({ generator: (_b, json) => json(403, { error: { code: "rate_limited", message: "limit", retryable: false } }) });
  const env = await open({ mock });
  await env.page.click("text=Create with AI");
  await env.page.fill("[data-test=subject]", "Chemistry");
  await env.page.click("[data-test=generate]");
  await env.page.waitForSelector("[data-test=gen-error]:not(.hidden)", { timeout: 20000 });
  const msg = await env.page.textContent("[data-test=gen-error]");
  assert(/limit/i.test(msg), msg);
  assert(!(await env.page.$("[data-test=retry]")), "retry offered for a permanent error");
  return env;
});

await test("panels: map, profile, adventures, settings (quality change)", async () => {
  const env = await open();
  await enterWorld(env.page);
  for (const key of ["KeyM", "KeyP", "KeyL"]) {
    await env.page.keyboard.press(key);
    await until(env.page, () => window.__kv.state().panel);
    await env.page.screenshot({ path: `${SHOTS}08-panel-${key}.png` });
    await env.page.keyboard.press("Escape");
    await until(env.page, () => !window.__kv.state().panel);
  }
  await env.page.keyboard.press("Escape");
  await env.page.click("text=Settings");
  await env.page.selectOption("[data-test=quality]", "medium");
  await env.page.waitForTimeout(800);
  assert((await state(env.page)).stats.tier === "medium", "quality not applied");
  await env.page.screenshot({ path: `${SHOTS}09-settings.png` });
  assert(env.errors.length === 0, env.errors.join(" | "));
  return env;
});

await test("offline: plays without a connection and keeps results queued", async () => {
  const env = await open({ offline: true });
  await enterWorld(env.page);
  await playObjective(env.page);
  await finishResults(env.page);
  await env.page.waitForTimeout(1000);
  const s = await state(env.page);
  assert(s.pendingSubmissions === 1, `pending ${s.pendingSubmissions}`);
  assert(s.xp > 0, "no local progress offline");
  return env;
});

await test("progress persists across reloads", async () => {
  const env = await open();
  await enterWorld(env.page, "leo", "Saved");
  await playObjective(env.page);
  await finishResults(env.page);
  const xp = (await state(env.page)).xp;
  await env.page.reload();
  await env.page.waitForFunction(() => window.__kv?.state().mode === "menu", null, { timeout: 120000 });
  const s = await state(env.page);
  assert(s.xp === xp && s.hero === "leo" && s.name === "Saved", `after reload xp ${s.xp}/${xp} hero ${s.hero}`);
  await env.page.click("[data-test=play]");
  await until(env.page, () => window.__kv.state().mode === "play");
  return env;
});

await browser.close();
server?.kill();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed${failed.length ? `, ${failed.length} failed` : ""}`);
process.exit(failed.length ? 1 : 0);
