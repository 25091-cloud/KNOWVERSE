// Local persistence (offline-first): the player save and the adventure library live in localStorage.
// Adventures are validated whenever they are read back; a corrupt entry is dropped, never executed.
import { loadAdventure, serializeAdventure } from "../core/adventure";
import { newSave, parseSave, serializeSave, type PlayerSave } from "../core/save";
import type { Adventure } from "../core/types";
import starterJson from "../data/starter-adventure.json";

const SAVE_KEY = "kv_save_v1";
const LIB_KEY = "kv_library_v1";
const DELETED_KEY = "kv_deleted_v1";

export const STARTER: Adventure = loadAdventure(starterJson);

export interface KeyValueStore { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
const memory = new Map<string, string>();
const fallback: KeyValueStore = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v), removeItem: (k) => void memory.delete(k) };
/** The browser's storage, or memory when it is blocked. */
export function storage(): KeyValueStore {
  try { const s = globalThis.localStorage; s.setItem("kv_probe", "1"); s.removeItem("kv_probe"); return s; } catch { return fallback; }
}

export class SaveStore {
  constructor(private readonly kv: KeyValueStore = storage()) {}
  load(): PlayerSave {
    const raw = this.kv.getItem(SAVE_KEY);
    if (!raw) return newSave();
    try { return parseSave(raw); } catch { return newSave(); }
  }
  write(s: PlayerSave) {
    try { this.kv.setItem(SAVE_KEY, serializeSave(s)); } catch (e) { console.warn("[Knowverse] Could not save", e); }
  }
  clear() { this.kv.removeItem(SAVE_KEY); }
}

export class Library {
  private items = new Map<string, Adventure>();
  private deleted = new Set<string>();
  private frozen = false;

  constructor(private readonly kv: KeyValueStore = storage()) {
    try {
      const raw = JSON.parse(this.kv.getItem(LIB_KEY) ?? "[]") as unknown[];
      for (const entry of Array.isArray(raw) ? raw : []) {
        try { const a = loadAdventure(entry); if (a.id !== STARTER.id) this.items.set(a.id, a); } catch { /* skip corrupt entries */ }
      }
    } catch { /* ignore */ }
    try { for (const id of JSON.parse(this.kv.getItem(DELETED_KEY) ?? "[]") as string[]) this.deleted.add(String(id)); } catch { /* ignore */ }
  }

  /** Starter first, then generated adventures, newest first. */
  list(): Adventure[] {
    return [STARTER, ...[...this.items.values()].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""))];
  }
  get(id: string): Adventure | null { return id === STARTER.id ? STARTER : this.items.get(id) ?? null; }
  has(id: string) { return id === STARTER.id || this.items.has(id); }
  store(a: Adventure) { if (a.id === STARTER.id) return; this.items.set(a.id, a); this.deleted.delete(a.id); this.persist(); }
  remove(id: string) {
    if (id === STARTER.id || !this.items.delete(id)) return false;
    this.deleted.add(id);
    this.persist();
    return true;
  }
  get pendingDeletes(): string[] { return [...this.deleted]; }
  isDeleted(id: string) { return this.deleted.has(id); }
  confirmDeleted(id: string) { this.deleted.delete(id); this.persist(); }
  get count() { return this.items.size; }

  /** Removes the local copy (reset / new game). Nothing is written afterwards until the page reloads. */
  clearLocal() {
    this.frozen = true;
    this.kv.removeItem(LIB_KEY);
    this.kv.removeItem(DELETED_KEY);
  }

  private persist() {
    if (this.frozen) return;
    try {
      this.kv.setItem(LIB_KEY, JSON.stringify([...this.items.values()].map(serializeAdventure)));
      this.kv.setItem(DELETED_KEY, JSON.stringify([...this.deleted]));
    } catch (e) { console.warn("[Knowverse] Could not store library", e); }
  }
}
