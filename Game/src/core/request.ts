// What the player asks the AI World Creator for. Validated here and again on the server (validate.ts).
import { type Category, isValidModeSet } from "./learningModes";
export const KNOWLEDGE_LEVELS = ["Beginner", "Elementary", "Intermediate", "Advanced", "Expert"] as const;
export const DIFFICULTIES = ["Easy", "Medium", "Hard"] as const;
export const LANGUAGES: { code: string; label: string }[] = [
  { code: "English", label: "English" }, { code: "Arabic", label: "العربية (Arabic)" }, { code: "French", label: "Français (French)" },
  { code: "Spanish", label: "Español (Spanish)" }, { code: "German", label: "Deutsch (German)" }, { code: "Portuguese", label: "Português (Portuguese)" },
  { code: "Turkish", label: "Türkçe (Turkish)" }, { code: "Indonesian", label: "Bahasa Indonesia" },
];
export const REQUEST_LIMITS = { levels: [1, 8], missions: [1, 3], questions: [3, 6], finalQuestions: [3, 8] } as const;

export interface AdventureRequest {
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
  /** general topic, programming language or natural language (detected from the subject; the player can change it). */
  category: Category;
  /** Chosen learning modes (see learningModes.ts); empty for general topics. */
  modes: string[];
  /** The programming or natural language being learned ("" for general topics). */
  targetLanguage: string;
}

export const defaultRequest = (): AdventureRequest => ({
  subject: "", currentLevel: "Beginner", targetLevel: "Intermediate", language: "English", difficulty: "Medium",
  levelCount: 5, missionsPerLevel: 2, questionsPerMission: 4, finalQuestions: 5, notes: "",
  category: "general", modes: [], targetLanguage: "",
});

export function validateRequest(r: AdventureRequest): string[] {
  const e: string[] = [];
  const s = r.subject.trim();
  if (s.length < 2) e.push("Please enter a subject (at least 2 characters).");
  if (s.length > 120) e.push("The subject is too long (max 120 characters).");
  if (r.notes.length > 300) e.push("The extra notes are too long (max 300 characters).");
  const cur = KNOWLEDGE_LEVELS.indexOf(r.currentLevel as never), tgt = KNOWLEDGE_LEVELS.indexOf(r.targetLevel as never);
  if (cur < 0) e.push("Choose your current level.");
  if (tgt < 0) e.push("Choose a target level.");
  else if (cur >= 0 && tgt < cur) e.push("The target level should be at or above your current level.");
  if (!LANGUAGES.some((l) => l.code === r.language)) e.push("Choose a supported language.");
  if (!DIFFICULTIES.includes(r.difficulty as never)) e.push("Choose a difficulty.");
  const range = (v: number, [lo, hi]: readonly [number, number], label: string) => {
    if (!Number.isInteger(v) || v < lo || v > hi) e.push(`${label} must be ${lo}-${hi}.`);
  };
  range(r.levelCount, REQUEST_LIMITS.levels, "Number of levels");
  range(r.missionsPerLevel, REQUEST_LIMITS.missions, "Missions per level");
  range(r.questionsPerMission, REQUEST_LIMITS.questions, "Questions per mission");
  range(r.finalQuestions, REQUEST_LIMITS.finalQuestions, "Final challenge questions");
  if (!["general", "programming", "language"].includes(r.category)) e.push("Choose what kind of subject this is.");
  else if (!isValidModeSet(r.category, r.modes)) {
    e.push(r.category === "programming" ? "Choose what you want to practise: MCQ, Complete the Code, or both."
      : r.category === "language" ? "Choose at least one skill to learn." : "Learning modes apply only to programming and language subjects.");
  }
  if (r.category !== "general" && r.targetLanguage.trim().length > 40) e.push("The language name is too long.");
  return e;
}

export const requestBody = (r: AdventureRequest) => ({
  ...r, subject: r.subject.trim(), notes: r.notes.trim(),
  targetLanguage: r.category === "general" ? "" : (r.targetLanguage.trim() || r.subject.trim()).slice(0, 40),
  modes: r.category === "general" ? [] : [...r.modes],
});
