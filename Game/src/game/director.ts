// Quest director (pure): deals the active adventure's missions to the NPC sites of each region, works out
// what every NPC offers right now, the marker above their head, which barriers are open and the objective.
import { AdventureProgress, type MissionStatus } from "../core/progress";
import { type Adventure, type Mission } from "../core/types";
import { NPC_SITES, REGIONS, REGION_COUNT, type NpcSite } from "../world/layout";
import type { MarkerKind } from "../actors/markers";

export const QUEST_SLOTS = 3;

export interface Offer {
  mission: Mission | null;
  status: MissionStatus | "none";
  /** Passed missions this NPC can replay. */
  replayable: Mission[];
  /** Why it is locked, for the dialogue ("Complete Level 1: Bits & Bytes first"). */
  lockReason: string;
}

export const siteKey = (s: NpcSite) => `${s.region}:${s.slot}`;

export class QuestDirector {
  progress: AdventureProgress;
  private assignment = new Map<string, Mission[]>();

  constructor(public adventure: Adventure, private records: Record<string, import("../core/progress").MissionRecord>) {
    this.progress = new AdventureProgress(adventure, records, REGION_COUNT);
    this.assign();
  }

  /** Re-reads the records after a mission or a sync. */
  refresh(records = this.records) {
    this.records = records;
    this.progress = new AdventureProgress(this.adventure, records, REGION_COUNT);
  }

  private assign() {
    this.assignment.clear();
    for (let r = 0; r < REGION_COUNT; r++) {
      const byNpc = this.progress.missionsByNpc(r, QUEST_SLOTS);
      for (let slot = 0; slot < QUEST_SLOTS; slot++) this.assignment.set(`${r}:${slot}`, byNpc[slot]);
      this.assignment.set(`${r}:-1`, this.progress.finalChallengesInRegion(r));
    }
  }

  missionsAt(site: NpcSite): Mission[] { return this.assignment.get(siteKey(site)) ?? []; }

  siteOf(mission: Mission): NpcSite | null {
    for (const s of NPC_SITES) if (this.missionsAt(s).includes(mission)) return s;
    return null;
  }

  offerFor(site: NpcSite): Offer {
    const missions = this.missionsAt(site);
    const replayable = missions.filter((m) => this.progress.isPassed(m));
    const pending = missions.find((m) => !this.progress.isPassed(m)) ?? null;
    if (!missions.length) return { mission: null, status: "none", replayable, lockReason: "" };
    if (!pending) return { mission: replayable[replayable.length - 1] ?? null, status: "passed", replayable, lockReason: "" };
    const status = this.progress.status(pending);
    return { mission: pending, status, replayable, lockReason: status === "locked" ? this.lockReason(pending) : "" };
  }

  lockReason(m: Mission): string {
    const li = this.progress.levelIndexOf(m);
    const level = this.adventure.levels[li];
    if (li > 0 && !this.progress.isLevelUnlocked(li)) {
      const prev = this.adventure.levels[li - 1];
      return `Complete Level ${li}: ${prev.title} first.`;
    }
    if (m.isFinal && level) {
      const done = level.missions.filter((x) => this.progress.isPassed(x)).length;
      return `Finish the missions of Level ${li + 1} first (${done}/${level.missions.length} done).`;
    }
    return "This mission is not available yet.";
  }

  marker(site: NpcSite): MarkerKind {
    const o = this.offerFor(site);
    if (o.status === "none") return "none";
    if (o.status === "passed") return "done";
    if (o.status === "locked") return "locked";
    return o.mission?.isFinal ? "final" : "mission";
  }

  regionUnlocks(): boolean[] { return REGIONS.map((r) => this.progress.isRegionUnlocked(r.index)); }

  /** HUD objective: the next mission, who gives it and where they stand. */
  objective(): { mission: Mission | null; site: NpcSite | null; text: string; levelTitle: string } {
    const m = this.progress.nextObjective();
    if (!m) return { mission: null, site: null, text: "Adventure complete! Visit the temple to see your trophy.", levelTitle: "Complete" };
    const site = this.siteOf(m);
    const li = this.progress.levelIndexOf(m);
    const region = site ? REGIONS[site.region].name : "";
    const who = m.npc.name || (m.isFinal ? "the Guardian" : "a villager");
    const text = m.isFinal ? `Final challenge: talk to ${who} in ${region}` : `Talk to ${who} in ${region}`;
    return { mission: m, site, text, levelTitle: `Level ${li + 1} · ${this.adventure.levels[li]?.title ?? ""}` };
  }
}
