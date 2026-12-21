// JSON schemas for structured outputs (Claude output_config.format, Gemini responseJsonSchema).
// Structured outputs guarantee the SHAPE (required keys, types, enums, no extra keys). Counts and lengths
// (exactly 4 options, answer index 0-3, text limits, number of levels/questions) are not expressed here;
// they are enforced by validate.ts, which rejects or repairs anything out of range.

const str = { type: "string" } as const;
const strList = { type: "array", items: str } as const;

function object(properties: Record<string, unknown>) {
  return {
    type: "object",
    additionalProperties: false,
    required: Object.keys(properties),
    properties,
  };
}

/** Step 1: the adventure outline (titles, plans and characters for every level). */
export const outlineSchema = object({
  suitable: { type: "boolean" },
  unsuitableReason: str,
  title: str,
  description: str,
  subject: str,
  learningObjectives: strList,
  levels: {
    type: "array",
    items: object({
      title: str,
      description: str,
      topics: strList,
      missions: {
        type: "array",
        items: object({
          title: str,
          focus: str,
          npcName: str,
          npcRole: str,
        }),
      },
      finalChallenge: object({
        title: str,
        guardianName: str,
        guardianRole: str,
      }),
    }),
  },
});

/** Step 2: the full content of one mission or final challenge (general topics: multiple choice only). */
export const missionSchema = object({
  description: str,
  npc: object({
    greeting: str,
    offer: str,
    completion: str,
  }),
  questions: {
    type: "array",
    items: object({
      question: str,
      options: strList,
      correctAnswerIndex: { type: "integer" },
      explanation: str,
      difficulty: { type: "string", enum: ["Easy", "Medium", "Hard"] },
    }),
  },
});

/** Question kinds each learning mode may use (the same table as MODES in modes.ts). */
function kindsFor(modes: readonly string[]): string[] {
  const table: Record<string, string[]> = {
    mcq: ["mcq"], code: ["code_completion"], writing: ["fill_blank"], speaking: ["speaking"],
    reading: ["mcq"], listening: ["mcq"], grammar: ["mcq", "fill_blank"], vocabulary: ["mcq", "fill_blank"],
  };
  return [...new Set(modes.flatMap((m) => table[m] ?? []))];
}

/**
 * One exercise of a programming or language adventure. The enums allow only the kinds and skills the player chose,
 * so the model cannot mix programming and natural-language exercises. Every field is required (some providers need
 * that); fields a kind does not use are empty.
 */
export function exerciseSchema(modes: readonly string[]) {
  return object({
    skill: { type: "string", enum: [...modes] },
    kind: { type: "string", enum: kindsFor(modes) },
    question: str,
    code: str,
    passage: str,
    audioText: str,
    template: str,
    blanks: { type: "array", items: object({ accepted: strList }) },
    options: strList,
    correctAnswerIndex: { type: "integer" },
    explanation: str,
    difficulty: { type: "string", enum: ["Easy", "Medium", "Hard"] },
  });
}

/** The mission schema for a request: the classic multiple-choice one for general topics, else with exercises. */
export function missionSchemaFor(category: string, modes: readonly string[]) {
  if (category === "general" || !modes.length) return missionSchema;
  return object({
    description: str,
    npc: object({ greeting: str, offer: str, completion: str }),
    questions: { type: "array", items: exerciseSchema(modes) },
  });
}

/** Replacement questions for ones rejected as repeats. */
export function replacementSchemaFor(category: string, modes: readonly string[]) {
  return object({ questions: missionSchemaFor(category, modes).properties.questions });
}

// ---------------------------------------------------------------- TypeScript shapes

export interface OutlineMission {
  title: string;
  focus: string;
  npcName: string;
  npcRole: string;
}

export interface OutlineLevel {
  title: string;
  description: string;
  topics: string[];
  missions: OutlineMission[];
  finalChallenge: { title: string; guardianName: string; guardianRole: string };
}

export interface Outline {
  suitable?: boolean;
  unsuitableReason?: string;
  title: string;
  description: string;
  subject: string;
  learningObjectives: string[];
  levels: OutlineLevel[];
}

export interface GeneratedQuestion {
  question: string;
  options: string[];
  correctAnswerIndex: number;
  explanation: string;
  difficulty: "Easy" | "Medium" | "Hard";
  // Programming and language adventures only:
  skill?: string;
  kind?: string;
  code?: string;
  passage?: string;
  audioText?: string;
  template?: string;
  blanks?: Array<{ accepted: string[] }>;
}

export interface GeneratedMission {
  description: string;
  npc: { greeting: string; offer: string; completion: string };
  questions: GeneratedQuestion[];
}

// The stored / game format (Game/src/core/adventure.ts serializeAdventure; general adventures also match the Unity
// AdventureCodec.cs, which ignores the extra fields).
export interface Question {
  kind: string;
  skill: string;
  question: string;
  options: string[];
  correctAnswerIndex: number;
  code: string;
  template: string;
  passage: string;
  audioText: string;
  /** Accepted answers per blank (typed kinds); empty for multiple choice. */
  answers: string[][];
  explanation: string;
  difficulty: "Easy" | "Medium" | "Hard";
  xpReward: number;
}

export interface Npc {
  name: string;
  role: string;
  greeting: string;
  offer: string;
  completion: string;
}

export interface Mission {
  id?: number;
  title: string;
  description: string;
  npc: Npc;
  questions: Question[];
}

export interface Level {
  id: number;
  title: string;
  description: string;
  topics: string[];
  missions: Mission[];
  finalChallenge: Mission;
}

export interface Adventure {
  schemaVersion: number;
  title: string;
  subject: string;
  difficulty: string;
  description: string;
  language: string;
  currentKnowledge: string;
  targetLevel: string;
  source: string;
  createdAt: string;
  learningObjectives: string[];
  category?: string;
  modes?: string[];
  targetLanguage?: string;
  speechLang?: string;
  levels: Level[];
}
