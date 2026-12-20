// Daily challenges, learning streaks and achievements. Days are UTC so client and server always agree
// (same formula as SQL kv_daily_challenge).
import { playerLevel, completedMissionCount, type DailyStats, type PlayerSave } from "./save";

export type DailyType = "missions" | "correct" | "perfect";
export interface DailyChallenge { day: string; type: DailyType; target: number; rewardXp: number; rewardCoins: number; key: string; title: string }

const EPOCH = Date.UTC(2020, 0, 1);
export const dayKey = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n));

export function challengeFor(now: Date): DailyChallenge {
  const dayNumber = Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - EPOCH) / 86400000);
  const type: DailyType = (["missions", "correct", "perfect"] as const)[((dayNumber % 3) + 3) % 3];
  const target = type === "missions" ? 2 : type === "correct" ? 12 : 1;
  const day = dayKey(now);
  const title = type === "missions" ? `Complete ${target} missions today` : type === "correct" ? `Answer ${target} questions correctly today` : "Score a perfect mission today";
  return { day, type, target, rewardXp: 30, rewardCoins: 50, key: `daily:${day}`, title };
}

export function challengeValue(c: DailyChallenge, stats: DailyStats): number {
  if (stats.day !== c.day) return 0;
  return c.type === "missions" ? stats.missions : c.type === "correct" ? stats.correct : stats.perfect;
}

export function ensureToday(s: PlayerSave, now: Date) {
  const today = dayKey(now);
  if (s.today.day !== today) s.today = { day: today, missions: 0, correct: 0, perfect: 0 };
}

/** Updates the streak for a learning activity (a passed mission) on `now`. */
export function registerLearningDay(s: PlayerSave, now: Date) {
  const today = dayKey(now);
  if (s.lastLearningDay === today) return;
  const yesterday = dayKey(addDays(now, -1));
  s.currentStreak = s.lastLearningDay === yesterday ? s.currentStreak + 1 : 1;
  s.bestStreak = Math.max(s.bestStreak, s.currentStreak);
  s.lastLearningDay = today;
}

/** Streak shown to the player: drops to 0 once a full day was missed. */
export function visibleStreak(s: PlayerSave, now: Date): number {
  if (!s.lastLearningDay) return 0;
  return s.lastLearningDay === dayKey(now) || s.lastLearningDay === dayKey(addDays(now, -1)) ? s.currentStreak : 0;
}

export interface AchievementContext { save: PlayerSave; regionsUnlocked: number; totalRegions: number; lastPerfect: boolean; lastFinalPassed: boolean }
export interface AchievementDef { id: string; title: string; description: string; icon: string; test: (c: AchievementContext) => boolean }

/** Same ids as the server's unlock_achievement checks. */
export const ACHIEVEMENTS: AchievementDef[] = [
  { id: "first_steps", title: "First Steps", description: "Complete your first mission.", icon: "👣", test: (c) => completedMissionCount(c.save) >= 1 },
  { id: "perfect_score", title: "Flawless Mind", description: "Answer every question of a mission correctly.", icon: "💎", test: (c) => c.lastPerfect },
  { id: "challenge_champion", title: "Guardian's Respect", description: "Pass a level's final challenge.", icon: "🛡️", test: (c) => c.lastFinalPassed },
  { id: "scholar_10", title: "Dedicated Scholar", description: "Complete 10 missions.", icon: "📘", test: (c) => completedMissionCount(c.save) >= 10 },
  { id: "scholar_50", title: "Grand Scholar", description: "Complete 50 missions.", icon: "📚", test: (c) => completedMissionCount(c.save) >= 50 },
  { id: "quiz_master_100", title: "Quiz Master", description: "Answer 100 questions correctly.", icon: "🧠", test: (c) => c.save.totalCorrect >= 100 },
  { id: "level_5", title: "Rising Star", description: "Reach player level 5.", icon: "⭐", test: (c) => playerLevel(c.save) >= 5 },
  { id: "level_10", title: "Seasoned Hero", description: "Reach player level 10.", icon: "🌟", test: (c) => playerLevel(c.save) >= 10 },
  { id: "adventurer", title: "Adventure Complete", description: "Finish an entire adventure.", icon: "🏆", test: (c) => c.save.completedAdventures.length >= 1 },
  { id: "creator", title: "World Creator", description: "Create your first AI adventure.", icon: "✨", test: (c) => c.save.adventuresCreated >= 1 },
  { id: "streak_3", title: "On Fire", description: "Learn 3 days in a row.", icon: "🔥", test: (c) => c.save.bestStreak >= 3 },
  { id: "streak_7", title: "Unstoppable", description: "Learn 7 days in a row.", icon: "⚡", test: (c) => c.save.bestStreak >= 7 },
  { id: "explorer", title: "Realm Explorer", description: "Unlock every region of the world.", icon: "🗺️", test: (c) => c.totalRegions > 0 && c.regionsUnlocked >= c.totalRegions },
  { id: "coin_collector", title: "Treasure Keeper", description: "Hold 500 coins.", icon: "🪙", test: (c) => c.save.coins >= 500 },
  { id: "daily_devotee", title: "Daily Devotee", description: "Complete 5 daily challenges.", icon: "📅", test: (c) => c.save.dailyCompleted >= 5 },
];

/** Unlocks newly satisfied achievements (queued for server verification) and returns them. */
export function evaluateAchievements(c: AchievementContext, now: Date): AchievementDef[] {
  const out: AchievementDef[] = [];
  for (const def of ACHIEVEMENTS) {
    if (c.save.achievements[def.id] !== undefined || !def.test(c)) continue;
    c.save.achievements[def.id] = now.toISOString();
    c.save.pendingAchievements.push(def.id);
    out.push(def);
  }
  return out;
}
