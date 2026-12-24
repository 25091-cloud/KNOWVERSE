// Parsing and validation of adventure JSON. Mirrors the Edge Function's validate.ts and the C# validator:
// hard errors reject the adventure; recoverable issues (difficulty, xpReward) are normalised.
// Nothing in an adventure is ever executed: it is only displayed as text.
import { type Adventure, type Difficulty, type Level, type Mission, type NpcInfo, type Question, type QuestionKind, totalQuestions } from "./types";
import { type Category, isValidModeSet, kindAllowed } from "./learningModes";
import { countBlanks, normCode, normSpeech, normText } from "./answers";
import { findDuplicates } from "./dedupe";

export const LIMITS = { levels: 20, missionsPerLevel: 8, questionsPerMission: 15, totalQuestions: 600, minXp: 5, maxXp: 50 };
const DIFFICULTIES: Difficulty[] = ["Easy", "Medium", "Hard"];

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Trims, normalises newlines and strips control characters (keeps \n and \t). */
export function cleanText(v: unknown, fallback = ""): string {
  if (typeof v !== "string") return typeof v === "number" ? String(v) : fallback;
  return v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
}

function int(v: unknown, fallback: number): number {
  if (typeof v === "number" && Number.isInteger(v)) return v;
  if (typeof v === "string" && /^-?\d+$/.test(v.trim())) return parseInt(v, 10);
  return fallback;
}

function parseNpc(v: unknown, mj: Json): NpcInfo {
  const n = obj(v);
  const npc: NpcInfo = {
    name: cleanText(n.name), role: cleanText(n.role), greeting: cleanText(n.greeting),
    offer: cleanText(n.offer), completion: cleanText(n.completion),
  };
  if (!npc.offer && typeof mj.npcDialogue === "string") npc.offer = cleanText(mj.npcDialogue);
  return npc;
}

const KINDS: QuestionKind[] = ["mcq", "code_completion", "fill_blank", "speaking"];

/** Code keeps its indentation: only line endings and control characters are cleaned, not inner spaces. */
function cleanCode(v: unknown): string {
  if (typeof v !== "string") return "";
  return v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/^\n+|\s+$/g, "");
}

/** answers: [["a","b"],["c"]] (accepted texts per blank); a flat ["a","b"] means one blank with two accepted texts. */
function parseAnswers(v: unknown): string[][] {
  const list = arr(v);
  if (list.length && list.every((x) => typeof x === "string")) return [list.map((x) => cleanText(x)).filter(Boolean)];
  return list.map((blank) => {
    const b = Array.isArray(blank) ? blank : arr(obj(blank).accepted);
    return b.map((x) => cleanText(x)).filter(Boolean);
  });
}

/** One stored question (adventures, tutor exercises, revision). Callers validate the result. */
export function parseQuestion(v: unknown): Question {
  const q = obj(v);
  const kind = cleanText(q.kind, "mcq").toLowerCase() as QuestionKind;
  return {
    kind: KINDS.includes(kind) ? kind : ("invalid" as QuestionKind),
    skill: cleanText(q.skill).toLowerCase(),
    text: cleanText(q.question),
    options: arr(q.options).map((o) => cleanText(o)),
    correctAnswerIndex: int(q.correctAnswerIndex, -1),
    code: cleanCode(q.code),
    template: kind === "code_completion" ? cleanCode(q.template) : cleanText(q.template),
    passage: cleanText(q.passage),
    audioText: cleanText(q.audioText),
    answers: parseAnswers(q.answers),
    explanation: cleanText(q.explanation),
    difficulty: cleanText(q.difficulty, "Medium") as Difficulty,
    xpReward: int(q.xpReward, 0),
  };
}

function parseMission(v: unknown, levelId: number, isFinal: boolean): Mission {
  const m = obj(v);
  return {
    id: isFinal ? 0 : int(m.id, 0), levelId, isFinal,
    title: cleanText(m.title), description: cleanText(m.description),
    npc: parseNpc(m.npc, m), questions: arr(m.questions).map(parseQuestion),
  };
}

