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
  await page.routeWebSocket((u) => u.href.startsWith(SUPABASE.replace("https:", "wss:")), (ws) => (offline ? ws.close() : mock.handleSocket(ws)));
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
    await answerCurrent(page, correct);
    await page.click("[data-test=next]");
    if (await page.$("[data-test=results]")) break;
  }
  await page.waitForSelector("[data-test=results]");
  return npc;
}

/** Answers the current question (any kind) right or wrong and waits for the feedback. */
async function answerCurrent(page, correct = true) {
  const q = await page.evaluate(() => window.__kv.state().question);
  assert(q && q.state === "awaitingAnswer", `no question waiting: ${JSON.stringify(q)}`);
  if (q.kind === "mcq") {
    const idx = await page.evaluate(() => window.__kv.correctIndex());
    await page.click(`[data-test=option-${correct ? idx : (idx + 1) % 4}]`);
  } else {
    const values = await page.evaluate(() => window.__kv.typedAnswer());
    for (let i = 0; i < values.length; i++) await page.fill(`[data-test=blank-${i}]`, correct ? values[i] : "zzz wrong");
    await page.click("[data-test=check]");
  }
  await page.waitForSelector("[data-test=feedback]");
  return q;
}

/** Talks to the objective NPC and starts its mission (without answering). */
async function startObjective(page) {
  const npc = await page.evaluate(() => window.__kv.objectiveNpc());
  assert(npc, "no objective NPC");
  await page.evaluate(({ x, z }) => window.__kv.teleport(x + 1.6, z + 0.6), npc);
  await page.waitForTimeout(300);
  await page.keyboard.press("KeyE");
  await page.waitForSelector("[data-test=start-mission]", { timeout: 15000 });
  await page.click("[data-test=start-mission]");
  await page.waitForSelector("[data-test=quiz]");
  return npc;
}

/** From the world: pause menu → AI creator → subject (+ mode clicks) → generate → start the adventure. */
async function createAndStart(page, subject, clicks = []) {
  await page.keyboard.press("Escape");
  await page.click("text=Create with AI");
  await page.fill("[data-test=subject]", subject);
  for (const c of clicks) await page.click(`[data-test=${c}]`);
  await page.click("[data-test=generate]");
  await page.waitForSelector("[data-test=start-adventure]", { timeout: 40000 });
  await page.click("[data-test=start-adventure]");
  await until(page, () => window.__kv.state().mode === "play" && !window.__kv.state().panel);
}

