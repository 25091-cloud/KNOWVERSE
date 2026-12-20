// Validation and normalisation. Mirrors Assets/Scripts/Core/Data/AdventureValidator.cs and AdventureRequest.cs,
// so anything this function returns is also accepted by the game (which validates again before playing).

import type {
  Adventure,
  GeneratedMission,
  GeneratedQuestion,
  Level,
  Mission,
  Outline,
  OutlineLevel,
  Question,
} from "./schema.ts";

export const KNOWLEDGE_LEVELS = ["Beginner", "Elementary", "Intermediate", "Advanced", "Expert"];
export const DIFFICULTIES = ["Easy", "Medium", "Hard"];
export const LANGUAGES = ["English", "Arabic", "French", "Spanish", "German", "Portuguese", "Turkish", "Indonesian"];
export const XP_BY_DIFFICULTY: Record<string, number> = { Easy: 10, Medium: 20, Hard: 30 };

export const LIMITS = {
  levels: [1, 8],
  missions: [1, 3],
  questions: [3, 6],
  finalQuestions: [3, 8],
  maxTotalQuestions: 600, // AdventureValidator.MaxTotalQuestions
} as const;

export class ValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(issues.slice(0, 5).join("; ") + (issues.length > 5 ? ` (+${issues.length - 5} more)` : ""));
  }
}

export interface GenerationRequest {
  subject: string;
  currentLevel: string;
  targetLevel: string;
  language: string;
  difficulty: string;
  levelCount: number;
  missionsPerLevel: number;
  questionsPerMission: number;
  finalQuestions: number;
  notes: string;
}

function isInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v);
}

/** Removes control characters (except newlines/tabs) and trims. */
export function cleanText(v: unknown): string {
  if (typeof v !== "string") return "";
  // deno-lint-ignore no-control-regex
  return v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
}

/** Validates the player's request (same rules as AdventureRequest.Validate in the game). */
export function parseRequest(raw: unknown): GenerationRequest {
  const r = (raw ?? {}) as Record<string, unknown>;
  const req: GenerationRequest = {
    subject: cleanText(r.subject),
    currentLevel: cleanText(r.currentLevel) || "Beginner",
    targetLevel: cleanText(r.targetLevel) || "Intermediate",
    language: cleanText(r.language) || "English",
    difficulty: cleanText(r.difficulty) || "Medium",
    levelCount: isInt(r.levelCount) ? r.levelCount : 5,
    missionsPerLevel: isInt(r.missionsPerLevel) ? r.missionsPerLevel : 2,
    questionsPerMission: isInt(r.questionsPerMission) ? r.questionsPerMission : 4,
    finalQuestions: isInt(r.finalQuestions) ? r.finalQuestions : 5,
    notes: cleanText(r.notes),
  };
  const e: string[] = [];
  if (req.subject.length < 2) e.push("Please enter a subject (at least 2 characters).");
  if (req.subject.length > 120) e.push("The subject is too long (max 120 characters).");
  if (req.notes.length > 300) e.push("The extra notes are too long (max 300 characters).");
  const cur = KNOWLEDGE_LEVELS.indexOf(req.currentLevel), tgt = KNOWLEDGE_LEVELS.indexOf(req.targetLevel);
  if (cur < 0) e.push("Choose your current level.");
  if (tgt < 0) e.push("Choose a target level.");
  else if (cur >= 0 && tgt < cur) e.push("The target level should be at or above your current level.");
  if (!LANGUAGES.includes(req.language)) e.push("Choose a supported language.");
  if (!DIFFICULTIES.includes(req.difficulty)) e.push("Choose a difficulty.");
  const range = (v: number, [lo, hi]: readonly [number, number], label: string) => {
    if (v < lo || v > hi) e.push(`${label} must be ${lo}-${hi}.`);
  };
  range(req.levelCount, LIMITS.levels, "Number of levels");
  range(req.missionsPerLevel, LIMITS.missions, "Missions per level");
  range(req.questionsPerMission, LIMITS.questions, "Questions per mission");
  range(req.finalQuestions, LIMITS.finalQuestions, "Final challenge questions");
  if (e.length) throw new ValidationError(e);
  return req;
}

// ---------------------------------------------------------------- AI output checks

function textIssue(issues: string[], path: string, value: string, min: number, max: number) {
  const len = value.trim().length;
  if (len < min) issues.push(`${path}: ${min <= 1 ? "must not be empty" : `too short (min ${min})`}`);
  else if (len > max) issues.push(`${path}: too long (${len} > ${max})`);
}

