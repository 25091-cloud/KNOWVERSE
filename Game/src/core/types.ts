// Adventure data model. Same JSON shape as Documentation/AI_SCHEMA.md and the Edge Function output.

export type Difficulty = "Easy" | "Medium" | "Hard";

export interface Question {
  text: string;
  options: string[];
  correctAnswerIndex: number;
  explanation: string;
  difficulty: Difficulty;
  xpReward: number;
}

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
