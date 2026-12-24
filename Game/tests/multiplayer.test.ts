import { describe, expect, it } from "vitest";
import { isNewer, parseCard, parseMatch, parsePose, PoseBuffer, PoseSender, quickMessage, ranking, screenKey, type Match } from "../src/core/match";
import { toServerError } from "../src/backend/rpc";
import { freeSpot } from "../src/actors/lumi";

const raw = (over: Record<string, unknown> = {}) => ({
  id: "s1", code: "ABCDEF", mode: "battle", status: "active", version: 3, you: "u1", host: "u1", adventure: { id: "a", title: "T", subject: "S" }, round: 1, rounds: 5, phase: "question",
  serverNow: "2026-12-24T10:00:00Z", phaseStartedAt: "2026-12-24T10:00:00Z", phaseEndsAt: "2026-12-24T10:00:25Z",
  players: [{ id: "u1", username: "Ana", avatar: "aria", level: 2, connected: true, score: 100, correct: 1 }, { id: "u2", username: "Ben", avatar: "leo", level: 1, connected: true, score: 140, correct: 1 }],
  question: { kind: "mcq", question: "Q?", options: ["a", "b", "c", "d"] }, ...over,
});

describe("match snapshots", () => {
  it("reads a snapshot and refuses anything else", () => {
    const m = parseMatch(raw())!;
    expect(m.question!.options).toHaveLength(4);
    expect(m.phaseEndsAt - m.phaseStartedAt).toBe(25000);
    expect(m.reveal).toBeNull();
    for (const bad of [null, "x", {}, { id: "s", status: "weird" }]) expect(parseMatch(bad)).toBeNull();
  });
  it("cleans player names (control characters, direction tricks, length)", () => {
    expect(parseCard({ id: "x", username: "\u202eevil\u0007 name that is far too long to show" }).username).toBe("evil name that is far to");
    expect(parseCard({ id: "x", username: "\u200b" }).username).toBe("Explorer");
  });
  it("keeps the newest snapshot", () => {
    const a = parseMatch(raw())!, b = parseMatch(raw({ version: 4 }))!;
    expect([isNewer(b, a), isNewer(a, b), isNewer(a, null)]).toEqual([true, false, true]);
    expect(isNewer(parseMatch(raw({ id: "s2", version: 1 }))!, b)).toBe(true);
    expect(isNewer(parseMatch(raw({ serverNow: "2026-12-24T09:59:59Z" }))!, a)).toBe(false);
    expect(screenKey(a)).toBe(screenKey(b));
    expect(screenKey(parseMatch(raw({ round: 2 }))!)).not.toBe(screenKey(a));
  });
  it("ranks by placement, then score; players who left are not shown", () => {
    const m = parseMatch(raw())!;
    expect(ranking(m).map((p) => p.username)).toEqual(["Ben", "Ana"]);
    const done: Match = { ...m, players: m.players.map((p, i) => ({ ...p, placement: i + 1 })) };
    expect(ranking(done).map((p) => p.username)).toEqual(["Ana", "Ben"]);
    expect(ranking({ ...m, players: m.players.map((p) => ({ ...p, left: p.id === "u2" })) })).toHaveLength(1);
  });
  it("knows only the fixed quick messages", () => {
    expect(quickMessage("hi")?.text).toBe("Hello!");
    expect([quickMessage("<b>"), quickMessage({}), quickMessage(undefined)]).toEqual([null, null, null]);
  });
});

describe("movement", () => {
  it("sends at most 5 positions a second, and a reminder while standing", () => {
    const s = new PoseSender();
    let sent = 0;
    for (let t = 0; t < 2000; t += 16) if (s.next({ x: t / 200, z: 0, h: 0, s: 0.6 }, t)) sent++;
    expect(sent).toBeGreaterThanOrEqual(9);
    expect(sent).toBeLessThanOrEqual(11);
    const idle = new PoseSender();
    sent = 0;
    for (let t = 0; t < 9000; t += 16) if (idle.next({ x: 1, z: 1, h: 0, s: 0 }, t)) sent++;
    expect(sent).toBe(3);
  });
  it("moves smoothly between positions, turns the short way, and jumps on a teleport", () => {
    const b = new PoseBuffer();
    expect(b.at(0)).toBeNull();
    b.push({ x: 0, z: 0, h: 3.1, s: 0.6 }, 1000);
    b.push({ x: 1, z: 0, h: -3.1, s: 0.6 }, 1200);
    const mid = b.at(1360)!; // drawn 260 ms late: half way
    expect(mid.x).toBeCloseTo(0.5, 5);
    expect(Math.abs(mid.h)).toBeGreaterThan(3.09);
    expect(b.at(5000)).toMatchObject({ x: 1, s: 0 });
    b.push({ x: 60, z: 0, h: 0, s: 0 }, 1400);
    expect(b.at(1560)!.x).toBe(60);
  });
  it("refuses impossible positions from other players", () => {
    expect(parsePose({ x: 1, z: 2, h: 0, s: 9 })).toEqual({ x: 1, z: 2, h: 0, s: 2 });
    for (const bad of [null, { x: 1e9, z: 0, h: 0, s: 0 }, { x: NaN, z: 0, h: 0, s: 0 }, { x: "1", z: 0, h: 0, s: 0 }]) expect(parsePose(bad)).toBeNull();
  });
});

describe("server errors", () => {
  it("become messages players understand", () => {
    expect(toServerError({ message: "session_full", code: "22023" }, 400).message).toBe("This room is full.");
    expect(toServerError({ message: "Could not find the function", code: "PGRST202" }, 404).code).toBe("not_deployed");
    expect(toServerError({ message: "TypeError: Failed to fetch" }, 0)).toMatchObject({ code: "offline", retryable: true });
    expect(toServerError({ message: "relation secret_table does not exist" }, 500).message).not.toContain("secret_table");
  });
});

describe("Lumi's place", () => {
  it("is free of props", () => {
    const box = { kind: "circle" as const, x: 0, z: 0, r: 1 };
    const s = freeSpot({ near: () => [box] }, { x: 0.2, z: 0 });
    expect(Math.hypot(s.x, s.z)).toBeGreaterThan(2.5);
    expect(freeSpot({ near: () => [] }, { x: 3, z: 4 })).toEqual({ x: 3, z: 4 });
  });
});
