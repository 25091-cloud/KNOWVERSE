// Live test of learning modes against the deployed generate-adventure function and the live database (no mocks).
// A new guest account generates three small AI adventures (uses AI quota):
//   1. Python with MCQ + Complete the Code   -> only programming exercises, typed answers graded by the server
//   2. French with speaking, listening, grammar -> only language exercises, speech language set
//   3. Python again, sending adventure 1's questions as history -> no question of adventure 1 comes back
// Usage: node e2e/live-modes.mjs
import { createClient } from "@supabase/supabase-js";

const URL_ = process.env.VITE_SUPABASE_URL ?? "https://ccczjrpopdijadzxucic.supabase.co";
const KEY = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_CpsX_71rshHfBDP9Z8H3ug_nUWEgA17";
const db = createClient(URL_, KEY, { auth: { persistSession: false } });
let failed = false;
const check = (ok, msg) => { console.log(`${ok ? "✔" : "✘"} ${msg}`); if (!ok) failed = true; };

const { data: auth, error: authError } = await db.auth.signInAnonymously();
if (authError) throw authError;
const token = auth.session.access_token;
console.log(`• guest ${auth.user.id}`);

async function call(body) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${URL_}/functions/v1/generate-adventure`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: KEY },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (res.ok) return json;
    if (json?.error?.retryable && attempt < 4) {
      console.log(`  retrying ${body.action} after ${json.error.code}: ${json.error.message}`);
      await new Promise((r) => setTimeout(r, 4000 * attempt));
      continue;
    }
    throw new Error(`${body.action}: ${res.status} ${JSON.stringify(json)}`);
  }
}

async function generate(request) {
  const t0 = Date.now();
  const start = await call({ action: "start", request });
  for (let i = 0; i < start.outline.levels.length; i++) await call({ action: "level", generationId: start.generationId, levelIndex: i });
  const fin = await call({ action: "finalize", generationId: start.generationId });
  console.log(`• generated "${fin.adventure.title}" in ${Math.round((Date.now() - t0) / 1000)} s`);
  return fin;
}

const small = { currentLevel: "Beginner", targetLevel: "Elementary", language: "English", difficulty: "Easy", levelCount: 1, missionsPerLevel: 1, questionsPerMission: 4, finalQuestions: 3, notes: "" };
const questionsOf = (adv) => adv.levels.flatMap((l) => [...l.missions, l.finalChallenge].flatMap((m) => m.questions));

try {
  // 1. Programming
  const py = await generate({ ...small, subject: "Python", category: "programming", modes: ["mcq", "code"], targetLanguage: "Python" });
  const pyQs = questionsOf(py.adventure);
  check(py.adventure.category === "programming" && py.adventure.targetLanguage === "Python", "programming adventure metadata");
  check(pyQs.every((q) => ["mcq", "code_completion"].includes(q.kind)), `only MCQ and code exercises (${pyQs.map((q) => q.kind).join(", ")})`);
  check(pyQs.some((q) => q.kind === "code_completion"), "complete-the-code exercises present");
  const sample = pyQs.find((q) => q.kind === "code_completion");
  if (sample) console.log(`  e.g. ${sample.question}\n${sample.template.split("\n").map((l) => "    " + l).join("\n")}\n  -> ${JSON.stringify(sample.answers)}`);

  // Server grading of typed answers: play the first mission perfectly, then all wrong.
  const mission = py.adventure.levels[0].missions[0];
  const answers = mission.questions.map((q) => (q.kind === "mcq" ? q.correctAnswerIndex : 0));
  const texts = mission.questions.map((q) => (q.kind === "mcq" ? null : q.answers.map((a) => a[0])));
  const { data: good, error: e1 } = await db.rpc("submit_mission_result", {
    p_attempt_id: crypto.randomUUID(), p_adventure_id: py.adventureId, p_mission_key: "L1-M1", p_answers: answers, p_text_answers: texts,
  });
  check(!e1 && good?.correct === mission.questions.length, `server graded the correct typed answers ${good?.correct}/${good?.total} ${e1?.message ?? ""}`);
  const wrongTexts = texts.map((t) => (t ? t.map(() => "wrong_answer") : null));
  const { data: bad, error: e2 } = await db.rpc("submit_mission_result", {
    p_attempt_id: crypto.randomUUID(), p_adventure_id: py.adventureId, p_mission_key: "L1-M1", p_answers: answers, p_text_answers: wrongTexts,
  });
  const typedCount = texts.filter(Boolean).length;
  check(!e2 && bad?.correct === mission.questions.length - typedCount, `wrong typed answers are not counted (${bad?.correct}/${bad?.total})`);

  // 2. Natural language
  const fr = await generate({ ...small, subject: "French", category: "language", modes: ["speaking", "listening", "grammar"], targetLanguage: "French" });
  const frQs = questionsOf(fr.adventure);
  check(fr.adventure.category === "language" && fr.adventure.speechLang === "fr-FR", "language adventure metadata and voice");
  check(frQs.every((q) => ["speaking", "listening", "grammar"].includes(q.skill) && q.kind !== "code_completion" && !q.code), `only the chosen skills, no code (${frQs.map((q) => q.skill).join(", ")})`);
  check(frQs.filter((q) => q.skill === "listening").every((q) => q.audioText), "listening exercises have audio text");

  // 3. Same subject again, with history: nothing from adventure 1 may come back.
  const history = pyQs.map((q) => ({ text: [q.question, q.code, q.template, q.audioText].filter(Boolean).join(" \n ").slice(0, 220), answer: q.kind === "mcq" ? q.options[q.correctAnswerIndex] : q.answers[0][0] }));
  const py2 = await generate({ ...small, subject: "Python", category: "programming", modes: ["mcq", "code"], targetLanguage: "Python", history });
  const before = new Set(pyQs.map((q) => q.question.toLowerCase()));
  const repeats = questionsOf(py2.adventure).filter((q) => before.has(q.question.toLowerCase()));
  check(repeats.length === 0, `second Python adventure repeats none of the first (${repeats.length} repeats)`);
} catch (e) {
  check(false, e.message);
}
process.exit(failed ? 1 : 0);
