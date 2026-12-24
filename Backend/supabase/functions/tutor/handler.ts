// HTTP protocol of the tutor function (the game's client is Game/src/backend/tutor.ts):
//
//   POST {action:"chat", mode, adventureId, message, conversationId?, question?} -> {conversationId, message, usage}
//        mode: ask | explain | hint | review | code
//        question: {missionKey, index, answered, given}  the exercise the player is looking at
//   POST {action:"practice", adventureId, topic?}                                -> {practice, message, usage}
//   errors                                                                       -> {error:{code, message, retryable}}
//
// The function loads everything it tells the AI from the database, for the player in the verified token. The client
// cannot send learning data, right answers or other players' ids. Learning data sent to the AI has no name or id in it.

import { AiError, type JsonGenerator } from "../generate-adventure/ai.ts";
import { normText } from "../generate-adventure/answers.ts";
import { SeenQuestions } from "../generate-adventure/handler.ts";
import { type GeneratedQuestion, type Question, replacementSchemaFor } from "../generate-adventure/schema.ts";
import { checkQuestion, cleanText, type ModeContext } from "../generate-adventure/validate.ts";
import { chatPrompt, correctAnswer, LUMI_SYSTEM, mistakePrompt, practicePrompt } from "./prompts.ts";

export type Mode = "ask" | "explain" | "hint" | "practice" | "review" | "code";
const CHAT_MODES: Mode[] = ["ask", "explain", "hint", "review", "code"];

export interface TopicStat { topic: string; state: "new" | "weak" | "learning" | "strong"; accuracy: number; answered: number; levelIndex: number | null }

export interface TutorContext {
  adventure: { id: string; title: string; subject: string; difficulty: string; language: string; category: string; modes: string[]; targetLanguage: string; targetLevel: string };
  level: { index: number; count: number; title: string; topics: string[] } | null;
  completedMissions: number;
  totalMissions: number;
  adaptiveLevel: number;
  topics: TopicStat[];
  openMistakes: number;
  mistakes: Array<{ topic: string; timesWrong: number; question: Record<string, unknown> }>;
  question: Record<string, unknown> | null;
  questionTopic: string | null;
  questionIsFinal: boolean;
  hintsUsed: number;
  messages: Array<{ role: "player" | "tutor"; mode: string; body: string }>;
}

export interface PlayerQuestion { missionKey: string; index: number; answered: boolean; given: string }
export interface Limits { daily: number; guestDaily: number; perMinute: number; globalDaily: number }
export interface Reservation { id: string; used: number; limit: number }
export interface SaveTurn {
  userId: string; conversationId: string | null; adventureId: string; mode: Mode;
  player: string; tutor: string; data: Record<string, unknown>; questionRef: string | null;
}

export class LimitError extends Error {
  constructor(readonly code: "rate_limited" | "slow_down" | "tutor_busy") { super(code); }
}

export interface TutorStore {
  userFromToken(token: string): Promise<string | null>;
  /** Reserves one request; throws LimitError. */
  begin(userId: string, limits: Limits): Promise<Reservation>;
  refund(id: string): Promise<void>;
  /** Null when the adventure is not the player's (or public). */
  context(userId: string, adventureId: string, conversationId: string | null, missionKey: string | null, questionIndex: number | null): Promise<TutorContext | null>;
  save(turn: SaveTurn): Promise<string>;
  savePractice(userId: string, adventureId: string, topic: string, level: number, questions: unknown[]): Promise<string>;
}

export interface TutorDeps {
  store: TutorStore;
  resolveGenerator: () => Promise<JsonGenerator | null>;
  limits: Limits;
  budgetMs: number;
  random?: () => number;
  log?: (message: string) => void;
}

/** What the tutor recommends doing next. Chosen by rules from the learning history, not by the AI. */
export interface Activity { type: "prerequisite" | "review" | "practice" | "challenge" | "continue"; topic: string; levelIndex: number | null; count: number }

export interface Practice { id: string; topic: string; level: number; questions: Question[] }

// ---------------------------------------------------------------- helpers

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });

