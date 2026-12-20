// Live smoke test: the real game against the real Supabase project (no mocks).
// It creates one guest account, plays one mission (scored by the server), checks cloud sync, and with --ai
// also generates a small AI adventure through the deployed Edge Function (this uses AI quota).
// Usage: npm run build && node e2e/live.mjs [--ai]
import { chromium } from "playwright";
import { spawn } from "node:child_process";

const withAi = process.argv.includes("--ai");
const root = new URL("..", import.meta.url).pathname;
const server = spawn(process.execPath, [`${root}node_modules/vite/bin/vite.js`, "preview", "--port", "4180", "--strictPort"], { cwd: root, stdio: "pipe" });
process.on("exit", () => server.kill());
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error("preview server did not start (run npm run build first)")), 30000);
  server.stdout.on("data", (d) => { if (String(d).includes("4180")) { clearTimeout(t); resolve(); } });
});

const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
const state = () => page.evaluate(() => window.__kv.state());
const until = (fn, arg, timeout = 30000) => page.waitForFunction(fn, arg, { timeout, polling: 200 });
const step = (s) => console.log(`• ${s}`);
let failed = false;
const check = (ok, msg) => { console.log(`${ok ? "✔" : "✘"} ${msg}`); if (!ok) failed = true; };

try {
  await page.goto("http://localhost:4180/?e2e=1");
  await until(() => window.__kv?.state().mode === "menu", null, 60000);
  await until(() => window.__kv.state().signedIn && window.__kv.state().sync === "synced", null, 30000);
  const userId = await page.evaluate(() => window.__kv.game.auth.userId);
  check(!!userId, `guest sign-in on the live project (user ${userId})`);

  step("entering the world and playing the first mission");
  await page.click("[data-test=play]");
  await until(() => window.__kv.state().mode === "hero");
  await page.click("[data-test=hero-aria]");
  await page.fill("[data-test=name]", "LiveTest");
  await page.click("[data-test=begin]");
  await until(() => window.__kv.state().mode === "play");
  const tut = await page.$("[data-test=tutorial-ok]");
  if (tut) await tut.click();
  const npc = await page.evaluate(() => window.__kv.objectiveNpc());
  await page.evaluate(({ x, z }) => window.__kv.teleport(x + 1.6, z + 0.6), npc);
  await page.waitForTimeout(300);
  await page.keyboard.press("KeyE");
  await page.click("[data-test=start-mission]", { timeout: 15000 });
  for (let i = 0; i < 20 && !(await page.$("[data-test=results]")); i++) {
    const idx = await page.evaluate(() => window.__kv.correctIndex());
    await page.click(`[data-test=option-${idx}]`);
    await page.click("[data-test=next]");
  }
  await page.click("[data-test=results-continue]");
  await page.click("[data-test=continue]");
  await until(() => window.__kv.state().pendingSubmissions === 0 && window.__kv.state().sync === "synced", null, 30000);
  const local = await state();
  check(local.xp > 0, `mission completed locally: ${local.xp} XP, ${local.coins} coins`);

  // Ask the server directly what it recorded for this player.
  const server = await page.evaluate(async () => {
    const sb = window.__kv.game.auth.client;
    const { data, error } = await sb.rpc("get_my_state");
    return { error: error?.message, xp: data?.profile?.total_xp, coins: data?.profile?.coins, name: data?.profile?.username, progress: data?.progress?.length };
  });
  check(!server.error, `get_my_state answered${server.error ? `: ${server.error}` : ""}`);
  check(server.xp === local.xp && server.coins === local.coins, `server totals match: ${server.xp} XP, ${server.coins} coins (local ${local.xp}/${local.coins})`);
  check(server.progress === 1, `server recorded ${server.progress} mission`);
  check(server.name === "LiveTest", `profile name synced: ${server.name}`);

  if (withAi) {
    step("generating a small AI adventure through the deployed Edge Function (30–120 s)");
    const t0 = Date.now();
    const gen = await page.evaluate(async () => {
      const g = window.__kv.game;
      const req = { subject: "The water cycle", currentLevel: "Beginner", targetLevel: "Elementary", language: "English", difficulty: "Easy",
        levelCount: 1, missionsPerLevel: 1, questionsPerMission: 3, finalQuestions: 3, notes: "" };
      try {
        const adv = await g.generate(req, () => {});
        return { ok: true, id: adv.id, title: adv.title, levels: adv.levels.length, questions: adv.levels.reduce((s, l) => s + l.missions.length + (l.finalChallenge ? 1 : 0), 0) };
      } catch (e) { return { ok: false, message: e.message, code: e.code }; }
    });
    check(gen.ok, gen.ok ? `AI adventure "${gen.title}" (${gen.levels} level, ${gen.questions} missions) in ${((Date.now() - t0) / 1000).toFixed(0)} s` : `AI generation failed: ${gen.code} ${gen.message}`);
    if (gen.ok) {
      await page.evaluate((id) => window.__kv.game.activateAdventure(id), gen.id);
      await page.waitForTimeout(500);
      const s = await state();
      check(s.adventure === gen.id && s.npcs.some((n) => n.marker === "mission"), "generated adventure is active and an NPC offers its first mission");
    }
  }
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
  console.log(`\nTest account to remove afterwards: ${userId}`);
} catch (e) {
  failed = true;
  console.log(`✘ ${e.message.split("\n")[0]}`);
  if (errors.length) console.log(`  page errors: ${errors.join(" | ")}`);
  await page.screenshot({ path: `${root}e2e/screenshots/LIVE-FAIL.png` }).catch(() => {});
} finally {
  await browser.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
