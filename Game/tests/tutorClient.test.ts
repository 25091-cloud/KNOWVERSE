import { describe, expect, it } from "vitest";
import { parseTutorMessage, TutorClient } from "../src/backend/tutor";
import { Learning } from "../src/backend/learning";
import type { Auth } from "../src/backend/auth";
import type { KeyValueStore } from "../src/game/store";

const memory = (): KeyValueStore & { data: Map<string, string> } => { const data = new Map<string, string>(); return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) }; };
const exercise = { question: "How many bits are in a byte?", options: ["8", "4", "16", "2"], correctAnswerIndex: 0, explanation: "A byte has eight bits.", difficulty: "Easy", xpReward: 10 };

describe("tutor client", () => {
  const auth = { client: null, userId: "u1", token: async () => "tok" };
  const server = (status: number, body: unknown) => {
    const sent: Record<string, unknown>[] = [];
    const f = (async (_u: string, i: RequestInit) => { sent.push(JSON.parse(String(i.body))); return new Response(JSON.stringify(body), { status }); }) as unknown as typeof fetch;
    return { f, sent };
  };
  it("continues the conversation of an adventure and keeps the usage", async () => {
    const kv = memory(), { f, sent } = server(200, { conversationId: "c1", message: { mode: "ask", text: "Hi", suggestions: ["Why?", 5, ""] }, usage: { used: 2, limit: 15 } });
    const t = new TutorClient(auth, kv, { fetch: f });
    const m = await t.chat("adv", "ask", "Hello", null);
    expect(m).toMatchObject({ role: "tutor", text: "Hi", suggestions: ["Why?", "5"] });
    expect(t.usage).toEqual({ used: 2, limit: 15 });
    await new TutorClient(auth, kv, { fetch: f }).chat("adv", "ask", "Again", null);
    await t.chat("other", "ask", "New", null);
    expect(sent.map((s) => s.conversationId)).toEqual([null, "c1", null]);
    expect(JSON.stringify(sent)).not.toContain("u1");
  });
  it("sends only a reference to the question", async () => {
    const { f, sent } = server(200, { message: { text: "ok" } });
    await new TutorClient(auth, memory(), { fetch: f }).chat("adv", "hint", "", { adventureId: "adv", missionKey: "L1-M1", index: 2, answered: false, given: "" });
    expect(sent[0].question).toEqual({ missionKey: "L1-M1", index: 2, answered: false, given: "" });
  });
  it("turns server errors into readable ones", async () => {
    const chat = (status: number, body: unknown) => new TutorClient(auth, memory(), { fetch: server(status, body).f }).chat("a", "ask", "x", null);
    await expect(chat(403, { error: { code: "rate_limited", message: "Rest.", retryable: false } })).rejects.toMatchObject({ code: "rate_limited", message: "Rest.", retryable: false });
    await expect(chat(404, { message: "Function not found" })).rejects.toMatchObject({ code: "not_deployed" });
    await expect(chat(200, { message: { text: "" } })).rejects.toMatchObject({ code: "ai_malformed" });
  });
  it("drops broken exercises instead of showing them", () => {
    expect(parseTutorMessage({ text: "x", practice: { id: "p", topic: "t", questions: [exercise] } }).practice?.questions[0].text).toBe(exercise.question);
    expect(parseTutorMessage({ text: "x", practice: { id: "p", topic: "t", questions: [{ ...exercise, options: ["8"] }] } }).practice).toBeNull();
    expect(parseTutorMessage({ text: "x", activity: { type: "delete everything" } }).activity).toBeNull();
  });
});

describe("learning results", () => {
  const setup = (answers: (() => { error: { message: string; code?: string } | null; status: number; data?: unknown })[]) => {
    const calls: string[] = [];
    const client = { rpc: async (n: string) => { calls.push(n); return answers.shift()?.() ?? { data: null, error: null, status: 200 }; } };
    const auth = { client, userId: "u1", signedIn: true, token: async () => "t" } as unknown as Auth;
    return { calls, auth };
  };
  const offline = () => ({ data: null, error: { message: "Failed to fetch" }, status: 0 });
  it("wait on the device until the server accepts them", async () => {
    const kv = memory(), { calls, auth } = setup([offline]);
    const l = new Learning(auth, kv);
    await l.submitPractice("p1", [0], [null]);
    expect(l.pending).toBe(1);
    const next = new Learning(auth, kv); // the game was closed and opened again
    expect(next.pending).toBe(1);
    await next.flush();
    expect([next.pending, calls.length]).toEqual([0, 2]);
  });
  it("are dropped when the server will never accept them, or belong to another account", async () => {
    const { auth } = setup([() => ({ data: null, error: { message: "Unknown practice", code: "22023" }, status: 400 })]);
    const l = new Learning(auth, memory());
    await l.submitPractice("nope", [0], [null]);
    expect(l.pending).toBe(0);
    const kv = memory(), a = setup([offline]);
    await new Learning(a.auth, kv).submitPractice("p1", [0], [null]);
    const other = setup([]);
    const l2 = new Learning({ ...other.auth, userId: "u2" } as unknown as Auth, kv);
    await l2.flush();
    expect([l2.pending, other.calls.length]).toEqual([0, 0]);
  });
  it("cached statistics belong to one account", async () => {
    const kv = memory(), stats = { totals: { answered: 3, correct: 2 }, topics: [], days: [] };
    await new Learning(setup([() => ({ data: stats, error: null, status: 200 })]).auth, kv).refresh();
    expect(new Learning(setup([]).auth, kv).loadCache()?.totals.answered).toBe(3);
    expect(new Learning({ ...setup([]).auth, userId: "u2" } as unknown as Auth, kv).loadCache()).toBeNull();
  });
});
