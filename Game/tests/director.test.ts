import { describe, expect, it } from "vitest";
import { QuestDirector } from "../src/game/director";
import { NpcBrain } from "../src/actors/npcBrain";
import { NPC_SITES } from "../src/world/layout";
import { missionKey, allMissions } from "../src/core/types";
import { emptyRecord, type MissionRecord } from "../src/core/progress";
import { starterAdventure } from "./helpers";

const pass = (records: Record<string, MissionRecord>, key: string) => { records[key] = { ...emptyRecord(), passed: true, total: 4, bestCorrect: 4 }; };

describe("quest director", () => {
  it("deals every mission to exactly one NPC (finals to guardians)", () => {
    const adv = starterAdventure();
    const d = new QuestDirector(adv, {});
    const dealt = NPC_SITES.flatMap((s) => d.missionsAt(s).map((m) => ({ m, s })));
    const all = adv.levels.flatMap((l) => allMissions(l));
    expect(dealt.length).toBe(all.length);
    for (const { m, s } of dealt) expect(m.isFinal).toBe(s.slot < 0);
  });
  it("shows markers and lock reasons that follow progress", () => {
    const adv = starterAdventure();
    const records: Record<string, MissionRecord> = {};
    const d = new QuestDirector(adv, records);
    const guardian0 = NPC_SITES.find((s) => s.region === 0 && s.slot < 0)!;
    const forestNpc = NPC_SITES.find((s) => s.region === 1 && s.slot === 0)!;
    expect(d.marker(guardian0)).toBe("locked");
    expect(d.offerFor(guardian0).lockReason).toMatch(/Finish the missions/);
    expect(d.marker(forestNpc)).toBe("locked");
    expect(d.regionUnlocks()).toEqual([true, false, false, false, false]);
    for (const m of adv.levels[0].missions) pass(records, missionKey(m));
    d.refresh(records);
    expect(d.marker(guardian0)).toBe("final");
    expect(d.objective().mission?.isFinal).toBe(true);
    pass(records, missionKey(adv.levels[0].finalChallenge!));
    d.refresh(records);
    expect(d.marker(guardian0)).toBe("done");
    expect(d.regionUnlocks()).toEqual([true, true, false, false, false]);
    expect(d.marker(forestNpc)).toBe("mission");
  });
  it("reports completion when every mission is passed", () => {
    const adv = starterAdventure();
    const records: Record<string, MissionRecord> = {};
    for (const l of adv.levels) for (const m of allMissions(l)) pass(records, missionKey(m));
    const d = new QuestDirector(adv, records);
    expect(d.objective().mission).toBeNull();
    expect(d.regionUnlocks().every(Boolean)).toBe(true);
  });
});

describe("npc brain", () => {
  it("wanders but never leaves its leash", () => {
    const b = new NpcBrain(10, 10, { leash: 3, guardian: false, seed: 7 });
    let x = 10, z = 10;
    for (let i = 0; i < 4000; i++) {
      const o = b.update(1 / 30, x, z, 100, 100, false);
      x += o.moveX; z += o.moveZ;
      expect(b.leashDistance(x, z)).toBeLessThanOrEqual(3.05);
    }
  });
  it("notices the player, waves once and faces them; freezes while talking", () => {
    const b = new NpcBrain(0, 0, { leash: 3, guardian: false, seed: 1 });
    const first = b.update(0.1, 0, 0, 2, 0, false);
    expect(b.state).toBe("notice");
    expect(first.anim).toBe("wave");
    expect(first.faceX).toBe(2);
    expect(b.update(0.1, 0, 0, 2, 0, false).anim).toBe("idle");
    const t = b.update(0.1, 0, 0, 1, 1, true);
    expect(b.state).toBe("talk");
    expect(t.moveX).toBe(0);
  });
  it("guardians stand still", () => {
    const b = new NpcBrain(0, 0, { leash: 3, guardian: true, seed: 3 });
    for (let i = 0; i < 600; i++) { const o = b.update(1 / 30, 0, 0, 50, 50, false); expect(o.moveX).toBe(0); }
  });
});
