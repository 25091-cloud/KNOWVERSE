// End-to-end tests of the AI tutor, the dashboard and multiplayer with the REAL database rules and tutor function:
// two browsers, a local PostgreSQL database with every migration, and the tutor function in Deno. Only the AI is scripted.
//
// Needs: PostgreSQL 15+ reachable with `psql` as a user that can create databases, and Deno (DENO=/path/to/deno).
// Usage: npm run build && npm run e2e:together [name filter]
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createDatabase, LocalBackend, SERVICE_KEY } from "./local/backend.mjs";
import { SUPABASE } from "./mock.mjs";

const SHOTS = new URL("./screenshots/", import.meta.url).pathname, GAME = new URL("..", import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });
const DB = "knowverse_e2e", only = process.argv[2];
createDatabase(DB);
const backend = new LocalBackend(DB);
const api = await backend.listen(4195);
const children = [spawn(process.execPath, [`${GAME}node_modules/vite/bin/vite.js`, "preview", "--port", "4181", "--strictPort"], { cwd: GAME, stdio: "pipe" }),
  spawn(process.env.DENO ?? "deno", ["run", "--allow-net", "--allow-env", "--allow-read", "--config", `${GAME}../Backend/supabase/functions/tutor/deno.json`, `${GAME}e2e/local/tutor_server.ts`, "http://127.0.0.1:4195", SERVICE_KEY, "4196"], { stdio: "pipe", env: { ...process.env, NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost" } })];
process.on("exit", () => children.forEach((c) => c.kill()));
const tutorLog = [];
children[1].stdout.on("data", (d) => tutorLog.push(String(d))); children[1].stderr.on("data", (d) => tutorLog.push(String(d)));
const waitFor = async (f, what, ms = 40000) => { const t = Date.now(); while (!(await f())) { if (Date.now() - t > ms) throw new Error(`timeout: ${what}\n${tutorLog.slice(-5).join("")}`); await new Promise((r) => setTimeout(r, 100)); } };
await waitFor(() => tutorLog.join("").includes("tutor ready"), "tutor server", 90000);
backend.tutorUrl = "http://127.0.0.1:4196";
await waitFor(() => fetch("http://localhost:4181/").then((r) => r.ok, () => false), "preview server");

const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const errors = [];
function assert(c, m) { if (!c) throw new Error(m); }
const until = (page, fn, arg, timeout = 30000) => page.waitForFunction(fn, arg, { timeout });
const state = (page) => page.evaluate(() => window.__kv.state());

async function player(name, hero, { mobile = false } = {}) {
  const ctx = await browser.newContext({ viewport: mobile ? { width: 844, height: 390 } : { width: 1180, height: 720 }, ...(mobile ? { hasTouch: true, isMobile: true } : {}) });
  const net = await backend.connect(ctx, SUPABASE);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|ERR_|net::|WebSocket/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  await page.goto("http://localhost:4181/?e2e=1");
  await until(page, () => window.__kv?.state().mode === "menu", null, 120000);
  await page.click("[data-test=play]");
  await page.click(`[data-test=hero-${hero}]`);
  await page.fill("[data-test=name]", name);
  await page.click("[data-test=begin]");
  await until(page, () => window.__kv.state().mode === "play");
  await page.click("[data-test=tutorial-ok]");
  await until(page, () => !window.__kv.state().panel);
  await until(page, () => window.__kv.game.multiplayer.social !== null);
  const id = await page.evaluate(() => window.__kv.game.auth.userId);
  await waitFor(() => backend.sql(`select username from profiles where id = '${id}'`) === name, "profile sync");
  await page.evaluate(() => window.__kv.game.multiplayer.refreshSocial());
  return { ctx, page, net, id, name, xp: () => Number(backend.sql(`select total_xp from profiles where id = '${id}'`)), sql: (q) => backend.sql(q.replaceAll("$id", id)) };
}
const shot = (p, name) => p.page.screenshot({ path: `${SHOTS}${name}.png` });
const closePanels = (p) => p.page.evaluate(() => window.__kv.game.ui.closeAllPanels());

const results = [];
async function test(name, fn) {
  if (only && !name.includes(only)) return;
  const t = Date.now();
  try { await fn(); assert(!errors.length, `page errors: ${errors.join(" | ")}`); results.push(true); console.log(`✔ ${name} (${((Date.now() - t) / 1000).toFixed(1)}s)`); }
  catch (e) {
    results.push(false); console.log(`✘ ${name}\n   ${e.message.split("\n").slice(0, 6).join("\n   ")}`); errors.length = 0;
    for (const p of [ana, ben]) { await p.page.screenshot({ path: `${SHOTS}failed-${p.name}.png` }).catch(() => {}); }
    if (process.env.VERBOSE) console.log(backend.log.slice(-12).join("\n"), tutorLog.slice(-6).join(""));
  }
}

const ana = await player("Ana", "aria"), ben = await player("Ben", "leo", { mobile: true });

async function startMission(p) {
  const n = await p.page.evaluate(() => window.__kv.objectiveNpc());
  await p.page.evaluate(({ x, z }) => window.__kv.teleport(x + 1.6, z + 0.6), n);
  await p.page.waitForTimeout(300);
  await p.page.keyboard.press("KeyE");
  await p.page.click("[data-test=start-mission]");
  await p.page.waitForSelector("[data-test=quiz]");
}
const pick = async (p, right) => { const i = await p.page.evaluate(() => window.__kv.correctIndex()); await p.page.click(`[data-test=option-${right ? i : (i + 1) % 4}]`); await p.page.waitForSelector("[data-test=feedback]"); };

// ---------------------------------------------------------------------------------------------------- tutor

await test("Lumi explains a wrong answer and gives a similar exercise", async () => {
  const { page } = ana;
  await startMission(ana);
  await pick(ana, false);
  await shot(ana, "20-explain-button");
  await page.click("[data-test=explain-mistake]");
  await page.waitForSelector("[data-test=followup]");
  await page.waitForTimeout(300);
  await shot(ana, "21-tutor-explains");
  const log = await page.textContent("[data-test=tutor-log]");
  assert(/What happened/.test(log) && /In simple words/.test(log) && /Example/.test(log), "steps are missing");
  await page.locator("[data-test=followup] .opt").nth(await page.evaluate(() => 0)).click();
  await page.waitForSelector("[data-test=followup] .explain");
  await waitFor(() => ana.sql("select count(*) from question_results where user_id = '$id' and source = 'practice'") === "1", "practice result on the server");
  assert(ana.sql("select count(*) from tutor_messages where user_id = '$id'") === "2", "conversation not stored");
  await page.click("[data-test=tutor-close]");
  assert((await state(page)).question.state === "showingFeedback", "the mission did not wait");
  await page.click("[data-test=next]");
});

await test("Hints never show the answer, even when the AI gives it away", async () => {
  const { page } = ana;
  const answer = await page.evaluate(() => { const q = window.__kv.game.session.question; return q.options[q.correctAnswerIndex]; });
  await page.click("[data-test=ask-hint]");
  await page.waitForSelector("[data-test=tutor-log] .badge.gold");
  const hint = await page.locator("[data-test=tutor-log] .bubble.by-tutor").last().textContent();
  assert(/Hint 1 of 3/.test(hint) && !hint.includes(answer), `hint contains the answer: ${hint}`);
  assert(tutorLog.join("").includes("gave the answer away"), "the scripted leak did not happen");
  await page.click("[data-test=tutor-hint]");
  await page.waitForFunction(() => /Hint 2 of 3/.test(document.querySelector("[data-test=tutor-log]").textContent));
  await shot(ana, "22-tutor-hint");
  await page.click("[data-test=tutor-close]");
  for (let i = 0; i < 12; i++) { await pick(ana, true); await page.click("[data-test=next]"); if (await page.$("[data-test=results]")) break; }
  await page.click("[data-test=results-continue]");
  await page.click("[data-test=continue]");
  await waitFor(() => ana.xp() > 0, "mission result");
});

await test("Lumi stands in the village; questions, errors and practice work", async () => {
  const { page } = ana;
  const l = (await state(page)).lumi;
  await page.evaluate(({ x, z }) => { window.__kv.teleport(x + 1.3, z + 1.9); window.__kv.game.rig.yaw = 0.25; }, l);
  await page.waitForTimeout(900);
  assert(/Lumi/.test(await page.textContent(".prompt")), "no prompt near Lumi");
  await shot(ana, "23-lumi-world");
  await page.keyboard.press("KeyE");
  await page.waitForSelector("[data-test=tutor]");
  await page.fill("[data-test=tutor-input]", "Why do computers use only 0 and 1?");
  await page.press("[data-test=tutor-input]", "Enter");
  await page.waitForFunction(() => /easy to build/.test(document.querySelector("[data-test=tutor-log]").textContent));
  assert(/questions left today/.test(await page.textContent("[data-test=tutor-usage]")), "usage missing");
  await shot(ana, "24-tutor-chat");
  await page.fill("[data-test=tutor-input]", "make the AI fail");
  await page.press("[data-test=tutor-input]", "Enter");
  await page.waitForSelector("[data-test=tutor-error]");
  assert(/busy/.test(await page.textContent("[data-test=tutor-error]")) && await page.$("[data-test=tutor-error] button"), "no clear error with a retry");
  await page.click("[data-test=tutor-mode-practice]");
  await page.click("[data-test=practice-auto]");
  await page.waitForSelector("[data-test=quiz]", { timeout: 20000 });
  assert((await state(page)).practice === "practice", "practice did not start");
  const xp = (await state(page)).xp;
  for (let i = 0; i < 4; i++) { await pick(ana, i !== 1); await page.click("[data-test=next]"); }
  await page.waitForSelector("[data-test=practice-results]");
  await shot(ana, "25-practice-results");
  await page.click("[data-test=practice-continue]");
  await page.waitForSelector("[data-test=tutor]");
  assert((await state(page)).xp === xp, "practice changed the XP");
  await page.click("[data-test=tutor-close]");
  await waitFor(() => ana.sql("select count(*) from question_results where user_id = '$id' and source = 'practice'") === "5", "practice results");
});

await test("Final challenges: no hint button, the server refuses too", async () => {
  const r = await ana.page.evaluate(async () => { const g = window.__kv.game; try { await g.tutor.chat(g.adventure.id, "hint", "", { adventureId: g.adventure.id, missionKey: "L1-FINAL", index: 0, answered: false, given: "" }); return "allowed"; } catch (e) { return e.code; } });
  assert(r === "final_challenge", r);
});

// ------------------------------------------------------------------------------------------------ dashboard

await test("Dashboard shows results and recommendations; revision clears the mistake", async () => {
  const { page } = ana;
  await page.keyboard.press("KeyB");
  await page.waitForFunction(() => /Updated/.test(document.querySelector("[data-test=dash-status]")?.textContent ?? ""));
  await page.waitForTimeout(300);
  await shot(ana, "26-dashboard");
  assert(/Revise 1 mistake/.test(await page.textContent("[data-test=recommendations]")), await page.textContent("[data-test=recommendations]"));
  await page.locator("[data-test=activity-chart] .chart-col").last().hover();
  assert(/right/.test(await page.textContent(".chart-tip")), "no tooltip");
  await page.locator("[data-test=activity-chart]").scrollIntoViewIfNeeded();
  await shot(ana, "27-dashboard-chart");
  await page.click("[data-test=dash-review]");
  await page.waitForSelector("[data-test=quiz]");
  assert((await state(page)).practice === "review" && await page.$("[data-test=ask-hint]"), "revision with hints");
  await pick(ana, true);
  await page.click("[data-test=next]");
  await page.click("[data-test=practice-continue]");
  await page.waitForFunction(() => /Updated/.test(document.querySelector("[data-test=dash-status]")?.textContent ?? ""));
  assert(!/Revise/.test(await page.textContent("[data-test=recommendations]")), "the mistake is still open");
  await closePanels(ana);
});

// -------------------------------------------------------------------------------------------------- friends

await test("Friends: search by code, request, live notification, accept", async () => {
  await ana.page.keyboard.press("KeyF");
  await ana.page.click("[data-test=tab-friends]");
  const code = await ana.page.textContent("[data-test=my-code]");
  await closePanels(ana);
  await ben.page.click("[data-test=hud-together]");
  await ben.page.click("[data-test=tab-friends]");
  await ben.page.fill("[data-test=friend-search]", code.toLowerCase());
  await ben.page.click("[data-test=search]");
  await ben.page.click("[data-test=add-friend]");
  await ana.page.waitForFunction(() => /wants to be your friend/.test(document.getElementById("toasts").textContent), null, { timeout: 5000 });
  await ana.page.keyboard.press("KeyF");
  await ana.page.click("[data-test=tab-friends]");
  await shot(ana, "28-friend-request");
  await ana.page.click("[data-test=accept-friend]");
  await ana.page.waitForSelector("[data-test=player-Ben]");
  await ben.page.waitForFunction(() => window.__kv.game.multiplayer.social.friends.length === 1);
  await ana.page.click("[data-test=player-Ben] .face-btn");
  await ana.page.waitForSelector("text=Missions passed");
  await closePanels(ana); await closePanels(ben);
});

// -------------------------------------------------------------------------------------------------- co-op

const match = (p) => p.page.evaluate(() => window.__kv.game.multiplayer.match);
const phase = (p, ph, round) => until(p.page, ([a, b]) => { const m = window.__kv.game.multiplayer.match; return m && m.phase === a && (b === null || m.round === b); }, [ph, round ?? null], 40000);
/** The right option for the question on this player's screen, read from the database (never from the client). */
const right = (p, m) => { const q = JSON.parse(backend.sql(`select questions from multiplayer_sessions where id = '${m.id}'`)).find((x) => x.question === m.question.text); return q.correctAnswerIndex; };

await test("Invitation, room, walking together and quick messages", async () => {
  await ana.page.keyboard.press("KeyF");
  await ana.page.click("[data-test=match-coop]");
  await shot(ana, "29-play-together");
  await ana.page.click("[data-test=create-room]");
  await ana.page.waitForSelector("[data-test=lobby]");
  await ana.page.click("[data-test=invite-Ben]");
  await ben.page.waitForFunction(() => /invites you/.test(document.getElementById("toasts").textContent), null, { timeout: 5000 });
  await ben.page.click("[data-test=hud-together]");
  await shot(ben, "30-invitation-phone");
  await ben.page.click("[data-test=accept-invite]");
  await ben.page.waitForSelector("[data-test=lobby]");
  await ana.page.waitForSelector("[data-test=member-Ben]");
  assert(await ana.page.isDisabled("[data-test=start-match]"), "start is possible before Ben is ready");
  await ben.page.click("[data-test=explore]");
  await ana.page.click("[data-test=explore]");
  await until(ana.page, () => window.__kv.state().room === 2);
  await ben.page.evaluate(() => window.__kv.teleport(1.6, 13));
  await ana.page.evaluate(() => { window.__kv.teleport(0, 16); window.__kv.game.rig.yaw = 0; });
  await until(ana.page, () => { const f = window.__kv.state().friendsInWorld[0]; return f && Math.abs(f.x - 1.6) < 0.4 && Math.abs(f.z - 13) < 0.4; }, null, 8000);
  await ben.page.evaluate(() => window.__kv.game.multiplayer.say("hi"));
  await ana.page.waitForFunction(() => /Ben: Hello!/.test(document.getElementById("toasts").textContent), null, { timeout: 5000 });
  await ana.page.waitForTimeout(400);
  await shot(ana, "31-friend-in-world");
  const calls = backend.log.length;
  await ben.page.evaluate(() => { window.__walk = setInterval(() => { const p = window.__kv.game.player; p.teleport(p.position.x + 0.05, p.position.z); }, 50); });
  await ana.page.waitForTimeout(2000);
  await ben.page.evaluate(() => clearInterval(window.__walk));
  assert(!backend.log.slice(calls).some((l) => /profiles|PATCH/.test(l)), "movement wrote to the database");
  await ben.page.click("[data-test=hud-room]");
  await ben.page.click("[data-test=ready]");
  await ana.page.click("[data-test=hud-room]");
  await ana.page.waitForFunction(() => !document.querySelector("[data-test=start-match]").disabled);
  await shot(ana, "32-lobby");
});

await test("Team mission: different questions, clues, council, shared reward", async () => {
  const before = [ana.xp(), ben.xp()];
  await ana.page.click("[data-test=start-match]");
  await ben.page.waitForSelector("[data-test=countdown]");
  for (const p of [ana, ben]) await phase(p, "question", 0);
  let [a, b] = [await match(ana), await match(ben)];
  assert(a.question.text !== b.question.text, "both players got the same question");
  assert(!JSON.stringify(a).includes("correctAnswerIndex\":") || a.reveal === null, "answer in the snapshot");
  await ana.page.click("[data-test=send-clue]");
  await ben.page.waitForFunction(() => /It is not/.test(document.querySelector("[data-test=clue-from]")?.textContent ?? ""), null, { timeout: 6000 });
  await shot(ana, "33-coop"); await shot(ben, "34-coop-phone");
  const rb = right(ben, b);
  await ben.page.click(`[data-test=card-option-${(rb + 1) % 4}]`);
  await ana.page.waitForFunction(() => window.__kv.game.multiplayer.match.coop.hearts === 3, null, { timeout: 6000 });
  await ben.page.click(`[data-test=card-option-${rb}]`);
  await ana.page.click(`[data-test=card-option-${right(ana, a)}]`);
  await phase(ana, "reveal", 0);
  await ana.page.waitForSelector("[data-test=solution]");
  for (const p of [ana, ben]) await phase(p, "question", 1);
  [a, b] = [await match(ana), await match(ben)];
  assert(a.coop.kind === "council" && a.question.text === b.question.text, "council has one question");
  const r = right(ana, a);
  await ana.page.click(`[data-test=card-option-${r}]`);
  await ben.page.click(`[data-test=card-option-${(r + 1) % 4}]`);
  await ana.page.waitForFunction(() => Object.keys(window.__kv.game.multiplayer.match.coop.votes).length === 2);
  await shot(ana, "35-council");
  assert((await match(ana)).phase === "question", "the council decided without agreement");
  await ben.page.click(`[data-test=card-option-${r}]`);
  await phase(ana, "reveal", 1);
  for (const p of [ana, ben]) await phase(p, "question", 2);
  for (const p of [ana, ben]) await p.page.click(`[data-test=card-option-${right(p, await match(p))}]`);
  for (const p of [ana, ben]) await phase(p, "question", 3);
  for (const p of [ana, ben]) await p.page.click(`[data-test=card-option-${right(p, await match(p))}]`);
  for (const p of [ana, ben]) await p.page.waitForSelector("[data-test=match-results]", { timeout: 20000 });
  await shot(ana, "36-coop-result");
  assert(/Mission complete/.test(await ana.page.textContent("[data-test=match-title]")), "not won");
  assert(ana.xp() - before[0] === 35 && ben.xp() - before[1] === 35, `rewards ${ana.xp() - before[0]} ${ben.xp() - before[1]}`);
  await until(ben.page, (x) => window.__kv.state().xp >= x, ben.xp());
  for (const p of [ana, ben]) await p.page.click("[data-test=match-done]");
});

// ------------------------------------------------------------------------------------------------- battle

await test("Quiz battle: join by code, scores, lost connection, reload, winner", async () => {
  const before = [ana.xp(), ben.xp()];
  await ben.page.click("[data-test=hud-together]");
  await ben.page.click("[data-test=match-battle]");
  await ben.page.click("[data-test=create-room]");
  await ben.page.selectOption("[data-test=lobby-count]", "5");
  await until(ben.page, () => window.__kv.game.multiplayer.match.questionCount === 5);
  const code = await ben.page.textContent("[data-test=room-code]");
  await ana.page.keyboard.press("KeyF");
  await ana.page.fill("[data-test=join-code]", code);
  await ana.page.click("[data-test=join]");
  await ana.page.click("[data-test=ready]");
  await ben.page.waitForFunction(() => !document.querySelector("[data-test=start-match]").disabled);
  await ben.page.click("[data-test=start-match]");
  for (const p of [ana, ben]) await phase(p, "question", 0);
  const answer = async (p, ok) => { const m = await match(p); if (m.question.kind !== "mcq") throw new Error("unexpected kind"); const r = right(p, m); await p.page.click(`[data-test=card-option-${ok ? r : (r + 1) % 4}]`); };
  assert((await match(ana)).question.text === (await match(ben)).question.text, "different questions");
  await answer(ana, true);
  await ana.page.waitForFunction(() => /Waiting for the others/.test(document.querySelector("[data-test=battle-note]").textContent));
  assert((await match(ana)).players.every((p) => p.score === 0 && p.lastCorrect === null), "result visible before the round closed");
  await shot(ana, "37-battle");
  await answer(ben, false);
  await phase(ana, "reveal", 0);
  await ana.page.waitForSelector("[data-test=solution]");
  await shot(ben, "38-battle-reveal-phone");
  assert((await match(ana)).players.find((p) => p.username === "Ana").score > 100, "no points");

  // Ben loses the connection for a while.
  ben.net.offline = true; ben.net.drop();
  await phase(ana, "question", 1);
  await answer(ana, true);
  await until(ben.page, () => !window.__kv.state().match.connected);
  ben.net.offline = false;
  await until(ben.page, () => { const m = window.__kv.game.multiplayer.match; return m.round === 1 && m.phase === "question"; }, null, 15000);
  await answer(ben, true);
  await phase(ana, "reveal", 1);
  await until(ben.page, () => window.__kv.state().match.connected, null, 30000);

  // Ana reloads the page in the middle of the match and lands in it again.
  await phase(ana, "question", 2);
  await ana.page.reload();
  await until(ana.page, () => window.__kv?.state().match?.status === "active", null, 60000);
  await ana.page.waitForSelector("[data-test=battle]");
  assert((await match(ana)).players.find((p) => p.username === "Ana").score > 200, "score lost");
  await answer(ben, false);
  for (let r = (await match(ana)).round; r < 5; r++) {
    for (const p of [ana, ben]) await phase(p, "question", r);
    await answer(ana, true);
    if (!(await match(ben)).myAnswer) await answer(ben, false);
    await phase(ana, "reveal", r);
  }
  for (const p of [ana, ben]) await p.page.waitForSelector("[data-test=match-results]", { timeout: 20000 });
  await ben.page.waitForTimeout(300);
  await shot(ana, "39-battle-result"); await shot(ben, "40-battle-result-phone");
  assert(/You win/.test(await ana.page.textContent("[data-test=match-title]")) && /Ana wins/.test(await ben.page.textContent("[data-test=match-title]")), "winner");
  assert(ana.xp() - before[0] === 35 && ben.xp() - before[1] === 4, `XP ${ana.xp() - before[0]} / ${ben.xp() - before[1]}`);
  for (const p of [ana, ben]) await p.page.click("[data-test=match-done]");
});

await test("The host leaves: the room goes on; an empty room closes", async () => {
  if ((await state(ana.page)).mode === "menu") await ana.page.click("[data-test=play]");
  const id = await ana.page.evaluate(async () => (await window.__kv.game.multiplayer.create("battle", window.__kv.game.adventure.id, 5)).id);
  await ben.page.evaluate((c) => window.__kv.game.multiplayer.join(c), await ana.page.evaluate(() => window.__kv.state().match.code));
  await until(ana.page, () => window.__kv.state().match.players === 2);
  await ana.page.evaluate(() => window.__kv.game.multiplayer.leave());
  await until(ben.page, () => { const m = window.__kv.game.multiplayer.match; return m.host === m.you; }, null, 8000);
  await ben.page.evaluate(() => window.__kv.game.multiplayer.leave());
  await waitFor(() => backend.sql(`select status from multiplayer_sessions where id = '${id}'`) === "cancelled", "room closed");
});

await test("Leaving a match in the middle ends it for the other player", async () => {
  await ana.page.evaluate(async () => { await window.__kv.game.multiplayer.create("battle", window.__kv.game.adventure.id, 5); });
  await ben.page.evaluate(async (c) => { const m = window.__kv.game.multiplayer; await m.join(c); await m.ready(true); }, await ana.page.evaluate(() => window.__kv.state().match.code));
  await ana.page.evaluate(() => window.__kv.game.multiplayer.begin());
  await phase(ben, "question", 0);
  await ben.page.click("[data-test=leave-match]");
  await ben.page.click("[data-test=confirm-ok]");
  await ana.page.waitForSelector("[data-test=match-results]", { timeout: 10000 });
  await ana.page.click("[data-test=match-done]");
  assert(!(await state(ben.page)).match, "Ben is still in the match");
});

// ------------------------------------------------------------------------------------------------ offline

await test("Offline: saved statistics, clear messages, practice results wait", async () => {
  await closePanels(ana);
  await ana.page.evaluate(() => window.__kv.game.learning.refresh());
  ana.net.offline = true; ana.net.drop?.();
  await ana.page.keyboard.press("KeyB");
  await ana.page.waitForFunction(() => /Showing your results from/.test(document.querySelector("[data-test=dash-status]").textContent), null, { timeout: 20000 });
  assert(await ana.page.$("[data-test=activity-chart]"), "cached dashboard is empty");
  await closePanels(ana);
  await ana.page.keyboard.press("KeyT");
  await ana.page.fill("[data-test=tutor-input]", "Hello?");
  await ana.page.press("[data-test=tutor-input]", "Enter");
  await ana.page.waitForSelector("[data-test=tutor-error]");
  await closePanels(ana);
  const item = await ana.page.evaluate(async () => { const g = window.__kv.game; await g.learning.submitReview("offline-review-1", [{ ref: { adventureId: g.adventure.id, missionKey: "L1-M1", index: 0 }, choice: 0, text: null }]); return g.learning.pending; });
  assert(item === 1, "result was not queued");
  ana.net.offline = false;
  await ana.page.evaluate(() => window.__kv.game.learning.flush());
  assert(ana.sql("select count(*) from question_results where user_id = '$id' and source = 'review' and source_id = 'offline-review-1'") === "1", "queued result was lost");
});

await browser.close();
api.close();
children.forEach((c) => c.kill());
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} passed`);
process.exit(ok === results.length ? 0 : 1);
