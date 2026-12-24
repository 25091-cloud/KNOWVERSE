import { describe, expect, it } from "vitest";
import { accuracyChange, adventureDifficulty, dailySeries, levelName, parseStats, percent, recommend, subjectLevel, type LearningStats, type RecommendContext, type TopicStat } from "../src/core/insights";

const now = new Date("2026-12-24T10:00:00Z");
const topic = (over: Partial<TopicStat>): TopicStat => ({ subject: "Python", topic: "Loops", adventure_id: "a", level_index: 2, answered: 10, correct: 5, recent: 10, accuracy: 0.5, state: "weak", last_at: "2026-12-23T10:00:00Z", ...over });
const stats = (over: Partial<LearningStats> = {}): LearningStats => ({
  generated_at: "", totals: { answered: 40, correct: 30, week_answered: 20, week_correct: 16, prev_answered: 20, prev_correct: 12, active_days_week: 3 }, days: [], topics: [], skills: [], difficulty: [], open_mistakes: 0, ...over,
});
const ctx = (over: Partial<RecommendContext["adventure"]> = {}, savedMission: string | null = null): RecommendContext => ({ savedMission, adventure: { id: "a", title: "Python Quest", subject: "Python", complete: false, next: "The Looping Path", ...over }, now });
const ids = (s: LearningStats | null, c = ctx(), max = 3) => recommend(s, c, max).map((r) => r.id);

describe("learning insights", () => {
  it("reads server statistics defensively", () => {
    expect(parseStats(null)).toBeNull();
    expect(parseStats("x")).toBeNull();
    const s = parseStats({ totals: { answered: "12", correct: 3 }, topics: [{ topic: "A", state: "hacked", accuracy: "0.4" }, { nope: 1 }, null], days: "no", difficulty: [{ subject: "X", level: 99, answered: 9 }] })!;
    expect(s.totals.answered).toBe(12);
    expect(s.topics).toHaveLength(1);
    expect(s.topics[0]).toMatchObject({ state: "new", accuracy: 0.4, adventure_id: null });
    expect([s.days, s.difficulty[0].level]).toEqual([[], 5]);
  });
  it("compares weeks only with enough answers", () => {
    expect(accuracyChange(stats())).toBe(20);
    expect(accuracyChange(stats({ totals: { ...stats().totals, prev_answered: 4, prev_correct: 4 } }))).toBeNull();
    expect([percent(null), percent(0.666)]).toEqual(["–", "67%"]);
  });
  it("fills days without answers", () => {
    const d = dailySeries(stats({ days: [{ day: "2026-12-24", answered: 5, correct: 4 }, { day: "2026-12-20", answered: 2, correct: 1 }] }), now, 7);
    expect(d.map((x) => x.answered)).toEqual([0, 0, 2, 0, 0, 0, 5]);
    expect(d[0].day).toBe("2026-12-18");
  });
  it("does not judge a level from a few answers", () => {
    const s = stats({ difficulty: [{ subject: "Python", level: 4, answered: 24 }, { subject: "Art", level: 3, answered: 5 }] });
    expect([subjectLevel(s, " python "), subjectLevel(s, "Art"), subjectLevel(s, "Music"), subjectLevel(null, "Python")]).toEqual([4, null, null, null]);
    expect([1, 2, 3, 4, 5].map(adventureDifficulty)).toEqual(["Easy", "Easy", "Medium", "Hard", "Hard"]);
    expect([levelName(1), levelName(5)]).toEqual(["Foundation", "Expert"]);
  });
});

describe("recommendations", () => {
  it("starts with the unfinished mission, then the weak topic, then the mistakes", () => {
    expect(ids(stats({ topics: [topic({})], open_mistakes: 4 }), ctx({}, "Bytes"))).toEqual(["resume", "weak", "review"]);
  });
  it("sends the player to the earlier level a weak topic builds on", () => {
    const s = stats({ topics: [topic({}), topic({ topic: "Variables", level_index: 0, state: "learning", accuracy: 0.65 }), topic({ topic: "Strings", level_index: 1, state: "strong", accuracy: 0.9 })] });
    const r = recommend(s, ctx())[0];
    expect(r.id).toBe("prerequisite");
    expect(r.action).toEqual({ type: "practice", adventureId: "a", topic: "Variables" });
  });
  it("ignores topics whose adventure was deleted", () => { expect(ids(stats({ topics: [topic({ adventure_id: null })] }))).toEqual(["continue"]); });
  it("refreshes strong topics after a week", () => {
    expect(ids(stats({ topics: [topic({ state: "strong", accuracy: 0.95, last_at: "2026-12-10T10:00:00Z" })] }))).toEqual(["refresh", "continue"]);
    expect(ids(stats({ topics: [topic({ state: "strong", accuracy: 0.95 })] }))).toEqual(["continue"]);
  });
  it("offers a new adventure at the right difficulty when one is finished, a battle to strong players", () => {
    const strong = stats({ difficulty: [{ subject: "Python", level: 4, answered: 40 }] });
    expect(recommend(strong, ctx({ complete: true, next: null }))[0].action).toEqual({ type: "create", subject: "Python", difficulty: "Hard" });
    expect(ids(strong)).toEqual(["challenge", "continue"]);
  });
  it("works without statistics", () => { expect(ids(null)).toEqual(["continue"]); });
});
