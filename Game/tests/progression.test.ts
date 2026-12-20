import { describe, expect, it } from "vitest";
import { attemptReward, cumulativeXpForLevel, isPassed, levelFromXp, levelProgress, MAX_PLAYER_LEVEL, rewardDelta, starsFor, xpToNextLevel } from "../src/core/progression";

describe("progression (mirrors SQL kv_level_from_xp / kv_mission_reward)", () => {
  it("level curve", () => {
    expect(cumulativeXpForLevel(1)).toBe(0);
    expect(cumulativeXpForLevel(2)).toBe(100);
    expect(cumulativeXpForLevel(3)).toBe(250);
    expect(levelFromXp(99)).toBe(1);
    expect(levelFromXp(100)).toBe(2);
    expect(levelFromXp(250)).toBe(3);
    for (let l = 1; l < 60; l++) expect(cumulativeXpForLevel(l + 1) - cumulativeXpForLevel(l)).toBe(xpToNextLevel(l));
    expect(levelFromXp(1e12)).toBe(MAX_PLAYER_LEVEL);
    expect(levelProgress(175)).toBeCloseTo(0.5);
  });

  it.each([
    [3, 5, false, true], [2, 5, false, false], [3, 5, true, false], [4, 5, true, true], [7, 10, true, true], [0, 0, false, false],
  ])("pass threshold %i/%i final=%s → %s", (c, t, f, expected) => expect(isPassed(c, t, f)).toBe(expected));

  it("attempt reward, final multiplier and replay delta", () => {
    const xp = [10, 20, 30, 20, 20];
    const r = attemptReward(xp, [true, true, true, true, true], false);
    expect(r.xp).toBe(120); // 100 + 20 % perfect bonus
    expect(r.coins).toBe(25 + 10 + 15);
    expect(r.perfect && r.passed).toBe(true);
    const r2 = attemptReward(xp, [true, false, true, true, false], true);
    expect(r2.xp).toBe(90); // 60 × 1.5
    expect(r2.passed).toBe(false);
    const d = rewardDelta(r, r.xp, r.coins);
    expect([d.xp, d.coins]).toEqual([0, 0]);
  });

  it("clamps question XP to 5..50 and rounds half away from zero", () => {
    expect(attemptReward([1, 99], [true, true], false).xp).toBe(66); // (5 + 50) × 1.2
    expect(attemptReward([5], [true], true).xp).toBe(10);             // 7.5 → 8, then + 20 % of 8 = 1.6 → 2
  });

  it("stars", () => {
    expect([starsFor(5, 5), starsFor(4, 5), starsFor(3, 5), starsFor(2, 5), starsFor(0, 0)]).toEqual([3, 2, 1, 0, 0]);
  });
});
