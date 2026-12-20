import { describe, expect, it } from "vitest";
import { QuestSession } from "../src/core/quest";
import { play, starterAdventure } from "./helpers";

describe("quest session", () => {
  it("shuffles options but records answers in the original order", () => {
    const m = starterAdventure().levels[0].missions[0];
    const s = new QuestSession(m, 42);
    s.start();
    const q = s.question!;
    const shown = s.options();
    expect([...shown].sort()).toEqual([...q.options].sort());
    const fb = s.answer(s.correctDisplayIndex());
    expect(fb.correct).toBe(true);
    expect(shown[fb.correctDisplayIndex]).toBe(q.options[q.correctAnswerIndex]);
    expect(s.originalAnswers()[0]).toBe(q.correctAnswerIndex);
    expect(() => s.answer(0)).toThrow();
  });

  it("wrong answers earn no XP and the session completes", () => {
    const m = starterAdventure().levels[0].missions[0];
    const s = play(m, 0);
    expect(s.state).toBe("completed");
    expect(s.runningXp).toBe(0);
    expect(s.reward().passed).toBe(false);
    expect(s.review().every((r) => !r.correct)).toBe(true);
  });

  it("different seeds give different orders, the same seed the same order", () => {
    const m = starterAdventure().levels[0].missions[0];
    const order = (seed: number) => { const s = new QuestSession(m, seed); s.start(); return s.options().join("|"); };
    expect(order(1)).toBe(order(1));
    const distinct = new Set(Array.from({ length: 12 }, (_, i) => order(i)));
    expect(distinct.size).toBeGreaterThan(1);
  });
});
