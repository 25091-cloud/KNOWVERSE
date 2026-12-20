// Pure unlock logic. Nothing unlocks by visiting a place: a level opens only when the previous level's
// missions AND final challenge are passed, and a world region opens only when every level hosted by the
// regions before it is complete.
import { type Adventure, type Level, type Mission, missionKey } from "./types";

export interface MissionRecord {
  bestCorrect: number;
  total: number;
  passed: boolean;
  bestXp: number;
  bestCoins: number;
  attempts: number;
  lastPlayed: string;
}

export const emptyRecord = (): MissionRecord => ({ bestCorrect: 0, total: 0, passed: false, bestXp: 0, bestCoins: 0, attempts: 0, lastPlayed: "" });

export type MissionStatus = "locked" | "available" | "passed";

/** Level i of L lives in region min(i, R-1) when L ≤ R, otherwise min(R-1, floor(i × R / L)). */
export function regionOfLevel(levelIndex: number, levelCount: number, regionCount: number): number {
  if (levelCount <= 0) return 0;
  if (levelCount <= regionCount) return Math.min(levelIndex, regionCount - 1);
  return Math.min(regionCount - 1, Math.floor((levelIndex * regionCount) / levelCount));
}

export class AdventureProgress {
  constructor(readonly adventure: Adventure, private readonly records: Record<string, MissionRecord>, readonly regionCount: number) {}

  isPassed(m: Mission | null): boolean { return !!m && !!this.records[missionKey(m)]?.passed; }
  record(m: Mission): MissionRecord | null { return this.records[missionKey(m)] ?? null; }

  allMissionsPassed(level: Level): boolean { return level.missions.every((m) => this.isPassed(m)); }
  isLevelComplete(level: Level): boolean {
    return this.allMissionsPassed(level) && (!level.finalChallenge || this.isPassed(level.finalChallenge));
  }
  isLevelUnlocked(i: number): boolean {
    if (i <= 0) return true;
    if (i >= this.adventure.levels.length) return false;
    return this.isLevelComplete(this.adventure.levels[i - 1]);
  }

  levelIndexOf(m: Mission): number { return this.adventure.levels.findIndex((l) => l.id === m.levelId); }

  status(m: Mission): MissionStatus {
    if (this.isPassed(m)) return "passed";
    const li = this.levelIndexOf(m);
    if (li < 0 || !this.isLevelUnlocked(li)) return "locked";
    if (!this.isRegionUnlocked(this.regionOfLevel(li))) return "locked";
    if (m.isFinal && !this.allMissionsPassed(this.adventure.levels[li])) return "locked";
    return "available";
  }

  /** Index of the first incomplete level; levels.length when the adventure is finished. */
  get currentLevelIndex(): number {
    const i = this.adventure.levels.findIndex((l) => !this.isLevelComplete(l));
    return i < 0 ? this.adventure.levels.length : i;
  }
  get isComplete(): boolean { return this.currentLevelIndex >= this.adventure.levels.length; }

  get completionRatio(): number {
    let total = 0, done = 0;
    for (const l of this.adventure.levels) {
      for (const m of [...l.missions, ...(l.finalChallenge ? [l.finalChallenge] : [])]) { total++; if (this.isPassed(m)) done++; }
    }
    return total === 0 ? 0 : done / total;
  }

  regionOfLevel(i: number): number { return regionOfLevel(i, this.adventure.levels.length, this.regionCount); }

  levelsInRegion(region: number): number[] {
    const list: number[] = [];
    for (let i = 0; i < this.adventure.levels.length; i++) if (this.regionOfLevel(i) === region) list.push(i);
    return list;
  }

  isRegionUnlocked(region: number): boolean {
    if (region <= 0) return true;
    for (let i = 0; i < this.adventure.levels.length; i++) {
      if (this.regionOfLevel(i) < region && !this.isLevelComplete(this.adventure.levels[i])) return false;
    }
    // Regions that host no level open as a reward once the whole adventure is done.
    if (this.levelsInRegion(region).length === 0) return this.isComplete;
    return true;
  }

  get unlockedRegionCount(): number {
    let n = 0;
    for (let r = 0; r < this.regionCount; r++) if (this.isRegionUnlocked(r)) n++;
    return n;
  }

  /** The level a region's barrier is waiting for (for "complete X to unlock" hints). */
  blockingLevel(region: number): Level | null {
    for (let i = 0; i < this.adventure.levels.length; i++) {
      if (this.regionOfLevel(i) < region && !this.isLevelComplete(this.adventure.levels[i])) return this.adventure.levels[i];
    }
    return null;
  }

  /** Regular missions of a region dealt round-robin to its NPC slots (final challenges go to the guardian). */
  missionsByNpc(region: number, slots: number): Mission[][] {
    const map: Mission[][] = Array.from({ length: slots }, () => []);
    if (slots <= 0) return map;
    let slot = 0;
    for (const li of this.levelsInRegion(region)) {
      for (const m of this.adventure.levels[li].missions) { map[slot].push(m); slot = (slot + 1) % slots; }
    }
    return map;
  }

  finalChallengesInRegion(region: number): Mission[] {
    return this.levelsInRegion(region).map((li) => this.adventure.levels[li].finalChallenge).filter((m): m is Mission => !!m);
  }

  /** The next thing to do, for the HUD tracker. */
  nextObjective(): Mission | null {
    const li = this.currentLevelIndex;
    if (li >= this.adventure.levels.length) return null;
    const level = this.adventure.levels[li];
    return level.missions.find((m) => !this.isPassed(m)) ?? level.finalChallenge;
  }
}
