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

/** Step 2: the full content of one mission or final challenge. */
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
}

export interface GeneratedMission {
  description: string;
  npc: { greeting: string; offer: string; completion: string };
  questions: GeneratedQuestion[];
}

// The stored / game format (matches Assets/Scripts/Core/Data/AdventureCodec.cs).
export interface Question extends GeneratedQuestion {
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
  levels: Level[];
}