/** Reads `{adventure:{...}}` or a bare adventure object. Never invents content: missing text stays empty. */
export function parseAdventure(raw: unknown): Adventure {
  const root = obj(raw);
  const a = root.adventure !== undefined ? obj(root.adventure) : root;
  if (Object.keys(a).length === 0) throw new Error("Adventure JSON must be an object");
  return {
    id: cleanText(a.id), schemaVersion: int(a.schemaVersion, 1),
    title: cleanText(a.title), subject: cleanText(a.subject), difficulty: cleanText(a.difficulty, "Beginner"),
    description: cleanText(a.description), language: cleanText(a.language, "English"),
    currentKnowledge: cleanText(a.currentKnowledge), targetLevel: cleanText(a.targetLevel),
    source: cleanText(a.source, "ai"), createdAt: cleanText(a.createdAt),
    learningObjectives: arr(a.learningObjectives).map((s) => cleanText(s)),
    category: (["general", "programming", "language"].includes(cleanText(a.category)) ? cleanText(a.category) : "general") as Category,
    modes: arr(a.modes).map((m) => cleanText(m).toLowerCase()).filter(Boolean),
    targetLanguage: cleanText(a.targetLanguage),
    speechLang: cleanText(a.speechLang),
    levels: arr(a.levels).map((lv): Level => {
      const l = obj(lv);
      const id = int(l.id, 0);
      return {
        id, title: cleanText(l.title), description: cleanText(l.description),
        topics: arr(l.topics).map((s) => cleanText(s)),
        missions: arr(l.missions).map((m) => parseMission(m, id, false)),
        finalChallenge: l.finalChallenge && typeof l.finalChallenge === "object" ? parseMission(l.finalChallenge, id, true) : null,
      };
    }),
  };
}

export function serializeAdventure(adv: Adventure): unknown {
  const mission = (m: Mission) => ({
    ...(m.isFinal ? {} : { id: m.id }), title: m.title, description: m.description, npc: { ...m.npc },
    questions: m.questions.map((q) => ({
      kind: q.kind, skill: q.skill, question: q.text, options: [...q.options], correctAnswerIndex: q.correctAnswerIndex,
      code: q.code, template: q.template, passage: q.passage, audioText: q.audioText, answers: q.answers.map((a) => [...a]),
      explanation: q.explanation, difficulty: q.difficulty, xpReward: q.xpReward,
    })),
  });
  return {
    adventure: {
      id: adv.id, schemaVersion: adv.schemaVersion, title: adv.title, subject: adv.subject, difficulty: adv.difficulty,
      description: adv.description, language: adv.language, currentKnowledge: adv.currentKnowledge,
      targetLevel: adv.targetLevel, source: adv.source, createdAt: adv.createdAt,
      learningObjectives: [...adv.learningObjectives],
      category: adv.category, modes: [...adv.modes], targetLanguage: adv.targetLanguage, speechLang: adv.speechLang,
      levels: adv.levels.map((l) => ({
        id: l.id, title: l.title, description: l.description, topics: [...l.topics],
        missions: l.missions.map(mission), ...(l.finalChallenge ? { finalChallenge: mission(l.finalChallenge) } : {}),
      })),
    },
  };
}

export interface ValidationResult { errors: string[]; warnings: string[]; valid: boolean }

export function defaultXp(d: string): number {
  return d === "Easy" ? 10 : d === "Hard" ? 30 : 20;
}

function text(r: ValidationResult, path: string, value: string, min: number, max: number) {
  const len = value.trim().length;
  if (len < min) r.errors.push(`${path}: ${min <= 1 ? "must not be empty" : `too short (min ${min} characters)`}`);
  else if (len > max) r.errors.push(`${path}: too long (${len} > ${max} characters)`);
}

