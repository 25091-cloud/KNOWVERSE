// Offline-first cloud sync (same algorithm as the server contract in Documentation/ARCHITECTURE.md):
// queued answers, reward claims and achievements are sent to RPCs that RE-GRADE them; then the server
// state is merged back (never lowering local values) and owned adventures are downloaded for offline play.
import { loadAdventure } from "../core/adventure";
import { progressFor, type PlayerSave } from "../core/save";
import { emptyRecord } from "../core/progress";
import type { Library } from "../game/store";
import type { Auth } from "./auth";

interface Res { error: { message: string; code?: string } | null; status: number; data?: unknown }

/** 4xx other than 401/408/429 means the server will never accept it: drop it instead of retrying forever. */
export const isPermanent = (r: Res) => r.status >= 400 && r.status < 500 && ![401, 408, 429].includes(r.status);

export interface ServerState {
  profile?: { total_xp?: number; coins?: number; username?: string; avatar?: string } | null;
  progress?: { adventure_id: string; mission_key: string; completed: boolean; score: number; total: number; xp_earned: number; coins_earned: number }[] | null;
  achievements?: { achievement_type: string; unlocked_at: string }[] | null;
  claims?: string[] | null;
  best_streak?: number | null;
}

/** Merges the authoritative server state into the local save. Returns whether anything changed. */
export function mergeServerState(save: PlayerSave, j: ServerState): boolean {
  let changed = false;
  const p = j.profile;
  if (p) {
    const xp = Number(p.total_xp ?? 0), coins = Number(p.coins ?? 0);
    if (xp > save.totalXp) { save.totalXp = xp; changed = true; }
    if (coins > save.coins) { save.coins = coins; changed = true; }
    if (!save.username && p.username) { save.username = String(p.username); changed = true; }
    if (!save.heroId && p.avatar) { save.heroId = String(p.avatar); changed = true; }
  }
  for (const row of j.progress ?? []) {
    if (!row?.adventure_id || !row.mission_key) continue;
    const records = progressFor(save, row.adventure_id);
    let rec = records[row.mission_key];
    if (!rec) { rec = records[row.mission_key] = emptyRecord(); changed = true; }
    if (row.completed && !rec.passed) { rec.passed = true; changed = true; }
    if (row.score > rec.bestCorrect) { rec.bestCorrect = row.score; changed = true; }
    if (rec.total === 0 && row.total > 0) rec.total = row.total;
    if (row.xp_earned > rec.bestXp) rec.bestXp = row.xp_earned;
    if (row.coins_earned > rec.bestCoins) rec.bestCoins = row.coins_earned;
  }
  for (const a of j.achievements ?? []) {
    if (a?.achievement_type && !(a.achievement_type in save.achievements)) { save.achievements[a.achievement_type] = a.unlocked_at ?? ""; changed = true; }
  }
  for (const key of j.claims ?? []) {
    if (key && !save.claimedRewards.includes(key)) { save.claimedRewards.push(key); changed = true; }
  }
  if (j.best_streak && j.best_streak > save.bestStreak) { save.bestStreak = j.best_streak; changed = true; }
  return changed;
}

export type SyncStatus = "offline" | "syncing" | "synced" | "error";

export class CloudSync {
  status: SyncStatus = "offline";
  lastError = "";
  lastSync = 0;
  private busy = false;
  private again = false;
  private profileDirty = true;

  constructor(private readonly auth: Auth, private readonly save: () => PlayerSave, private readonly library: Library, private readonly onChanged: () => void, private readonly onStatus: () => void) {}

  get online() { return this.auth.configured && this.auth.signedIn; }
  markProfileDirty() { this.profileDirty = true; }

  /** Fire-and-forget; overlapping requests are coalesced. */
  request() {
    if (!this.online) { this.setStatus("offline"); return; }
    if (this.busy) { this.again = true; return; }
    void this.run();
  }

