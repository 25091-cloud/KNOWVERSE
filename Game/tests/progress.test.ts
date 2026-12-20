import { describe, expect, it } from "vitest";
import { applyMission, claimDaily, openChest } from "../src/core/completion";
import { challengeFor } from "../src/core/learning";
import { AdventureProgress, regionOfLevel } from "../src/core/progress";
import { newSave, playerLevel, progressFor } from "../src/core/save";
import { allMissions } from "../src/core/types";
import { play, starterAdventure } from "./helpers";

const REGIONS = 5;
const NOW = new Date("2026-12-20T12:00:00Z");

describe("unlocks: nothing opens by visiting", () => {
  it("region mapping matches the server formula", () => {
    expect([0, 1, 2, 3, 4].map((i) => regionOfLevel(i, 5, 5))).toEqual([0, 1, 2, 3, 4]);
    expect([0, 1].map((i) => regionOfLevel(i, 2, 5))).toEqual([0, 1]);
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((i) => regionOfLevel(i, 8, 5))).toEqual([0, 0, 1, 1, 2, 3, 3, 4]);
  });

  it("levels, final challenges and regions open only through passed missions", () => {
    const adv = starterAdventure();
    const save = newSave();
    const p = () => new AdventureProgress(adv, progressFor(save, adv.id), REGIONS);
    const l1 = adv.levels[0];
    expect(p().status(l1.missions[0])).toBe("available");
    expect(p().status(l1.finalChallenge!)).toBe("locked");
    expect(p().status(adv.levels[1].missions[0])).toBe("locked");
    expect(p().isRegionUnlocked(1)).toBe(false);

    for (const m of l1.missions) applyMission(save, adv, play(m), REGIONS, NOW);
    expect(p().status(l1.finalChallenge!)).toBe("available");
    expect(p().isRegionUnlocked(1)).toBe(false);

    const failed = applyMission(save, adv, play(l1.finalChallenge!, 1), REGIONS, NOW);
    expect(failed.attempt.passed).toBe(false);
    expect(p().isRegionUnlocked(1)).toBe(false);

    const out = applyMission(save, adv, play(l1.finalChallenge!), REGIONS, NOW);
    expect(out.levelCompleted).toBe(true);
    expect(out.regionsUnlocked).toEqual([1]);
    expect(p().status(adv.levels[1].missions[0])).toBe("available");
    expect(p().blockingLevel(2)?.id).toBe(adv.levels[1].id);
  });

  it("deals missions round-robin to NPC slots", () => {
    const adv = starterAdventure();
    const p = new AdventureProgress(adv, {}, REGIONS);
    const slots = p.missionsByNpc(0, 3);
    expect(slots.flat().length).toBe(adv.levels[0].missions.length);
    expect(p.finalChallengesInRegion(0)).toHaveLength(1);
  });
});

describe("mission completion", () => {
  it("a perfect run of the starter adventure awards the same XP as the server reference (1656)", () => {
    const adv = starterAdventure();
    const save = newSave();
    let completed = false;
    for (const level of adv.levels) for (const m of allMissions(level)) {
      const out = applyMission(save, adv, play(m), REGIONS, NOW);
      completed ||= out.adventureCompleted;
    }
    expect(save.totalXp).toBe(1656);
    expect(completed).toBe(true);
    expect(new AdventureProgress(adv, progressFor(save, adv.id), REGIONS).unlockedRegionCount).toBe(5);
    expect(save.pendingSubmissions).toHaveLength(15);
    for (const id of ["first_steps", "perfect_score", "challenge_champion", "scholar_10", "adventurer", "explorer", "level_5"]) {
      expect(save.achievements[id], id).toBeDefined();
    }
    expect(playerLevel(save)).toBeGreaterThanOrEqual(5);
  });

  it("replays only pay the improvement", () => {
    const adv = starterAdventure();
    const save = newSave();
    const m = adv.levels[0].missions[0];
    const a = applyMission(save, adv, play(m, m.questions.length - 1), REGIONS, NOW);
    const b = applyMission(save, adv, play(m), REGIONS, NOW);
    const c = applyMission(save, adv, play(m), REGIONS, NOW);
    expect(a.awarded.xp).toBeGreaterThan(0);
    expect(b.awarded.xp).toBe(b.attempt.xp - a.attempt.xp);
    expect([c.awarded.xp, c.awarded.coins]).toEqual([0, 0]);
    expect(save.totalXp).toBe(b.attempt.xp);
  });

  it("daily challenge and chests can be claimed once", () => {
    const adv = starterAdventure();
    const save = newSave();
    const c = challengeFor(NOW);
    expect(claimDaily(save, NOW)).toBe(false);
    for (const level of adv.levels.slice(0, 2)) for (const m of allMissions(level)) applyMission(save, adv, play(m), REGIONS, NOW);
    expect(save.today.missions).toBeGreaterThanOrEqual(2);
    const before = save.coins;
    expect(claimDaily(save, NOW)).toBe(true);
    expect(save.coins).toBe(before + c.rewardCoins);
    expect(claimDaily(save, NOW)).toBe(false);
    expect(save.pendingClaims).toContain(c.key);
    expect(openChest(save, "village")).toBe(true);
    expect(openChest(save, "village")).toBe(false);
  });
});