class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly retryable = false) { super(message); }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MISSION_KEY = /^L\d{1,3}-(M\d{1,3}|FINAL)$/;
export const MAX_MESSAGE = 800;
const PRACTICE_COUNT = 4;
const PRACTICE_MIN = 2;

const LIMIT_MESSAGES = {
  rate_limited: "Lumi's lantern needs to rest: you have used today's questions. Your missions and revision still work.",
  slow_down: "One question at a time! Wait a moment, then ask again.",
  tutor_busy: "Lumi is helping many explorers today and cannot take more questions. Please come back tomorrow.",
};
const AI_MESSAGES: Record<string, string> = {
  ai_refused: "Lumi can't help with that. Try asking about your lesson in another way.",
  ai_malformed: "Lumi's answer got mixed up. Please ask again.",
  ai_timeout: "Lumi took too long to think. Please ask again.",
  ai_unavailable: "Lumi is busy right now. Please try again in a minute.",
  not_configured: "Lumi is not available on this server yet: the AI key is missing (see Documentation/SETUP.md).",
};

const str = { type: "string" };
const object = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const strings = { type: "array", items: str };

export const chatSchema = object({ reply: str, concept: str, code: str, suggestions: strings });

/** The practice exercise has the adventure's own exercise format. */
export const mistakeSchema = (ctx: ModeContext) =>
  object({ why: str, concept: str, simple: str, example: str, code: str, practice: replacementSchemaFor(ctx.category, ctx.modes).properties.questions, suggestions: strings });

const modeContext = (c: TutorContext): ModeContext =>
  ({ category: (["programming", "language"].includes(c.adventure.category) ? c.adventure.category : "general") as ModeContext["category"], modes: c.adventure.modes ?? [] });

/** Text from the model: cleaned like every other AI text, paragraphs kept. */
const say = (v: unknown, max: number) => String(v ?? "").split(/\n+/).map((l) => cleanText(l)).filter(Boolean).join("\n").slice(0, max);
const code = (v: unknown) => String(v ?? "").replace(/^\s*```[a-z+#]*\n?/i, "").replace(/\n?```\s*$/, "").replace(/\r/g, "").trimEnd().slice(0, 1500);
const chips = (v: unknown) => (Array.isArray(v) ? v : []).map((s) => cleanText(s).slice(0, 80)).filter(Boolean).slice(0, 3);

/** Does this text contain the right answer (when the question itself does not already show it)? */
export function givesAnswerAway(text: string, q: Record<string, unknown>): boolean {
  const pad = (s: string) => ` ${normText(s).replace(/[^\p{L}\p{N}\p{M}+#*/=<>-]+/gu, " ").trim()} `;
  const said = pad(text), shown = pad([q.question, q.code, q.template, q.passage].filter(Boolean).join(" "));
  const answers = Array.isArray(q.options) && q.options.length ? [correctAnswer(q)] : (Array.isArray(q.answers) ? q.answers : []).flat().map(String);
  return answers.some((a) => {
    const needle = pad(a);
    return needle.trim() !== "" && said.includes(needle) && !shown.includes(needle);
  });
}

const RULED_OUT: Record<string, (o: string) => string> = {
  English: (o) => `Let's narrow it down together. It is not “${o}”. Read the question once more and compare the options that are left.`,
  French: (o) => `Réduisons les possibilités ensemble. Ce n'est pas « ${o} ». Relis la question et compare les options qui restent.`,
  Arabic: (o) => `لنضيّق الاحتمالات معًا. الإجابة ليست «${o}». اقرأ السؤال مرة أخرى وقارن بين الخيارات المتبقية.`,
  Spanish: (o) => `Reduzcamos las posibilidades juntos. No es «${o}». Lee la pregunta otra vez y compara las opciones que quedan.`,
};
const TRY_AGAIN = "Look closely at what comes just before and after the blank, and think of the rule from this lesson. Say it aloud in your own words first.";

/** Used when the AI keeps giving the answer away: rules out one wrong option without any AI text. */
export function safeHint(q: Record<string, unknown>, language: string, level: number): string {
  const options = Array.isArray(q.options) ? q.options.map(String).filter((_, i) => i !== q.correctAnswerIndex) : [];
  if (!options.length) return TRY_AGAIN;
  return (RULED_OUT[language] ?? RULED_OUT.English)(options[(level - 1) % options.length]);
}