/** Checks the outline and trims extra levels/missions. Throws ValidationError when something is missing. */
export function checkOutline(raw: Outline, req: GenerationRequest): Outline {
  const issues: string[] = [];
  const outline: Outline = {
    title: cleanText(raw.title),
    description: cleanText(raw.description),
    subject: cleanText(raw.subject) || req.subject,
    learningObjectives: (raw.learningObjectives ?? []).map(cleanText).filter(Boolean).slice(0, 12),
    levels: [],
  };
  textIssue(issues, "title", outline.title, 3, 80);
  textIssue(issues, "description", outline.description, 0, 800);
  if ((raw.levels ?? []).length < req.levelCount) {
    issues.push(`levels: expected ${req.levelCount}, got ${(raw.levels ?? []).length}`);
  }
  (raw.levels ?? []).slice(0, req.levelCount).forEach((l: OutlineLevel, i: number) => {
    const level: OutlineLevel = {
      title: cleanText(l.title),
      description: cleanText(l.description),
      topics: (l.topics ?? []).map(cleanText).filter(Boolean).slice(0, 8),
      missions: (l.missions ?? []).slice(0, req.missionsPerLevel).map((m) => ({
        title: cleanText(m.title),
        focus: cleanText(m.focus),
        npcName: cleanText(m.npcName),
        npcRole: cleanText(m.npcRole),
      })),
      finalChallenge: {
        title: cleanText(l.finalChallenge?.title) || "Final Challenge",
        guardianName: cleanText(l.finalChallenge?.guardianName),
        guardianRole: cleanText(l.finalChallenge?.guardianRole),
      },
    };
    textIssue(issues, `levels[${i}].title`, level.title, 2, 80);
    if ((l.missions ?? []).length < req.missionsPerLevel) {
      issues.push(`levels[${i}].missions: expected ${req.missionsPerLevel}, got ${(l.missions ?? []).length}`);
    }
    level.missions.forEach((m, j) => {
      textIssue(issues, `levels[${i}].missions[${j}].title`, m.title, 2, 100);
      textIssue(issues, `levels[${i}].missions[${j}].npcName`, m.npcName, 1, 40);
    });
    textIssue(issues, `levels[${i}].finalChallenge.guardianName`, level.finalChallenge.guardianName, 1, 40);
    outline.levels.push(level);
  });
  if (issues.length) throw new ValidationError(issues);
  return outline;
}

function normalizeDifficulty(d: unknown): "Easy" | "Medium" | "Hard" {
  const s = cleanText(d).toLowerCase();
  return s === "easy" ? "Easy" : s === "hard" ? "Hard" : "Medium";
}

/**
 * Validates one generated question: exactly 4 distinct non-empty options, an answer index 0-3, and non-empty
 * question/explanation within the game's limits. Then shuffles the options (models favour early positions),
 * keeping correctAnswerIndex pointing at the same answer, and assigns XP from the difficulty.
 */
export function checkQuestion(q: GeneratedQuestion, path: string, issues: string[], random: () => number): Question | null {
  const question = cleanText(q.question);
  const explanation = cleanText(q.explanation);
  const options = (q.options ?? []).map(cleanText);
  const before = issues.length;
  textIssue(issues, `${path}.question`, question, 5, 500);
  textIssue(issues, `${path}.explanation`, explanation, 5, 800);
  if (options.length !== 4) issues.push(`${path}.options: exactly 4 options required (got ${options.length})`);
  else {
    const seen = new Set<string>();
    options.forEach((o, i) => {
      if (!o) issues.push(`${path}.options[${i}]: empty option`);
      else if (o.length > 200) issues.push(`${path}.options[${i}]: option too long`);
      else if (seen.has(o.toLowerCase())) issues.push(`${path}.options[${i}]: duplicate option`);
      seen.add(o.toLowerCase());
    });
  }
  if (!isInt(q.correctAnswerIndex) || q.correctAnswerIndex < 0 || q.correctAnswerIndex > 3) {
    issues.push(`${path}.correctAnswerIndex: must be between 0 and 3 (got ${q.correctAnswerIndex})`);
  }
  if (issues.length > before) return null;

  const correct = options[q.correctAnswerIndex];
  const shuffled = [...options];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const difficulty = normalizeDifficulty(q.difficulty);
  return {
    question,
    options: shuffled,
    correctAnswerIndex: shuffled.indexOf(correct),
    explanation,
    difficulty,
    xpReward: XP_BY_DIFFICULTY[difficulty],
  };
}

