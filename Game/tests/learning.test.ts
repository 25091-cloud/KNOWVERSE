import { describe, expect, it } from "vitest";
import { challengeFor, registerLearningDay, visibleStreak } from "../src/core/learning";
import { defaultRequest, validateRequest } from "../src/core/request";
import { newSave, parseSave, serializeSave } from "../src/core/save";

describe("daily challenge and streak (UTC)", () => {
  it("is deterministic and cycles every 3 days", () => {
    const d = new Date("2026-12-20T15:00:00Z");
    const a = challengeFor(d);
    expect(a.day).toBe("2026-12-20");
    expect(a.key).toBe("daily:2026-12-20");
    const day = (n: number) => new Date(d.getTime() + n * 86400000);
    expect(new Set([0, 1, 2].map((n) => challengeFor(day(n)).type)).size).toBe(3);
    expect(challengeFor(day(3)).type).toBe(a.type);
  });

  it("tracks streaks", () => {
    const s = newSave();
    const day = (n: number, h = 0) => new Date(Date.UTC(2026, 11, 1 + n, h));
    registerLearningDay(s, day(0));
    registerLearningDay(s, day(0, 5));
    registerLearningDay(s, day(1));
    registerLearningDay(s, day(2));
    expect(s.currentStreak).toBe(3);
    expect(visibleStreak(s, day(3))).toBe(3);
    expect(visibleStreak(s, day(4))).toBe(0);
    registerLearningDay(s, day(5));
    expect([s.currentStreak, s.bestStreak]).toEqual([1, 3]);
  });
});

describe("save format", () => {
  it("round-trips and survives broken data", () => {
    const s = newSave();
    s.username = "Mira";
    s.totalXp = 321;
    s.progress.adv = { "L1-M1": { bestCorrect: 3, total: 4, passed: true, bestXp: 40, bestCoins: 25, attempts: 2, lastPlayed: "x" } };
    s.settings.quality = "low";
    expect(parseSave(serializeSave(s))).toEqual(s);
    const broken = parseSave('{"totalXp":"lots","coins":-5,"settings":{"quality":"ultra","music":7},"progress":[1,2]}');
    expect(broken.totalXp).toBe(0);
    expect(broken.coins).toBe(0);
    expect(broken.settings.quality).toBe("auto");
    expect(broken.settings.music).toBe(1);
    expect(broken.progress).toEqual({});
    expect(parseSave("not json")).toEqual(newSave());
  });
});

describe("creator request validation", () => {
  it("accepts the defaults with a subject and rejects bad input", () => {
    const r = { ...defaultRequest(), subject: "Photosynthesis" };
    expect(validateRequest(r)).toEqual([]);
    const bad = { ...r, subject: "x", targetLevel: "Beginner", currentLevel: "Expert", levelCount: 9, language: "Klingon" };
    const errors = validateRequest(bad);
    expect(errors.length).toBe(4);
  });
});