export function validateQuestion(r: ValidationResult, q: Question, p: string, ctx?: { category: Category; modes: string[] }) {
  text(r, `${p}.question`, q.text, 5, 500);
  text(r, `${p}.explanation`, q.explanation, 5, 800);
  if (q.code.length > 1500) r.errors.push(`${p}.code: too long`);
  if (q.passage.length > 1500) r.errors.push(`${p}.passage: too long`);
  if (q.audioText.length > 600) r.errors.push(`${p}.audioText: too long`);
  if (!KINDS.includes(q.kind)) { r.errors.push(`${p}.kind: unknown question kind`); return; }
  if (ctx && !kindAllowed(ctx.category, ctx.modes, q.kind, q.skill)) {
    r.errors.push(`${p}: a ${q.kind} question for "${q.skill || "general"}" does not belong in a ${ctx.category} adventure with modes [${ctx.modes.join(", ")}]`);
  }
  if (q.skill === "reading" && q.passage.length < 40) r.errors.push(`${p}.passage: reading questions need a text to read`);
  if (q.skill === "listening" && q.audioText.length < 5) r.errors.push(`${p}.audioText: listening questions need a text to speak`);
  if (q.kind === "mcq") validateOptions(r, q, p);
  else validateTyped(r, q, p);
  const d = DIFFICULTIES.find((x) => x.toLowerCase() === (q.difficulty || "Medium").trim().toLowerCase());
  if (!d) r.warnings.push(`${p}.difficulty: unknown '${q.difficulty}', using Medium`);
  q.difficulty = d ?? "Medium";
  if (q.xpReward < LIMITS.minXp || q.xpReward > LIMITS.maxXp) {
    const fixed = q.xpReward <= 0 ? defaultXp(q.difficulty) : Math.max(LIMITS.minXp, Math.min(LIMITS.maxXp, q.xpReward));
    r.warnings.push(`${p}.xpReward: ${q.xpReward} outside ${LIMITS.minXp}-${LIMITS.maxXp}, using ${fixed}`);
    q.xpReward = fixed;
  }
}

function validateOptions(r: ValidationResult, q: Question, p: string) {
  if (q.options.length !== 4) r.errors.push(`${p}.options: exactly 4 options required (got ${q.options.length})`);
  else {
    const seen = new Set<string>();
    q.options.forEach((o, i) => {
      const t = o.trim();
      if (!t) r.errors.push(`${p}.options[${i}]: empty option`);
      else if (o.length > 200) r.errors.push(`${p}.options[${i}]: option too long`);
      else if (seen.has(t.toLowerCase())) r.errors.push(`${p}.options[${i}]: duplicate option`);
      seen.add(t.toLowerCase());
    });
  }
  if (!(q.correctAnswerIndex >= 0 && q.correctAnswerIndex <= 3)) {
    r.errors.push(`${p}.correctAnswerIndex: must be between 0 and 3 (got ${q.correctAnswerIndex})`);
  }
}

/** Typed kinds: a template with matching blanks and at least one usable accepted answer per blank. */
function validateTyped(r: ValidationResult, q: Question, p: string) {
  q.options = [];
  q.correctAnswerIndex = -1;
  if (q.kind === "speaking") {
    text(r, `${p}.template`, q.template, 2, 200);
    if (!q.answers.length || !q.answers[0].length) q.answers = [[q.template]];
    if (q.answers.length !== 1) r.errors.push(`${p}.answers: speaking has exactly one answer group`);
    else if (q.answers[0].some((a) => !normSpeech(a) || a.length > 200)) r.errors.push(`${p}.answers: invalid accepted phrase`);
    return;
  }
  text(r, `${p}.template`, q.template, 3, q.kind === "code_completion" ? 1500 : 600);
  const blanks = countBlanks(q.template);
  if (blanks < 1 || blanks > 4) r.errors.push(`${p}.template: needs 1-4 blanks written as ___ (got ${blanks})`);
  else if (q.answers.length !== blanks) r.errors.push(`${p}.answers: ${blanks} blank(s) but ${q.answers.length} answer group(s)`);
  const norm = q.kind === "code_completion" ? normCode : normText;
  q.answers.forEach((accepted, i) => {
    if (accepted.length < 1 || accepted.length > 6) r.errors.push(`${p}.answers[${i}]: 1-6 accepted answers required`);
    if (accepted.some((a) => !norm(a) || a.length > 200)) r.errors.push(`${p}.answers[${i}]: empty or too long accepted answer`);
  });
}

function validateMission(r: ValidationResult, m: Mission, p: string, ctx: { category: Category; modes: string[] }) {
  text(r, `${p}.title`, m.title, 2, 100);
  text(r, `${p}.description`, m.description, 0, 800);
  if (m.npc.name.length > 40) r.errors.push(`${p}.npc.name: too long`);
  for (const line of [m.npc.greeting, m.npc.offer, m.npc.completion]) {
    if (line.length > 600) r.errors.push(`${p}.npc: dialogue line too long`);
  }
  if (m.questions.length === 0) r.errors.push(`${p}.questions: at least one question is required`);
  if (m.questions.length > LIMITS.questionsPerMission) r.errors.push(`${p}.questions: at most ${LIMITS.questionsPerMission} questions`);
  m.questions.forEach((q, i) => validateQuestion(r, q, `${p}.questions[${i}]`, ctx));
}

