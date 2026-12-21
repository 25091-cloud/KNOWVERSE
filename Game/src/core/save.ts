// Everything persisted locally (versioned). Cloud sync mirrors the relevant parts into Supabase.
import { levelFromXp } from "./progression";
import { emptyRecord, type MissionRecord } from "./progress";

import type { SessionSnapshot } from "./quest";

export interface PendingSubmission {
  id: string; adventureId: string; missionKey: string; answers: number[];
  /** Typed answers per question (null for multiple choice); omitted for all-MCQ missions. */
  textAnswers?: (string[] | null)[];
  createdAt: string;
}

/** A mission in progress, saved after every answer so it can be resumed exactly after the game is closed. */
export interface SavedMission extends SessionSnapshot {
  adventureId: string;
  missionKey: string;
  /** Number of questions when it was saved (a changed mission is not resumed). */
  questionCount: number;
  startedAt: string;
  updatedAt: string;
}

/** A question the player has answered: used to ask the AI for new questions instead of repeats. */
export interface HistoryEntry {
  /** Fingerprint of the normalized question content (dedupe.ts). */
  f: string;
  /** Subject key (learningModes.subjectKey). */
  k: string;
  /** The question content, shortened. */
  t: string;
  /** The correct answer, shortened. */
  a: string;
}

export const HISTORY_LIMIT = 600;
export interface DailyStats { day: string; missions: number; correct: number; perfect: number }

export interface Settings {
  quality: "auto" | "low" | "medium" | "high";
  music: number;          // 0..1
  sfx: number;            // 0..1
  camSensitivity: number; // 0.4..2
  invertY: boolean;
  showFps: boolean;
}

export interface PlayerSave {
  version: number;
  username: string;
  heroId: string;
  totalXp: number;
  coins: number;
  totalCorrect: number;
  adventuresCreated: number;
  currentStreak: number;
  bestStreak: number;
  lastLearningDay: string;
  dailyCompleted: number;
  activeAdventureId: string;
  today: DailyStats;
  claimedRewards: string[];
  completedAdventures: string[];
  achievements: Record<string, string>;
  progress: Record<string, Record<string, MissionRecord>>;
  pendingSubmissions: PendingSubmission[];
  pendingClaims: string[];
  pendingAchievements: string[];
  seenTutorial: boolean;
  settings: Settings;
  activeMission: SavedMission | null;
  questionHistory: HistoryEntry[];
}

export const SAVE_VERSION = 2;

export const defaultSettings = (): Settings => ({ quality: "auto", music: 0.5, sfx: 0.9, camSensitivity: 1, invertY: false, showFps: false });

export function newSave(): PlayerSave {
  return {
    version: SAVE_VERSION, username: "", heroId: "", totalXp: 0, coins: 0, totalCorrect: 0, adventuresCreated: 0,
    currentStreak: 0, bestStreak: 0, lastLearningDay: "", dailyCompleted: 0, activeAdventureId: "",
    today: { day: "", missions: 0, correct: 0, perfect: 0 }, claimedRewards: [], completedAdventures: [],
    achievements: {}, progress: {}, pendingSubmissions: [], pendingClaims: [], pendingAchievements: [],
    seenTutorial: false, settings: defaultSettings(), activeMission: null, questionHistory: [],
  };
}

export const playerLevel = (s: PlayerSave) => levelFromXp(s.totalXp);

export function progressFor(s: PlayerSave, adventureId: string): Record<string, MissionRecord> {
  return (s.progress[adventureId] ??= {});
}

export function completedMissionCount(s: PlayerSave): number {
  let n = 0;
  for (const adv of Object.values(s.progress)) for (const r of Object.values(adv)) if (r.passed) n++;
  return n;
}

// ---------------------------------------------------------------- serialization (defensive)
const num = (v: unknown, d = 0, min = -Infinity, max = Infinity) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d;
const str = (v: unknown, d = "") => (typeof v === "string" ? v : d);
const bool = (v: unknown, d = false) => (typeof v === "boolean" ? v : d);
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function serializeSave(s: PlayerSave): string { return JSON.stringify(s); }

