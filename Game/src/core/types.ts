// Adventure data model. Same JSON shape as Documentation/AI_SCHEMA.md and the Edge Function output.

export type Difficulty = "Easy" | "Medium" | "Hard";

/**
 * How a question is answered.
 * - mcq: pick one of four options (correctAnswerIndex).
 * - code_completion: type the missing parts of `template` (code); every ___ is one blank, `answers[i]` lists the
 *   accepted text for blank i. Checked by comparison only: code is never executed.
 * - fill_blank: the same for a sentence (writing, grammar, vocabulary).
 * - speaking: say (or type) the phrase in `template`; `answers[0]` lists the accepted phrases.
 */
export type QuestionKind = "mcq" | "code_completion" | "fill_blank" | "speaking";

export interface Question {
  kind: QuestionKind;
  /** The learning mode this exercise trains (mcq, code, writing, speaking, reading, listening, grammar, vocabulary) or "". */
  skill: string;
  text: string;
  options: string[];
  correctAnswerIndex: number;
  /** A code snippet shown with an mcq question (programming). */
  code: string;
  /** The code or sentence with ___ blanks (typed kinds), or the phrase to say (speaking). */
  template: string;
  /** A text to read before answering (reading). */
  passage: string;
  /** A text spoken aloud by text-to-speech before answering (listening); shown only after answering. */
  audioText: string;
  /** Accepted answers per blank for the typed kinds. */
  answers: string[][];
  explanation: string;
  difficulty: Difficulty;
  xpReward: number;
}

export const isTyped = (q: Pick<Question, "kind">) => q.kind !== "mcq";

export interface NpcInfo {
  name: string;
  role: string;
  greeting: string;
  offer: string;
  completion: string;
}

export interface Mission {
  id: number;          // 0 for final challenges
  levelId: number;
  isFinal: boolean;
  title: string;
  description: string;
  npc: NpcInfo;
  questions: Question[];
}

export interface Level {
  id: number;
  title: string;
  description: string;
  topics: string[];
  missions: Mission[];
  finalChallenge: Mission | null;
}

export interface Adventure {
  id: string;
  schemaVersion: number;
  title: string;
  subject: string;
  difficulty: string;
  description: string;
  language: string;
  currentKnowledge: string;
  targetLevel: string;
  source: "ai" | "starter" | "mock" | string;
  createdAt: string;
  learningObjectives: string[];
  /** general (any topic, multiple choice), programming or language (a natural language). */
  category: "general" | "programming" | "language";
  /** Learning modes the player chose (see learningModes.ts); empty for general topics. */
  modes: string[];
  /** The programming or natural language being learned, e.g. "Python" or "French" ("" for general topics). */
  targetLanguage: string;
  /** BCP-47 code for text-to-speech and speech recognition, e.g. "fr-FR" ("" when unknown). */
  speechLang: string;
  levels: Level[];
}

/** Stable key used for progress records, database rows and NPC assignment (same as the server). */
export function missionKey(m: Pick<Mission, "isFinal" | "levelId" | "id">): string {
  return m.isFinal ? `L${m.levelId}-FINAL` : `L${m.levelId}-M${m.id}`;
}

export function allMissions(level: Level): Mission[] {
  return level.finalChallenge ? [...level.missions, level.finalChallenge] : [...level.missions];
}

export function findMission(adv: Adventure, key: string): Mission | null {
  for (const l of adv.levels) for (const m of allMissions(l)) if (missionKey(m) === key) return m;
  return null;
}

export function totalQuestions(adv: Adventure): number {
  let n = 0;
  for (const l of adv.levels) for (const m of allMissions(l)) n += m.questions.length;
  return n;
}

export function totalMissions(adv: Adventure): number {
  return adv.levels.reduce((n, l) => n + l.missions.length + (l.finalChallenge ? 1 : 0), 0);
}
