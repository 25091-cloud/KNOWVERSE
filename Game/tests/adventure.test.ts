import { describe, expect, it } from "vitest";
import { loadAdventure, parseAdventure, serializeAdventure, validateAdventure } from "../src/core/adventure";
import { missionKey, totalMissions, totalQuestions } from "../src/core/types";
import { starterAdventure } from "./helpers";

describe("adventure parsing and validation", () => {
  it("the starter adventure is valid", () => {
    const a = starterAdventure();
    expect(a.levels).toHaveLength(5);
    expect(totalMissions(a)).toBe(15);
    expect(totalQuestions(a)).toBeGreaterThan(40);
    expect(missionKey(a.levels[0].missions[0])).toBe("L1-M1");
    expect(missionKey(a.levels[0].finalChallenge!)).toBe("L1-FINAL");
  });

  it("round-trips through JSON", () => {
    const a = starterAdventure();
    const b = loadAdventure(JSON.parse(JSON.stringify(serializeAdventure(a))));
    expect(b).toEqual(a);
  });

  it("rejects malformed questions and normalises recoverable fields", () => {
    const a = starterAdventure();
    const q = a.levels[0].missions[0].questions[0];
    q.options = ["a", "b"];
    q.correctAnswerIndex = 7;
    const v = validateAdventure(a);
    expect(v.valid).toBe(false);
    expect(v.errors.some((e) => e.includes("exactly 4 options"))).toBe(true);
    expect(v.errors.some((e) => e.includes("correctAnswerIndex"))).toBe(true);

    const b = starterAdventure();
    const q2 = b.levels[0].missions[0].questions[0];
    q2.difficulty = "weird" as never;
    q2.xpReward = 0;
    const v2 = validateAdventure(b);
    expect(v2.valid).toBe(true);
    expect(q2.difficulty).toBe("Medium");
    expect(q2.xpReward).toBe(20);
  });

  it("strips control characters, accepts a bare object and the npcDialogue field", () => {
    const a = parseAdventure({ title: "T\u0007itle ", levels: [{ id: "2", missions: [{ id: 1, npcDialogue: "Hello", questions: [] }] }] });
    expect(a.title).toBe("Title");
    expect(a.levels[0].id).toBe(2);
    expect(a.levels[0].missions[0].npc.offer).toBe("Hello");
    expect(() => parseAdventure(null)).toThrow();
  });

  it("requires a final challenge per level and unique ids", () => {
    const a = starterAdventure();
    a.levels[1].finalChallenge = null;
    a.levels[2].id = a.levels[0].id;
    const v = validateAdventure(a);
    expect(v.errors.some((e) => e.includes("final challenge"))).toBe(true);
    expect(v.errors.some((e) => e.includes("duplicate level id"))).toBe(true);
  });
});