export function chooseActivity(c: TutorContext, topic: string): Activity {
  const find = (t: string) => c.topics.find((x) => x.topic === t);
  const here = find(topic);
  const at = here?.levelIndex ?? c.level?.index ?? 0;
  if (here?.state === "weak") {
    // The closest earlier level that is not solid yet comes first.
    const before = c.topics.filter((t) => t.levelIndex !== null && t.levelIndex < at && (t.state === "weak" || (t.state === "learning" && t.accuracy < 0.75)))
      .sort((a, b) => (b.levelIndex ?? 0) - (a.levelIndex ?? 0))[0];
    if (before) return { type: "prerequisite", topic: before.topic, levelIndex: before.levelIndex, count: 0 };
  }
  if (c.openMistakes >= 3) return { type: "review", topic, levelIndex: null, count: c.openMistakes };
  if (here?.state === "strong" && c.adaptiveLevel >= 4) return { type: "challenge", topic, levelIndex: null, count: 0 };
  if (!here || here.state !== "strong") return { type: "practice", topic, levelIndex: null, count: 0 };
  return { type: "continue", topic, levelIndex: null, count: 0 };
}

// ---------------------------------------------------------------- handler

export function createTutorHandler(deps: TutorDeps): (req: Request) => Promise<Response> {
  const log = deps.log ?? ((m: string) => console.error(m));
  const random = deps.random ?? Math.random;

  async function requireUser(req: Request): Promise<string> {
    const auth = req.headers.get("Authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    const userId = token ? await deps.store.userFromToken(token) : null;
    if (!userId) throw new HttpError(401, "unauthorized", "Please sign in (or play as a guest) to talk to Lumi.");
    return userId;
  }

  function parseQuestion(raw: unknown): PlayerQuestion | null {
    if (raw === undefined || raw === null) return null;
    const q = raw as Record<string, unknown>;
    if (typeof q !== "object" || typeof q.missionKey !== "string" || !MISSION_KEY.test(q.missionKey) || !Number.isInteger(q.index) || (q.index as number) < 0 || (q.index as number) > 50) {
      throw new HttpError(400, "invalid_request", "Invalid question reference.");
    }
    return { missionKey: q.missionKey, index: q.index as number, answered: q.answered === true, given: cleanText(q.given).slice(0, 300) };
  }

  async function loadContext(userId: string, body: Record<string, unknown>, question: PlayerQuestion | null) {
    const adventureId = typeof body.adventureId === "string" ? body.adventureId : "";
    if (!UUID.test(adventureId)) throw new HttpError(400, "invalid_request", "Missing or invalid adventureId.");
    const conversationId = typeof body.conversationId === "string" && UUID.test(body.conversationId) ? body.conversationId : null;
    const context = await deps.store.context(userId, adventureId, conversationId, question?.missionKey ?? null, question?.index ?? null);
    if (!context) throw new HttpError(404, "not_found", "Lumi cannot find this adventure on the server yet. Connect to the internet, sync, and try again.");
    if (question && !context.question) throw new HttpError(404, "not_found", "Lumi cannot find this question.");
    return { adventureId, conversationId, context };
  }

  /** Reserves a request, runs the AI work, and gives the request back when the AI fails. */
  async function withAi<T>(userId: string, signal: AbortSignal, work: (ai: (label: string, prompt: string, schema: Record<string, unknown>, maxTokens: number) => Promise<Record<string, unknown>>) => Promise<T>): Promise<{ value: T; usage: { used: number; limit: number } }> {
    const generate = await deps.resolveGenerator();
    if (!generate) throw new HttpError(424, "not_configured", AI_MESSAGES.not_configured);
    let r: Reservation;
    try {
      r = await deps.store.begin(userId, deps.limits);
    } catch (e) {
      if (e instanceof LimitError) throw new HttpError(e.code === "slow_down" ? 429 : 403, e.code, LIMIT_MESSAGES[e.code], e.code === "slow_down");
      throw e;
    }
    try {
      const value = await work(async (label, prompt, schema, maxTokens) =>
        await generate({ label: `tutor-${label}`, system: LUMI_SYSTEM, prompt, schema, maxTokens, signal }) as Record<string, unknown>);
      return { value, usage: { used: r.used, limit: r.limit } };
    } catch (e) {
      // A refusal still counts, otherwise it could be repeated without end.
      if (!(e instanceof AiError && e.code === "ai_refused")) await deps.store.refund(r.id).catch((err) => log(`refund failed: ${err}`));
      throw e;
    }
  }

  function checkExercises(raw: unknown, c: TutorContext, label: string, seen: SeenQuestions): Question[] {
    const out: Question[] = [];
    (Array.isArray(raw) ? raw : []).forEach((g, i) => {
      const issues: string[] = [];
      const q = checkQuestion(g as GeneratedQuestion, `${label}[${i}]`, issues, random, modeContext(c));
      if (!q) log(`${label}: dropped an exercise: ${issues.slice(0, 2).join("; ")}`);
      else if (seen.add(q)) out.push(q);
    });
    return out;
  }

  const defaultMessage: Record<Mode, string> = {
    ask: "", code: "", explain: "Can you explain this in a simpler way?", hint: "Can you give me a hint?", review: "What should I revise?", practice: "",
  };

  async function chat(body: Record<string, unknown>, userId: string, signal: AbortSignal): Promise<Response> {
    const mode = body.mode as Mode;
    if (!CHAT_MODES.includes(mode)) throw new HttpError(400, "invalid_request", "Unknown tutor mode.");
    const typed = String(body.message ?? "").replace(/\r/g, "").trim().slice(0, MAX_MESSAGE);
    const message = typed || defaultMessage[mode];
    if (!message) throw new HttpError(400, "invalid_request", "Write a question first.");
    const question = parseQuestion(body.question);
    if (mode === "hint" && !question) throw new HttpError(400, "invalid_request", "Open a question first, then ask for a hint.");
    const { adventureId, conversationId, context: c } = await loadContext(userId, body, question);
    if (question && !question.answered && c.questionIsFinal) {
      throw new HttpError(403, "final_challenge", "A final challenge is yours alone. Lumi will explain everything after you answer.");
    }
    const topic = c.questionTopic ?? c.level?.title ?? c.adventure.subject;
    const activity = chooseActivity(c, topic);
    const questionRef = question ? `${adventureId}:${question.missionKey}:${question.index}` : null;
    const isMistake = mode === "explain" && !!question?.answered && !!question.given;

    const { value, usage } = await withAi(userId, signal, async (ai) => {
      if (isMistake) {
        const seen = new SeenQuestions();
        seen.add(c.question);
        const raw = await ai("mistake", mistakePrompt(c, typed, question!), mistakeSchema(modeContext(c)), 4000);
        const steps = { why: say(raw.why, 800), simple: say(raw.simple, 1200), example: say(raw.example, 800) };
        if (!steps.why || !steps.simple) throw new AiError(502, "ai_malformed", AI_MESSAGES.ai_malformed, true, "mistake: empty explanation");
        const exercises = checkExercises(raw.practice, c, "mistake.practice", seen).slice(0, 1);
        const practice: Practice | null = exercises.length
          ? { id: await deps.store.savePractice(userId, adventureId, topic, c.adaptiveLevel, exercises), topic, level: c.adaptiveLevel, questions: exercises }
          : null;
        return { text: [steps.why, steps.simple, steps.example].filter(Boolean).join("\n"), steps, concept: cleanText(raw.concept).slice(0, 80), code: code(raw.code), suggestions: chips(raw.suggestions), practice };
      }
      const hintLevel = Math.min(3, c.hintsUsed + 1);
      const secret = !!question && !question.answered;
      let raw = await ai(mode, chatPrompt(c, mode, message, question, hintLevel, false), chatSchema, 2500);
      let leaked = secret && givesAnswerAway(`${raw.reply} ${raw.code} ${raw.concept}`, c.question!);
      if (leaked) {
        log(`tutor-${mode}: the draft gave the answer away, asking again`);
        raw = await ai(`${mode}-strict`, chatPrompt(c, mode, message, question, hintLevel, true), chatSchema, 2500);
        leaked = givesAnswerAway(`${raw.reply} ${raw.code} ${raw.concept}`, c.question!);
      }
      const text = leaked ? safeHint(c.question!, c.adventure.language, hintLevel) : say(raw.reply, 3000);
      if (!text) throw new AiError(502, "ai_malformed", AI_MESSAGES.ai_malformed, true, `${mode}: empty reply`);
      return {
        text, concept: leaked ? "" : cleanText(raw.concept).slice(0, 80), code: leaked ? "" : code(raw.code),
        // Suggestions are written by the AI too, so they are dropped if one contains the answer.
        suggestions: secret && givesAnswerAway(chips(raw.suggestions).join(" | "), c.question!) ? [] : chips(raw.suggestions),
        ...(mode === "hint" ? { hintLevel } : {}),
      };
    });

    const reply = { mode, ...value, activity };
    const { practice: _practice, text, ...data } = reply as typeof reply & { practice?: Practice | null };
    const id = await deps.store.save({ userId, conversationId, adventureId, mode, player: message, tutor: text, data, questionRef });
    return json(200, { conversationId: id, message: reply, usage });
  }

  async function practice(body: Record<string, unknown>, userId: string, signal: AbortSignal): Promise<Response> {
    const { adventureId, context: c } = await loadContext(userId, body, null);
    const asked = cleanText(body.topic).slice(0, 160);
    // Without a wish: the weakest topic first, then the current level.
    const weakest = c.topics.filter((t) => t.state === "weak").sort((a, b) => a.accuracy - b.accuracy)[0];
    const topic = asked || weakest?.topic || c.level?.title || c.adventure.subject;
    const { value: questions, usage } = await withAi(userId, signal, async (ai) => {
      const seen = new SeenQuestions();
      c.mistakes.forEach((m) => seen.add(m.question));
      const avoid = c.mistakes.map((m) => String(m.question?.question ?? ""));
      const schema = replacementSchemaFor(modeContext(c).category, c.adventure.modes ?? []);
      const good: Question[] = [];
      for (let attempt = 0; attempt < 2 && good.length < PRACTICE_MIN; attempt++) {
        const raw = await ai("practice", practicePrompt(c, topic, PRACTICE_COUNT, [...avoid, ...good.map((q) => q.question)]), schema, 8000);
        good.push(...checkExercises(raw.questions, c, "practice", seen));
      }
      if (good.length < PRACTICE_MIN) throw new AiError(502, "ai_malformed", AI_MESSAGES.ai_malformed, true, "practice: too few valid exercises");
      return good.slice(0, PRACTICE_COUNT);
    });
    const id = await deps.store.savePractice(userId, adventureId, topic, c.adaptiveLevel, questions);
    return json(200, { practice: { id, topic, level: c.adaptiveLevel, questions } satisfies Practice, usage });
  }

  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    const fail = (status: number, codeName: string, message: string, retryable: boolean) => json(status, { error: { code: codeName, message, retryable } });
    if (req.method !== "POST") return fail(405, "invalid_request", "Use POST.", false);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deps.budgetMs);
    let action = "?";
    try {
      const raw = await req.text();
      if (raw.length > 8000) throw new HttpError(413, "invalid_request", "The message is too long.");
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(raw);
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("not an object");
      } catch {
        throw new HttpError(400, "invalid_request", "The request body must be a JSON object.");
      }
      action = String(body.action ?? "");
      const userId = await requireUser(req);
      if (action === "chat") return await chat(body, userId, controller.signal);
      if (action === "practice") return await practice(body, userId, controller.signal);
      throw new HttpError(400, "invalid_request", "Unknown action. Use chat or practice.");
    } catch (e) {
      if (e instanceof HttpError) return fail(e.status, e.code, e.message, e.retryable);
      if (e instanceof AiError) {
        log(`tutor ${action}: ${e.code} ${e.detail ?? e.message}`);
        return fail(e.status, e.code, AI_MESSAGES[e.code] ?? "Something went wrong while Lumi was thinking. Please try again.", e.retryable);
      }
      log(`tutor ${action}: unexpected error: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
      return fail(500, "internal", "Something went wrong on the server. Please try again.", true);
    } finally {
      clearTimeout(timer);
    }
  };
}