/** Reads a save written by any earlier version; unknown or broken fields fall back to defaults. */
export function parseSave(json: string): PlayerSave {
  const base = newSave();
  let o: Record<string, unknown>;
  try { o = rec(JSON.parse(json)); } catch { return base; }
  const t = rec(o.today), st = rec(o.settings), ds = defaultSettings();
  const quality = ["auto", "low", "medium", "high"].includes(st.quality as string) ? (st.quality as Settings["quality"]) : ds.quality;
  const progress: PlayerSave["progress"] = {};
  for (const [adv, recs] of Object.entries(rec(o.progress))) {
    const d: Record<string, MissionRecord> = {};
    for (const [key, raw] of Object.entries(rec(recs))) {
      const r = rec(raw), e = emptyRecord();
      d[key] = {
        bestCorrect: num(r.bestCorrect, 0, 0), total: num(r.total, 0, 0), passed: bool(r.passed), bestXp: num(r.bestXp, 0, 0),
        bestCoins: num(r.bestCoins, 0, 0), attempts: num(r.attempts, 0, 0), lastPlayed: str(r.lastPlayed, e.lastPlayed),
      };
    }
    progress[adv] = d;
  }
  const achievements: Record<string, string> = {};
  for (const [k, v] of Object.entries(rec(o.achievements))) achievements[k] = str(v);
  const pending = Array.isArray(o.pendingSubmissions) ? o.pendingSubmissions : [];
  const texts = (v: unknown): (string[] | null)[] => (Array.isArray(v) ? v.map((t) => (Array.isArray(t) ? t.map((x) => str(x)) : null)) : []);
  const am = rec(o.activeMission);
  const activeMission: SavedMission | null = typeof am.missionKey === "string" && typeof am.adventureId === "string" && Array.isArray(am.answers)
    ? {
      adventureId: str(am.adventureId), missionKey: str(am.missionKey), seed: num(am.seed, 1) >>> 0, index: num(am.index, 0, 0),
      state: am.state === "showingFeedback" ? "showingFeedback" : "awaitingAnswer",
      answers: (am.answers as unknown[]).map((a) => num(a, -1)), texts: texts(am.texts),
      correct: Array.isArray(am.correct) ? am.correct.map((c) => c === true) : [],
      questionCount: num(am.questionCount, 0, 0), startedAt: str(am.startedAt), updatedAt: str(am.updatedAt),
    }
    : null;
  const history = (Array.isArray(o.questionHistory) ? o.questionHistory : []).map(rec)
    .filter((e) => typeof e.f === "string" && typeof e.k === "string")
    .map((e) => ({ f: str(e.f), k: str(e.k), t: str(e.t).slice(0, 220), a: str(e.a).slice(0, 80) })).slice(-HISTORY_LIMIT);
  return {
    version: SAVE_VERSION,
    username: str(o.username).slice(0, 24), heroId: str(o.heroId),
    totalXp: num(o.totalXp, 0, 0), coins: num(o.coins, 0, 0), totalCorrect: num(o.totalCorrect, 0, 0),
    adventuresCreated: num(o.adventuresCreated, 0, 0), currentStreak: num(o.currentStreak, 0, 0), bestStreak: num(o.bestStreak, 0, 0),
    lastLearningDay: str(o.lastLearningDay), dailyCompleted: num(o.dailyCompleted, 0, 0), activeAdventureId: str(o.activeAdventureId),
    today: { day: str(t.day), missions: num(t.missions, 0, 0), correct: num(t.correct, 0, 0), perfect: num(t.perfect, 0, 0) },
    claimedRewards: strs(o.claimedRewards), completedAdventures: strs(o.completedAdventures), achievements, progress,
    pendingSubmissions: pending.map(rec).filter((p) => typeof p.id === "string" && typeof p.missionKey === "string").map((p) => ({
      id: str(p.id), adventureId: str(p.adventureId), missionKey: str(p.missionKey),
      answers: Array.isArray(p.answers) ? p.answers.map((a) => num(a, -1)) : [], createdAt: str(p.createdAt),
      ...(Array.isArray(p.textAnswers) ? { textAnswers: texts(p.textAnswers) } : {}),
    })),
    pendingClaims: strs(o.pendingClaims), pendingAchievements: strs(o.pendingAchievements), seenTutorial: bool(o.seenTutorial),
    settings: {
      quality, music: num(st.music, ds.music, 0, 1), sfx: num(st.sfx, ds.sfx, 0, 1),
      camSensitivity: num(st.camSensitivity, ds.camSensitivity, 0.4, 2), invertY: bool(st.invertY), showFps: bool(st.showFps),
    },
    activeMission, questionHistory: history,
  };
}
