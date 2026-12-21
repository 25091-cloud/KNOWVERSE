// Applies a finished quiz to the save: rewards, records, streaks, unlocks, achievements, and the queued
// submission that the server re-grades.
import { evaluateAchievements, challengeFor, challengeValue, ensureToday, registerLearningDay, type AchievementDef } from "./learning";
import { rewardDelta, type MissionReward } from "./progression";
import { AdventureProgress, emptyRecord, type MissionRecord } from "./progress";
import type { QuestSession } from "./quest";
import { HISTORY_LIMIT, playerLevel, progressFor, type PlayerSave } from "./save";
import { type Adventure, type Question, missionKey } from "./types";
import { answerOf, fingerprint, questionContent } from "./dedupe";
import { subjectKey } from "./learningModes";

/** Adds answered questions to the history (once each) so new AI adventures avoid repeating them. */
export function recordHistory(save: PlayerSave, adventure: Adventure, questions: Question[]) {
  const key = subjectKey(adventure.subject, adventure.category, adventure.targetLanguage);
  const known = new Set(save.questionHistory.map((e) => e.f));
  for (const q of questions) {
    const content = questionContent(q);
    const f = fingerprint(content);
    if (known.has(f)) continue;
    known.add(f);
    save.questionHistory.push({ f, k: key, t: content.slice(0, 220), a: answerOf(q).slice(0, 80) });
  }
  if (save.questionHistory.length > HISTORY_LIMIT) save.questionHistory.splice(0, save.questionHistory.length - HISTORY_LIMIT);
}

export interface MissionOutcome {
  attempt: MissionReward;
  awarded: MissionReward;
  firstPass: boolean;
  levelBefore: number;
  levelAfter: number;
  levelCompleted: boolean;
  adventureCompleted: boolean;
  regionsUnlocked: number[];
  achievements: AchievementDef[];
  dailyReady: boolean;
}

const cloneRecords = (r: Record<string, MissionRecord>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, { ...v }]));

export function newId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID().replace(/-/g, "");
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
}

export function applyMission(save: PlayerSave, adventure: Adventure, session: QuestSession, regionCount: number, now: Date): MissionOutcome {
  if (session.state !== "completed") throw new Error("Session not finished");
  const mission = session.mission;
  const key = missionKey(mission);
  const records = progressFor(save, adventure.id);
  const before = new AdventureProgress(adventure, cloneRecords(records), regionCount);
  const li = before.levelIndexOf(mission);
  const levelWasComplete = li >= 0 && before.isLevelComplete(adventure.levels[li]);
  const regionsBefore = Array.from({ length: regionCount }, (_, r) => before.isRegionUnlocked(r));

  const rec = (records[key] ??= emptyRecord());
  const attempt = session.reward();
  const awarded = rewardDelta(attempt, rec.bestXp, rec.bestCoins);
  const firstPass = attempt.passed && !rec.passed;
  const levelBefore = playerLevel(save);

  rec.attempts++;
  rec.total = attempt.total;
  rec.bestCorrect = Math.max(rec.bestCorrect, attempt.correct);
  rec.bestXp = Math.max(rec.bestXp, attempt.xp);
  rec.bestCoins = Math.max(rec.bestCoins, attempt.coins);
  rec.passed ||= attempt.passed;
  rec.lastPlayed = now.toISOString();

  save.totalXp += awarded.xp;
  save.coins += awarded.coins;
  save.totalCorrect += attempt.correct;

  ensureToday(save, now);
  save.today.correct += attempt.correct;
  if (attempt.passed) { save.today.missions++; registerLearningDay(save, now); }
  if (attempt.perfect) save.today.perfect++;

  const after = new AdventureProgress(adventure, records, regionCount);
  const levelCompleted = !levelWasComplete && li >= 0 && after.isLevelComplete(adventure.levels[li]);
  const regionsUnlocked: number[] = [];
  for (let r = 0; r < regionCount; r++) if (!regionsBefore[r] && after.isRegionUnlocked(r)) regionsUnlocked.push(r);
  let adventureCompleted = false;
  if (after.isComplete && !save.completedAdventures.includes(adventure.id)) {
    save.completedAdventures.push(adventure.id);
    adventureCompleted = true;
  }

  const daily = challengeFor(now);
  const dailyReady = challengeValue(daily, save.today) >= daily.target && !save.claimedRewards.includes(daily.key);

  const texts = session.textAnswers();
  save.pendingSubmissions.push({
    id: newId(), adventureId: adventure.id, missionKey: key, answers: session.originalAnswers(), createdAt: now.toISOString(),
    ...(texts.some((t) => t !== null) ? { textAnswers: texts } : {}),
  });
  if (save.activeMission?.adventureId === adventure.id && save.activeMission.missionKey === key) save.activeMission = null;
  recordHistory(save, adventure, mission.questions);

  const achievements = evaluateAchievements({
    save, regionsUnlocked: after.unlockedRegionCount, totalRegions: regionCount,
    lastPerfect: attempt.perfect, lastFinalPassed: mission.isFinal && attempt.passed,
  }, now);

  return { attempt, awarded, firstPass, levelBefore, levelAfter: playerLevel(save), levelCompleted, adventureCompleted, regionsUnlocked, achievements, dailyReady };
}

/** Claims today's daily challenge locally (the server re-verifies it on sync). */
export function claimDaily(save: PlayerSave, now: Date): boolean {
  const c = challengeFor(now);
  ensureToday(save, now);
  if (save.claimedRewards.includes(c.key) || challengeValue(c, save.today) < c.target) return false;
  save.claimedRewards.push(c.key);
  save.pendingClaims.push(c.key);
  save.totalXp += c.rewardXp;
  save.coins += c.rewardCoins;
  save.dailyCompleted++;
  return true;
}

export const CHEST_COINS = 20;

export function openChest(save: PlayerSave, chestId: string): boolean {
  const key = `chest:${chestId}`;
  if (save.claimedRewards.includes(key)) return false;
  save.claimedRewards.push(key);
  save.pendingClaims.push(key);
  save.coins += CHEST_COINS;
  return true;
}