async function finishResults(page) {
  await page.click("[data-test=results-continue]");
  // After a mission started at an NPC, the NPC thanks you; a resumed mission returns straight to the world.
  await until(page, () => !!document.querySelector("[data-test=continue]") || window.__kv.state().mode === "play");
  if (await page.$("[data-test=continue]")) await page.click("[data-test=continue]");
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

await test("creator: learning modes follow the subject (programming vs language), single and multi select", async () => {
  const env = await open();
  const { page } = env;
  await page.click("text=Create with AI");
  await page.click("[data-test=pick-Python]");
  assert(/programming language · Python/.test(await page.textContent("[data-test=detected]")), "Python not detected");
  assert(/practice/i.test(await page.textContent("[data-test=modes]")), "no 'What do you want to practice?'");
  for (const m of ["mcq", "code", "both"]) assert(await page.isVisible(`[data-test=mode-${m}]`), `missing ${m}`);
  assert(!(await page.$("[data-test=mode-speaking]")), "language skills shown for a programming language");
  assert(await page.getAttribute("[data-test=mode-both]", "aria-pressed") === "true", "Both not selected by default");
  await page.click("[data-test=mode-code]");
  assert(await page.getAttribute("[data-test=mode-code]", "aria-pressed") === "true", "single choice failed");
  assert(await page.getAttribute("[data-test=mode-mcq]", "aria-pressed") === "false", "programming choice is not single");
  await page.screenshot({ path: `${SHOTS}10-creator-programming.png` });
  await page.fill("[data-test=subject]", "Learn French");
  assert(/language · French/.test(await page.textContent("[data-test=detected]")), "French not detected");
  assert(/learn/i.test(await page.textContent("[data-test=modes] h2")), "no 'What do you want to learn?'");
  for (const m of ["writing", "speaking", "reading", "listening", "grammar", "vocabulary", "all"]) assert(await page.isVisible(`[data-test=mode-${m}]`), `missing ${m}`);
  assert(!(await page.$("[data-test=mode-code]")), "programming modes shown for a natural language");
  await page.click("[data-test=mode-all]"); // all → none
  await page.click("[data-test=generate]");
  assert(/at least one skill/i.test(await page.textContent("[data-test=creator-error]")), "empty selection accepted");
  await page.click("[data-test=mode-speaking]");
  await page.click("[data-test=mode-listening]");
  await page.screenshot({ path: `${SHOTS}11-creator-language.png` });
  await page.fill("[data-test=subject]", "The Solar System");
  assert(await page.isHidden("[data-test=modes]"), "modes shown for a general topic");
  await page.click("[data-test=cat-language]"); // manual override
  assert(await page.isVisible("[data-test=mode-grammar]"), "manual category did not show modes");
  await page.fill("[data-test=subject]", "French");
  await page.click("[data-test=generate]");
  await page.waitForSelector("[data-test=start-adventure]", { timeout: 40000 });
  const start = env.mock.calls.find((c) => c.body?.action === "start").body.request;
  assert(start.category === "language" && start.targetLanguage === "French", `request ${JSON.stringify(start)}`);
  assert(start.modes.join() === "writing,speaking,reading,listening,grammar,vocabulary", `modes ${start.modes}`);
  assert(env.errors.length === 0, env.errors.join(" | "));
  return env;
});

await test("creator on a phone: chips, category and mode cards fit the screen", async () => {
  const env = await open({ mobile: true });
  await env.page.tap("text=Create with AI");
  await env.page.tap("[data-test=pick-Spanish]");
  const overflow = await env.page.evaluate(() => { const p = document.querySelector(".panel"); return p.scrollWidth - p.clientWidth; });
  assert(overflow <= 1, `creator overflows horizontally by ${overflow}px`);
  await env.page.screenshot({ path: `${SHOTS}12-creator-mobile.png` });
  return env;
});

await test("programming adventure: MCQ with code and Complete the Code, typed answers graded and submitted", async () => {
  const env = await open();
  const { page } = env;
  await enterWorld(page);
  await createAndStart(page, "Python", ["mode-both"]);
  assert((await state(page)).adventure === "22222222-3333-4444-8555-666666666666", "Python adventure not active");
  await startObjective(page);
  const kinds = [];
  let wrongShown = false;
  for (let i = 0; i < 10; i++) {
    const q = await page.evaluate(() => window.__kv.state().question);
    kinds.push(q.kind);
    assert(["mcq", "code_completion"].includes(q.kind), `non-programming exercise ${q.kind}`);
    if (q.kind === "code_completion") {
      assert(await page.isVisible("pre.code.template input.blank"), "code blanks not inside the code block");
      if (!wrongShown) {
        await page.click("[data-test=check]");
        assert(await page.isVisible("[data-test=typed-hint]"), "empty answer accepted");
        await answerCurrent(page, false);
        assert(/Correct answer/.test(await page.textContent("[data-test=feedback]")), "expected answer not shown");
        await page.screenshot({ path: `${SHOTS}13-code-feedback.png` });
        wrongShown = true;
      } else await answerCurrent(page, true);
    } else await answerCurrent(page, true);
    await page.click("[data-test=next]");
    if (await page.$("[data-test=results]")) break;
  }
  assert(kinds.includes("mcq") && kinds.includes("code_completion"), `kinds ${kinds}`);
  const score = await page.textContent("[data-test=results] .score");
  assert(score.trim() === `${kinds.length - 1} / ${kinds.length}`, `score ${score} for ${kinds.length} questions with one wrong`);
  await finishResults(page);
  await until(page, () => window.__kv.state().pendingSubmissions === 0, null, 20000);
  const sub = env.mock.calls.find((c) => c.path === "/rest/v1/rpc/submit_mission_result");
  assert(Array.isArray(sub.body.p_text_answers) && sub.body.p_text_answers.some((t) => Array.isArray(t)), "typed answers not submitted");
  assert(sub.body.p_answers.every((a) => a >= 0), "answers missing");
  assert((await state(page)).history > 0, "question history not recorded");
  assert(env.errors.length === 0, env.errors.join(" | "));
  return env;
});

await test("language adventure: reading passage, listening transcript, gap fill and speaking (typed fallback)", async () => {
  const env = await open();
  const { page } = env;
  await enterWorld(page);
  await createAndStart(page, "French");
  const seen = new Set();
  for (let m = 0; m < 2; m++) {
    await startObjective(page);
    for (let i = 0; i < 10; i++) {
      const q = await page.evaluate(() => window.__kv.state().question);
      seen.add(q.skill);
      assert(q.kind !== "code_completion", "code exercise in a language adventure");
      if (q.skill === "reading") assert(await page.isVisible(".passage"), "no reading passage");
      if (q.skill === "listening") assert(await page.isHidden(".transcript") || await page.isVisible(".audio-card .muted:not(.hidden)"), "transcript shown before answering");
      if (q.kind === "speaking") { assert(await page.isVisible("[data-test=mic]"), "no mic button"); await page.screenshot({ path: `${SHOTS}14-speaking.png` }); }
      await answerCurrent(page, true);
      if (q.skill === "listening") assert(await page.isVisible(".transcript"), "transcript not revealed after answering");
      await page.click("[data-test=next]");
      if (await page.$("[data-test=results]")) break;
    }
    const score = (await page.textContent("[data-test=results] .score")).trim();
    assert(/^(\d+) \/ \1$/.test(score), `not all correct: ${score}`);
    await finishResults(page);
    await until(page, () => window.__kv.state().mode === "play");
  }
  for (const s of ["reading", "listening", "grammar", "speaking", "vocabulary", "writing"]) assert(seen.has(s), `skill ${s} not played (${[...seen]})`);
  assert(env.errors.length === 0, env.errors.join(" | "));
  return env;
});

await test("mission pause: resume, save & leave, continue from the tracker, cancel needs confirmation", async () => {
  const env = await open();
  const { page } = env;
  await enterWorld(page);
  const xp0 = (await state(page)).xp;
  await startObjective(page);
  await answerCurrent(page, true);
  await page.click("[data-test=next]");
  await page.keyboard.press("Escape");
  await page.waitForSelector("[data-test=resume-mission]");
  await page.screenshot({ path: `${SHOTS}15-mission-paused.png` });
  await page.click("[data-test=resume-mission]");
  assert((await state(page)).question.index === 1, "resume lost the question");
  await page.click("[data-test=pause-mission]");
  await page.click("[data-test=save-leave]");
  await until(page, () => window.__kv.state().mode === "play");
  let s = await state(page);
  assert(s.activeMission && s.activeMission.index === 1, `not saved: ${JSON.stringify(s.activeMission)}`);
  assert(s.xp === xp0, "XP given for an unfinished mission");
  await page.waitForSelector("[data-test=hud-resume]:not(.hidden)");
  await page.click("[data-test=hud-resume]");
  await page.waitForSelector("[data-test=quiz]");
  assert(/^2\/4$/.test(await page.textContent("[data-test=q-count]")), "did not continue at question 2");
  await page.keyboard.press("Escape");
  await page.click("[data-test=cancel-mission]");
  await page.click("[data-test=confirm-cancel]"); // "Keep playing"
  assert(await page.isVisible("[data-test=resume-mission]"), "keep playing did not return to the pause menu");
  await page.click("[data-test=cancel-mission]");
  await page.click("[data-test=confirm-ok]");
  // Resumed from the tracker (no NPC conversation open): back to the world.
  await until(page, () => window.__kv.state().mode === "play" && !window.__kv.state().panel);
  s = await state(page);
  assert(!s.activeMission && s.xp === xp0, `after cancel: ${JSON.stringify(s.activeMission)} xp ${s.xp}`);
  await page.waitForTimeout(300);
  assert(await page.isHidden("[data-test=hud-resume]"), "tracker still offers a cancelled mission");
  // Started at an NPC: cancelling returns to that NPC's mission offer.
  await startObjective(page);
  await page.keyboard.press("Escape");
  await page.click("[data-test=cancel-mission]");
  await page.click("[data-test=confirm-ok]");
  await page.waitForSelector("[data-test=dialogue]");
  s = await state(page);
  assert(s.mode === "dialogue" && !s.activeMission && s.xp === xp0, `after NPC cancel: ${s.mode} ${JSON.stringify(s.activeMission)} xp ${s.xp}`);
  assert(await page.isVisible("text=Start mission"), "mission offer not shown again");
  await page.click("text=Not now");
  await until(page, () => window.__kv.state().mode === "play");
  assert(env.errors.length === 0, env.errors.join(" | "));
  return env;
});

await test("closing and reopening the game resumes the mission exactly (also with feedback open)", async () => {
  const env = await open();
  const { page } = env;
  await enterWorld(page);
  await startObjective(page);
  await answerCurrent(page, true);         // q1 correct, feedback open, game closed now
  await page.reload();
  await page.waitForFunction(() => window.__kv?.state().mode === "menu", null, { timeout: 120000 });
  assert(/question 1 of 4/.test(await page.textContent("[data-test=menu-resume]")), "menu does not offer Continue mission");
  await page.screenshot({ path: `${SHOTS}16-menu-continue.png` });
  await page.click("[data-test=menu-resume]");
  await page.waitForSelector("[data-test=feedback]");
  let s = await state(page);
  assert(s.mode === "quiz" && s.question.index === 0 && s.question.state === "showingFeedback", `resume state ${JSON.stringify(s.question)}`);
  await page.click("[data-test=next]");
  await answerCurrent(page, false);        // q2 wrong
  await page.click("[data-test=next]");    // q3 waiting
  await page.reload();
  await page.waitForFunction(() => window.__kv?.state().mode === "menu", null, { timeout: 120000 });
  await page.click("[data-test=menu-resume]");
  await page.waitForSelector("[data-test=quiz]");
  s = await state(page);
  assert(s.question.index === 2 && s.question.state === "awaitingAnswer", `second resume ${JSON.stringify(s.question)}`);
  await answerCurrent(page, true);
  await page.click("[data-test=next]");
  await answerCurrent(page, true);
  await page.click("[data-test=next]");
  await page.waitForSelector("[data-test=results]");
  const score = (await page.textContent("[data-test=results] .score")).trim();
  assert(score === "3 / 4", `score after two reloads (q2 wrong): ${score}`);
  await finishResults(page);
  s = await state(page);
  assert(!s.activeMission, "finished mission still saved");
  assert(env.errors.length === 0, env.errors.join(" | "));
  return env;
});

await test("starting another mission while one is saved asks first (never overwrites silently)", async () => {
  const env = await open();
  const { page } = env;
  await enterWorld(page);
  const first = await startObjective(page);
  await answerCurrent(page, true);
  await page.keyboard.press("Escape");
  await page.click("[data-test=save-leave]");
  await until(page, () => window.__kv.state().mode === "play");
  const other = (await state(page)).npcs.find((n) => n.marker === "mission" && Math.hypot(n.x - first.x, n.z - first.z) > 3);
  assert(other, "no second mission available");
  await page.evaluate(({ x, z }) => window.__kv.teleport(x + 1.6, z + 0.6), other);
  await page.waitForTimeout(300);
  await page.keyboard.press("KeyE");
  await page.click("[data-test=start-mission]");
  await page.waitForSelector("[data-test=conflict-continue]");
  await page.click("[data-test=conflict-cancel]");
  assert((await state(page)).activeMission, "saved mission lost by Not now");
  await page.click("[data-test=start-mission]");
  await page.click("[data-test=conflict-continue]");
  await page.waitForSelector("[data-test=feedback]"); // back on the saved question, feedback open
  assert((await state(page)).activeMission.index === 0, "continued the wrong mission");
  assert(env.errors.length === 0, env.errors.join(" | "));
  return env;
});

await test("after a mission, Space jumps and Esc opens the pause menu (no stale quiz keys)", async () => {
  const env = await open();
  const { page } = env;
  await enterWorld(page);
  await playObjective(page);
  await finishResults(page);
  await until(page, () => window.__kv.state().mode === "play");
  await page.evaluate(() => window.__kv.teleport(0, 20));
  await page.waitForTimeout(600);
  const y0 = (await state(page)).player.y;
  await page.keyboard.press("Space");
  await page.waitForTimeout(150);
  assert((await state(page)).player.y > y0 + 0.2, "Space did not jump after a mission");
  await page.keyboard.press("Escape");
  await page.waitForSelector("text=Paused");
  return env;
});

await test("New Game: guest must confirm the loss; resets to hero select and keeps settings", async () => {
  const env = await open();
  const { page } = env;
  await enterWorld(page, "leo", "Old");
  await playObjective(page);
  await finishResults(page);
  await page.evaluate(() => window.__kv.game.applySettings({ music: 0.2 }));
  await page.keyboard.press("Escape");
  await page.click("text=Main menu");
  await page.click("[data-test=new-game]");
  assert(await page.isDisabled("[data-test=newgame-confirm]"), "guest can start over without confirming");
  await page.screenshot({ path: `${SHOTS}17-new-game.png` });
  await page.click("text=Keep my game");
  assert((await state(page)).xp > 0, "Keep my game lost progress");
  await page.click("[data-test=new-game]");
  await page.check("[data-test=newgame-agree]");
  await Promise.all([page.waitForNavigation(), page.click("[data-test=newgame-confirm]")]);
  await page.waitForFunction(() => window.__kv?.state().mode === "menu", null, { timeout: 120000 });
  const s = await state(page);
  assert(s.xp === 0 && s.hero === "" && !s.activeMission, `not reset: xp ${s.xp} hero ${s.hero}`);
  assert(await page.evaluate(() => window.__kv.game.save.settings.music) === 0.2, "settings not kept");
  assert(/Play/.test(await page.textContent("[data-test=play]")), "menu still offers Continue");
  await page.click("[data-test=play]");
  await until(page, () => window.__kv.state().mode === "hero");
  return env;
});

await test("Settings → Reset local data really clears progress (no auto-save write-back)", async () => {
  const env = await open({ offline: true });
  const { page } = env;
  await enterWorld(page);
  await playObjective(page);
  await finishResults(page);
  await page.keyboard.press("Escape");
  await page.click("text=Settings");
  await page.click("text=Reset local data");
  await Promise.all([page.waitForNavigation(), page.click("[data-test=confirm-ok]")]);
  await page.waitForFunction(() => window.__kv?.state().mode === "menu", null, { timeout: 120000 });
  const s = await state(page);
  assert(s.xp === 0 && s.hero === "", `reset undone by auto-save: xp ${s.xp}`);
  return env;
});

await browser.close();
// Wait until the preview server has really stopped, so a following run can take the port and Vite's lock.
if (server && server.exitCode === null) await new Promise((r) => { server.once("exit", r); server.kill(); setTimeout(r, 5000); });
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed${failed.length ? `, ${failed.length} failed` : ""}`);
process.exit(failed.length ? 1 : 0);
