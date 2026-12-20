import { describe, expect, it } from "vitest";
import { mergeServerState, isPermanent } from "../src/backend/sync";
import { AdventureGenerator, GenerationError } from "../src/backend/generator";
import { newSave } from "../src/core/save";
import { defaultRequest } from "../src/core/request";
import { Library, SaveStore, STARTER, type KeyValueStore } from "../src/game/store";
import { loadAdventure, serializeAdventure } from "../src/core/adventure";
// @ts-expect-error plain JS test fixture shared with the e2e runner
import { sampleAdventure } from "../e2e/mock.mjs";
import { starterAdventure } from "./helpers";

const memoryKv = (): KeyValueStore => { const m = new Map<string, string>(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) }; };

describe("cloud merge", () => {
  it("takes higher server values and never lowers local ones", () => {
    const s = newSave();
    s.totalXp = 500; s.coins = 10;
    const changed = mergeServerState(s, {
      profile: { total_xp: 300, coins: 90, username: "Cloud", avatar: "kenji" },
      progress: [{ adventure_id: "a", mission_key: "L1-M1", completed: true, score: 3, total: 4, xp_earned: 30, coins_earned: 25 }],
      achievements: [{ achievement_type: "first_steps", unlocked_at: "2026-01-01" }], claims: ["daily:2026-01-01"], best_streak: 4,
    });
    expect(changed).toBe(true);
    expect(s.totalXp).toBe(500);
    expect(s.coins).toBe(90);
    expect(s.username).toBe("Cloud");
    expect(s.heroId).toBe("kenji");
    expect(s.progress.a["L1-M1"].passed).toBe(true);
    expect(s.achievements.first_steps).toBeDefined();
    expect(s.claimedRewards).toContain("daily:2026-01-01");
    expect(s.bestStreak).toBe(4);
    expect(mergeServerState(s, { profile: { total_xp: 1, coins: 1 } })).toBe(false);
  });
  it("classifies permanent errors", () => {
    expect(isPermanent({ error: { message: "" }, status: 400 })).toBe(true);
    expect(isPermanent({ error: { message: "" }, status: 401 })).toBe(false);
    expect(isPermanent({ error: { message: "" }, status: 429 })).toBe(false);
    expect(isPermanent({ error: { message: "" }, status: 503 })).toBe(false);
    expect(isPermanent({ error: { message: "" }, status: 0 })).toBe(false);
  });
});

function fakeFetch(handler: (body: Record<string, unknown>) => { status: number; json: unknown } | "network") {
  const calls: Record<string, unknown>[] = [];
  const f = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    calls.push(body);
    const r = handler(body);
    if (r === "network") throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("adventure generator client", () => {
  const request = { ...defaultRequest(), subject: "Biology", levelCount: 3 };
  const adventure = serializeAdventure(starterAdventure());

  it("runs start → levels → finalize and validates the result", async () => {
    const { f, calls } = fakeFetch((b) => b.action === "start" ? { status: 200, json: { generationId: "g", outline: { title: "Bio", levels: [{}, {}, {}] } } }
      : b.action === "level" ? { status: 200, json: { levelIndex: b.levelIndex, missions: [] } } : { status: 200, json: { adventureId: "srv-id", adventure } });
    const gen = new AdventureGenerator({ token: async () => "t", fetch: f, sleep: async () => {} });
    const progress: number[] = [];
    const adv = await gen.generate(request, (p) => progress.push(p.ratio));
    expect(adv.id).toBe("srv-id");
    expect(adv.source).toBe("ai");
    expect(calls.filter((c) => c.action === "level").map((c) => c.levelIndex).sort()).toEqual([0, 1, 2]);
    expect(progress[progress.length - 1]).toBe(1);
  });
  it("retries transient failures and gives up on permanent ones", async () => {
    let n = 0;
    const flaky = fakeFetch((b) => b.action === "start" ? (n++ < 2 ? "network" : { status: 200, json: { generationId: "g", outline: { levels: [{}] } } })
      : b.action === "level" ? { status: 200, json: {} } : { status: 200, json: { adventure } });
    await new AdventureGenerator({ token: async () => "t", fetch: flaky.f, sleep: async () => {} }).generate(request, () => {});
    expect(flaky.calls.filter((c) => c.action === "start").length).toBe(3);

    const limited = fakeFetch(() => ({ status: 403, json: { error: { code: "rate_limited", message: "x", retryable: false } } }));
    const err = await new AdventureGenerator({ token: async () => "t", fetch: limited.f, sleep: async () => {} }).generate(request, () => {}).catch((e) => e);
    expect(err).toBeInstanceOf(GenerationError);
    expect((err as GenerationError).retryable).toBe(false);
    expect(limited.calls.length).toBe(1);
  });
  it("rejects malformed adventures and invalid requests", async () => {
    const bad = fakeFetch((b) => b.action === "start" ? { status: 200, json: { generationId: "g", outline: { levels: [{}] } } }
      : b.action === "level" ? { status: 200, json: {} } : { status: 200, json: { adventure: { title: "x", levels: [] } } });
    const err = await new AdventureGenerator({ token: async () => "t", fetch: bad.f, sleep: async () => {} }).generate(request, () => {}).catch((e) => e);
    expect((err as GenerationError).code).toBe("validation_failed");
    const inv = await new AdventureGenerator({ token: async () => "t", fetch: bad.f }).generate({ ...request, subject: "" }, () => {}).catch((e) => e);
    expect((inv as GenerationError).code).toBe("invalid_request");
  });
  it("needs a signed-in player", async () => {
    const { f } = fakeFetch(() => ({ status: 200, json: {} }));
    const err = await new AdventureGenerator({ token: async () => "", fetch: f }).generate(request, () => {}).catch((e) => e);
    expect((err as GenerationError).code).toBe("not_signed_in");
  });
});

describe("e2e fixtures", () => {
  it("the mocked AI adventure uses the real wire format and passes validation", () => {
    const adv = loadAdventure(sampleAdventure());
    expect(adv.levels).toHaveLength(2);
    expect(adv.levels[0].missions[0].questions[0].text).toMatch(/Volcano question/);
  });
});

describe("local store", () => {
  it("round-trips the save and survives corrupt data", () => {
    const kv = memoryKv();
    const store = new SaveStore(kv);
    const s = store.load();
    s.totalXp = 42; s.heroId = "zara";
    store.write(s);
    expect(new SaveStore(kv).load().totalXp).toBe(42);
    kv.setItem("kv_save_v1", "{broken");
    expect(new SaveStore(kv).load().totalXp).toBe(0);
  });
  it("keeps the starter, stores valid adventures, drops corrupt ones and tracks deletions", () => {
    const kv = memoryKv();
    const adv = { ...starterAdventure(), id: "custom-1", source: "ai", title: "Custom" };
    kv.setItem("kv_library_v1", JSON.stringify([serializeAdventure(adv), { title: "broken" }]));
    const lib = new Library(kv);
    expect(lib.list().map((a) => a.id)).toEqual([STARTER.id, "custom-1"]);
    expect(lib.remove(STARTER.id)).toBe(false);
    expect(lib.remove("custom-1")).toBe(true);
    expect(new Library(kv).pendingDeletes).toEqual(["custom-1"]);
    lib.confirmDeleted("custom-1");
    expect(new Library(kv).pendingDeletes).toEqual([]);
  });
});