/** Validates (and normalises) an adventure in place. Levels are sorted by id when valid. */
export function validateAdventure(adv: Adventure, requireFinalChallenge = true): ValidationResult {
  const r: ValidationResult = { errors: [], warnings: [], valid: false };
  text(r, "title", adv.title, 3, 80);
  text(r, "subject", adv.subject, 2, 120);
  text(r, "description", adv.description, 0, 800);
  if (!isValidModeSet(adv.category, adv.modes)) r.errors.push(`modes: [${adv.modes.join(", ")}] are not valid for a ${adv.category} adventure`);
  if (adv.category !== "general" && !adv.targetLanguage) r.errors.push("targetLanguage: required for programming and language adventures");
  const ctx = { category: adv.category, modes: adv.modes };
  if (adv.levels.length === 0) r.errors.push("levels: at least one level is required");
  if (adv.levels.length > LIMITS.levels) r.errors.push(`levels: at most ${LIMITS.levels} levels are allowed`);
  const levelIds = new Set<number>();
  adv.levels.forEach((level, li) => {
    const lp = `levels[${li}]`;
    if (level.id <= 0) r.errors.push(`${lp}.id: must be a positive integer`);
    else if (levelIds.has(level.id)) r.errors.push(`${lp}.id: duplicate level id ${level.id}`);
    levelIds.add(level.id);
    text(r, `${lp}.title`, level.title, 2, 80);
    text(r, `${lp}.description`, level.description, 0, 800);
    if (level.missions.length === 0) r.errors.push(`${lp}.missions: at least one mission is required`);
    if (level.missions.length > LIMITS.missionsPerLevel) r.errors.push(`${lp}.missions: at most ${LIMITS.missionsPerLevel} missions`);
    const missionIds = new Set<number>();
    level.missions.forEach((m, mi) => {
      const mp = `${lp}.missions[${mi}]`;
      if (m.id <= 0) r.errors.push(`${mp}.id: must be a positive integer`);
      else if (missionIds.has(m.id)) r.errors.push(`${mp}.id: duplicate mission id ${m.id}`);
      missionIds.add(m.id);
      m.levelId = level.id;
      m.isFinal = false;
      validateMission(r, m, mp, ctx);
    });
    if (!level.finalChallenge) {
      if (requireFinalChallenge) r.errors.push(`${lp}.finalChallenge: every level needs a final challenge`);
    } else {
      level.finalChallenge.isFinal = true;
      level.finalChallenge.levelId = level.id;
      level.finalChallenge.id = 0;
      validateMission(r, level.finalChallenge, `${lp}.finalChallenge`, ctx);
    }
  });
  // No question may repeat another anywhere in the adventure (same or nearly the same wording).
  const all: { q: Question; path: string }[] = [];
  adv.levels.forEach((l, li) => [...l.missions, ...(l.finalChallenge ? [l.finalChallenge] : [])].forEach((m) =>
    m.questions.forEach((q, qi) => all.push({ q, path: `levels[${li}].${m.isFinal ? "finalChallenge" : `mission ${m.id}`}.questions[${qi}]` }))));
  for (const [i, j] of findDuplicates(all.map((x) => x.q))) r.errors.push(`${all[i].path}: repeats ${all[j].path}`);
  const total = totalQuestions(adv);
  if (total > LIMITS.totalQuestions) r.errors.push(`adventure: too many questions (${total} > ${LIMITS.totalQuestions})`);
  r.valid = r.errors.length === 0;
  if (r.valid) adv.levels.sort((a, b) => a.id - b.id);
  return r;
}

/** Parse + validate in one step; throws with a readable summary when invalid. */
export function loadAdventure(raw: unknown): Adventure {
  const adv = parseAdventure(raw);
  const v = validateAdventure(adv);
  if (!v.valid) throw new Error(v.errors.slice(0, 5).join("\n") + (v.errors.length > 5 ? ` (+${v.errors.length - 5} more)` : ""));
  return adv;
}