  /** Uploads everything that is pending and waits for it (used before signing out). */
  async flush(timeoutMs = 15000): Promise<void> {
    if (!this.online) return;
    const until = Date.now() + timeoutMs;
    while (this.busy && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    if (!this.busy) await Promise.race([this.run(), new Promise((r) => setTimeout(r, Math.max(0, until - Date.now())))]);
  }

  private setStatus(s: SyncStatus) { this.status = s; this.onStatus(); }

  private async run() {
    this.busy = true;
    this.setStatus("syncing");
    try {
      do { this.again = false; await this.syncOnce(); } while (this.again);
      this.setStatus(this.lastError ? "error" : "synced");
    } catch (e) {
      this.lastError = String((e as Error).message ?? e);
      this.setStatus("error");
    } finally { this.busy = false; }
  }

  async syncOnce() {
    const c = this.auth.client;
    if (!c || !(await this.auth.token())) return;
    const save = this.save();
    let changed = false;
    this.lastError = "";

    while (save.pendingSubmissions.length) {
      const p = save.pendingSubmissions[0];
      const args: Record<string, unknown> = { p_attempt_id: p.id, p_adventure_id: p.adventureId, p_mission_key: p.missionKey, p_answers: p.answers, p_played_at: p.createdAt };
      if (p.textAnswers) args.p_text_answers = p.textAnswers;
      const r = await c.rpc("submit_mission_result", args) as Res;
      if (!r.error || isPermanent(r)) { save.pendingSubmissions.shift(); changed = true; }
      else { this.lastError = r.error.message; break; }
    }
    while (save.pendingClaims.length) {
      const r = await c.rpc("claim_reward", { p_reward_key: save.pendingClaims[0] }) as Res;
      if (!r.error || isPermanent(r)) { save.pendingClaims.shift(); changed = true; }
      else { this.lastError = r.error.message; break; }
    }
    while (save.pendingAchievements.length) {
      const r = await c.rpc("unlock_achievement", { p_type: save.pendingAchievements[0] }) as Res;
      if (!r.error || isPermanent(r)) { save.pendingAchievements.shift(); changed = true; }
      else { this.lastError = r.error.message; break; }
    }
    if (this.profileDirty && this.auth.userId) {
      const r = await c.from("profiles").update({ username: save.username.slice(0, 24), avatar: save.heroId }).eq("id", this.auth.userId) as Res;
      if (!r.error) this.profileDirty = false;
    }
    const state = await c.rpc("get_my_state") as Res;
    if (!state.error && state.data) changed = mergeServerState(save, state.data as ServerState) || changed;
    else if (state.error) this.lastError = state.error.message;

    for (const id of this.library.pendingDeletes) {
      const r = await c.from("adventures").delete().eq("id", id) as Res;
      if (!r.error || isPermanent(r)) this.library.confirmDeleted(id); else break;
    }
    changed = (await this.downloadAdventures()) || changed;
    this.lastSync = Date.now();
    if (changed) this.onChanged();
  }

  private async downloadAdventures(): Promise<boolean> {
    const c = this.auth.client;
    if (!c || !this.auth.userId) return false;
    const list = await c.from("adventures").select("id").eq("user_id", this.auth.userId).order("created_at", { ascending: false }).limit(50) as Res;
    if (list.error || !Array.isArray(list.data)) return false;
    let changed = false;
    for (const row of list.data as { id: string }[]) {
      if (!row.id || this.library.has(row.id) || this.library.isDeleted(row.id)) continue;
      const r = await c.from("adventures").select("id,adventure_data").eq("id", row.id).limit(1) as Res;
      const rows = r.data as { id: string; adventure_data: unknown }[] | undefined;
      if (r.error || !rows?.length) continue;
      try {
        const adv = loadAdventure(rows[0].adventure_data);
        adv.id = row.id;
        this.library.store(adv);
        changed = true;
      } catch (e) { console.warn("[Knowverse] Server adventure unreadable", row.id, e); }
    }
    return changed;
  }
}