/** Builds a game mission from generated content. Throws ValidationError when anything is invalid. */
export function buildMission(
  generated: GeneratedMission,
  meta: { id?: number; title: string; npcName: string; npcRole: string; expectedQuestions: number; path: string },
  random: () => number = Math.random,
): Mission {
  const issues: string[] = [];
  const raw = generated.questions ?? [];
  if (raw.length < meta.expectedQuestions) {
    issues.push(`${meta.path}.questions: expected ${meta.expectedQuestions}, got ${raw.length}`);
  }
  const questions = raw.slice(0, meta.expectedQuestions)
    .map((q, i) => checkQuestion(q, `${meta.path}.questions[${i}]`, issues, random))
    .filter((q): q is Question => q !== null);
  const npc = {
    name: cleanText(meta.npcName).slice(0, 40),
    role: cleanText(meta.npcRole).slice(0, 60),
    greeting: cleanText(generated.npc?.greeting),
    offer: cleanText(generated.npc?.offer),
    completion: cleanText(generated.npc?.completion),
  };
  for (const [k, v] of Object.entries({ greeting: npc.greeting, offer: npc.offer, completion: npc.completion })) {
    textIssue(issues, `${meta.path}.npc.${k}`, v, 1, 600);
  }
  const description = cleanText(generated.description);
  textIssue(issues, `${meta.path}.description`, description, 0, 800);
  if (issues.length) throw new ValidationError(issues);
  const mission: Mission = { title: meta.title, description, npc, questions };
  return meta.id === undefined ? mission : { id: meta.id, ...mission };
}

/** Final whole-adventure check, identical in spirit to AdventureValidator.Validate(adv, requireFinalChallenge: true). */
export function validateAdventure(adv: Adventure): string[] {
  const issues: string[] = [];
  textIssue(issues, "title", adv.title, 3, 80);
  textIssue(issues, "subject", adv.subject, 2, 120);
  textIssue(issues, "description", adv.description, 0, 800);
  if (!adv.levels.length) issues.push("levels: at least one level is required");
  if (adv.levels.length > 20) issues.push("levels: at most 20");
  let total = 0;
  const levelIds = new Set<number>();
  adv.levels.forEach((l: Level, li) => {
    const lp = `levels[${li}]`;
    if (!isInt(l.id) || l.id <= 0) issues.push(`${lp}.id: must be a positive integer`);
    else if (levelIds.has(l.id)) issues.push(`${lp}.id: duplicate`);
    levelIds.add(l.id);
    textIssue(issues, `${lp}.title`, l.title, 2, 80);
    if (!l.missions.length || l.missions.length > 8) issues.push(`${lp}.missions: 1-8 required`);
    const missionIds = new Set<number>();
    const all: Mission[] = [...l.missions, l.finalChallenge];
    l.missions.forEach((m, mi) => {
      if (!isInt(m.id) || (m.id as number) <= 0) issues.push(`${lp}.missions[${mi}].id: must be a positive integer`);
      else if (missionIds.has(m.id as number)) issues.push(`${lp}.missions[${mi}].id: duplicate`);
      missionIds.add(m.id as number);
    });
    if (!l.finalChallenge) issues.push(`${lp}.finalChallenge: every level needs a final challenge`);
    all.forEach((m, mi) => {
      if (!m) return;
      const mp = `${lp}.mission${mi}`;
      textIssue(issues, `${mp}.title`, m.title, 2, 100);
      if (m.npc.name.length > 40) issues.push(`${mp}.npc.name: too long`);
      if (!m.questions.length || m.questions.length > 15) issues.push(`${mp}.questions: 1-15 required`);
      m.questions.forEach((q, qi) => {
        total++;
        const qp = `${mp}.questions[${qi}]`;
        textIssue(issues, `${qp}.question`, q.question, 5, 500);
        textIssue(issues, `${qp}.explanation`, q.explanation, 5, 800);
        if (q.options.length !== 4) issues.push(`${qp}.options: exactly 4 required`);
        if (new Set(q.options.map((o) => o.trim().toLowerCase())).size !== q.options.length) issues.push(`${qp}.options: duplicates`);
        if (q.options.some((o) => !o.trim())) issues.push(`${qp}.options: empty option`);
        if (!isInt(q.correctAnswerIndex) || q.correctAnswerIndex < 0 || q.correctAnswerIndex > 3) {
          issues.push(`${qp}.correctAnswerIndex: must be 0-3`);
        }
        if (q.xpReward < 5 || q.xpReward > 50) issues.push(`${qp}.xpReward: must be 5-50`);
      });
    });
  });
  if (total > LIMITS.maxTotalQuestions) issues.push(`adventure: too many questions (${total})`);
  return issues;
}
