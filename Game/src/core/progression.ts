// All reward math in one place. Backend/supabase/migrations/*_game_functions.sql implements the exact same
// formulas (kv_level_from_xp, kv_mission_reward), and the server re-grades every mission.

export const MAX_PLAYER_LEVEL = 100;
export const COINS_PER_CORRECT = 5;
export const COMPLETION_BONUS_COINS = 10;
export const PERFECT_BONUS_COINS = 15;
export const PERFECT_XP_BONUS = 0.2;
export const FINAL_XP_MULTIPLIER = 1.5;
export const MISSION_PASS_RATIO = 0.6;
export const FINAL_PASS_RATIO = 0.7;

/** XP needed to go from `level` to level + 1. */
export const xpToNextLevel = (level: number) => 100 + 50 * (Math.max(1, level) - 1);

/** Total XP required to reach `level` (level 1 = 0 XP). */
export function cumulativeXpForLevel(level: number): number {
  const l = Math.max(1, level);
  return 100 * (l - 1) + 25 * (l - 1) * (l - 2);
}

export function levelFromXp(totalXp: number): number {
  let level = 1;
  while (level < MAX_PLAYER_LEVEL && totalXp >= cumulativeXpForLevel(level + 1)) level++;
  return level;
}

/** 0..1 progress inside the current level. */
export function levelProgress(totalXp: number): number {
  const level = levelFromXp(totalXp);
  if (level >= MAX_PLAYER_LEVEL) return 1;
  return (totalXp - cumulativeXpForLevel(level)) / xpToNextLevel(level);
}

export function isPassed(correct: number, total: number, final: boolean): boolean {
  if (total <= 0) return false;
  const ratio = final ? FINAL_PASS_RATIO : MISSION_PASS_RATIO;
  // Integer form avoids float differences with SQL: correct*10 >= ceil(total*ratio*10)
  return correct * 10 >= Math.ceil(total * ratio * 10 - 1e-9);
}

/** Rounds .5 away from zero (C# MidpointRounding.AwayFromZero and SQL round()). */
export const roundHalfAway = (x: number) => (x >= 0 ? Math.floor(x + 0.5) : -Math.floor(-x + 0.5));

export const clampXp = (xp: number) => Math.min(50, Math.max(5, xp));

export interface MissionReward { correct: number; total: number; xp: number; coins: number; passed: boolean; perfect: boolean }

/** Gross reward for one attempt, before subtracting what was already earned on this mission. */
export function attemptReward(xpPerQuestion: number[], correct: boolean[], final: boolean): MissionReward {
  let xp = 0, n = 0;
  for (let i = 0; i < xpPerQuestion.length && i < correct.length; i++) {
    if (!correct[i]) continue;
    n++;
    xp += clampXp(xpPerQuestion[i]);
  }
  const total = xpPerQuestion.length;
  if (final) xp = roundHalfAway(xp * FINAL_XP_MULTIPLIER);
  const passed = isPassed(n, total, final);
  const perfect = total > 0 && n === total;
  if (perfect) xp += roundHalfAway(xp * PERFECT_XP_BONUS);
  const coins = n * COINS_PER_CORRECT + (passed ? COMPLETION_BONUS_COINS : 0) + (perfect ? PERFECT_BONUS_COINS : 0);
  return { correct: n, total, xp, coins, passed, perfect };
}

/** Replays only pay out improvements, so XP cannot be farmed by repeating one mission. */
export function rewardDelta(attempt: MissionReward, previousBestXp: number, previousBestCoins: number): MissionReward {
  return { ...attempt, xp: Math.max(0, attempt.xp - previousBestXp), coins: Math.max(0, attempt.coins - previousBestCoins) };
}

export function starsFor(correct: number, total: number): number {
  if (total <= 0) return 0;
  const r = correct / total;
  if (r >= 1) return 3;
  if (r >= 0.8) return 2;
  if (r >= MISSION_PASS_RATIO) return 1;
  return 0;
}
