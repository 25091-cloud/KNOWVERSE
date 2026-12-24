// Turns the server's learning statistics (get_learning_stats) into what the player sees: trends, labels and the
// next best activities. Pure and rule-based, so every recommendation can be explained and tested.

export type TopicState = "new" | "weak" | "learning" | "strong";

export interface TopicStat {
  subject: string; topic: string; adventure_id: string | null; level_index: number | null;
  answered: number; correct: number; recent: number; accuracy: number; state: TopicState; last_at: string;
}
export interface LearningStats {
  generated_at: string;
  totals: { answered: number; correct: number; week_answered: number; week_correct: number; prev_answered: number; prev_correct: number; active_days_week: number };
  days: { day: string; answered: number; correct: number }[];
  topics: TopicStat[];
  skills: { subject: string; skill: string; answered: number; correct: number }[];
  /** Adaptive level per subject, 1 (Foundation) to 5 (Expert). */
  difficulty: { subject: string; level: number; answered: number }[];
  open_mistakes: number;
}

export const LEVEL_NAMES = ["Foundation", "Easy", "Medium", "Hard", "Expert"];
export const levelName = (level: number) => LEVEL_NAMES[Math.min(5, Math.max(1, Math.round(level))) - 1];
/** The three difficulties an adventure can have. */
export const adventureDifficulty = (level: number): "Easy" | "Medium" | "Hard" => (level <= 2 ? "Easy" : level === 3 ? "Medium" : "Hard");

export const STATE_LABEL: Record<TopicState, { icon: string; label: string }> = {
  weak: { icon: "▲", label: "Needs practice" },
  learning: { icon: "◐", label: "Getting there" },
  strong: { icon: "✓", label: "Strong" },
  new: { icon: "○", label: "Just started" },
};

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v !== "" && Number.isFinite(Number(v)) ? Number(v) : 0);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);
const text = (v: unknown) => (typeof v === "string" ? v : "");

/** Reads a server (or cached) answer defensively; null when it is not a statistics object. */
export function parseStats(raw: unknown): LearningStats | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>, t = (o.totals ?? null) as Record<string, unknown> | null;
  if (!t) return null;
  const states: TopicState[] = ["new", "weak", "learning", "strong"];
  return {
    generated_at: text(o.generated_at),
    totals: {
      answered: num(t.answered), correct: num(t.correct), week_answered: num(t.week_answered), week_correct: num(t.week_correct),
      prev_answered: num(t.prev_answered), prev_correct: num(t.prev_correct), active_days_week: num(t.active_days_week),
    },
    days: list(o.days).map((d) => ({ day: text(d.day).slice(0, 10), answered: num(d.answered), correct: num(d.correct) })).filter((d) => d.day),
    topics: list(o.topics).map((x) => ({
      subject: text(x.subject), topic: text(x.topic), adventure_id: text(x.adventure_id) || null, level_index: typeof x.level_index === "number" ? x.level_index : null,
      answered: num(x.answered), correct: num(x.correct), recent: num(x.recent), accuracy: num(x.accuracy),
      state: states.includes(x.state as TopicState) ? (x.state as TopicState) : "new", last_at: text(x.last_at),
    })).filter((x) => x.topic),
    skills: list(o.skills).map((x) => ({ subject: text(x.subject), skill: text(x.skill), answered: num(x.answered), correct: num(x.correct) })),
    difficulty: list(o.difficulty).map((x) => ({ subject: text(x.subject), level: Math.min(5, Math.max(1, num(x.level) || 3)), answered: num(x.answered) })),
    open_mistakes: num(o.open_mistakes),
  };
}

const sameSubject = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const ratio = (correct: number, answered: number): number | null => (answered > 0 ? correct / answered : null);
export const percent = (r: number | null) => (r === null ? "–" : `${Math.round(r * 100)}%`);

/** Accuracy this week against last week, in points; null when either week has fewer than 5 answers. */
export function accuracyChange(s: LearningStats): number | null {
  const t = s.totals;
  if (t.week_answered < 5 || t.prev_answered < 5) return null;
  return Math.round((t.week_correct / t.week_answered) * 100) - Math.round((t.prev_correct / t.prev_answered) * 100);
}

/** The adaptive level for a subject, or null when there is not enough history (one block of 8 answers). */
export function subjectLevel(s: LearningStats | null, subject: string): number | null {
  const d = s?.difficulty.find((x) => sameSubject(x.subject, subject));
  return d && d.answered >= 8 ? d.level : null;
}

/** Every day of the last `count` days (UTC, like the server), with zeros for days without answers. */
export function dailySeries(s: LearningStats, now: Date, count = 28): { day: string; answered: number; correct: number }[] {
  const by = new Map(s.days.map((d) => [d.day, d]));
  return Array.from({ length: count }, (_, i) => {
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (count - 1 - i))).toISOString().slice(0, 10);
    return by.get(day) ?? { day, answered: 0, correct: 0 };
  });
}

export type Action =
  | { type: "resume" }
  | { type: "review" }
  | { type: "practice"; adventureId: string; topic: string }
  | { type: "continue" }
  | { type: "create"; subject: string; difficulty: "Easy" | "Medium" | "Hard" }
  | { type: "battle" };

export interface Recommendation { id: string; icon: string; title: string; reason: string; button: string; action: Action }

export interface RecommendContext {
  /** The unfinished mission, if one is saved. */
  savedMission: string | null;
  adventure: { id: string; title: string; subject: string; complete: boolean; next: string | null };
  now: Date;
}

const DAY = 86_400_000;

/** The most useful next steps, best first (at most `max`). */
export function recommend(s: LearningStats | null, c: RecommendContext, max = 3): Recommendation[] {
  const out: Recommendation[] = [];
  if (c.savedMission) out.push({ id: "resume", icon: "▶", title: `Finish “${c.savedMission}”`, reason: "You stopped in the middle of this mission. Your answers are saved.", button: "Continue", action: { type: "resume" } });
  const practise = (t: TopicStat): Action => ({ type: "practice", adventureId: t.adventure_id!, topic: t.topic });
  if (s) {
    const usable = s.topics.filter((t) => t.adventure_id);
    const weak = usable.filter((t) => t.state === "weak").sort((a, b) => a.accuracy - b.accuracy);
    const w = weak[0];
    if (w) {
      // Later levels build on earlier ones: an unsteady earlier level of the same adventure comes first.
      const base = usable.filter((t) => t.adventure_id === w.adventure_id && t.level_index !== null && w.level_index !== null && t.level_index < w.level_index
        && (t.state === "weak" || (t.state === "learning" && t.accuracy < 0.75))).sort((a, b) => b.level_index! - a.level_index!)[0];
      if (base) out.push({ id: "prerequisite", icon: "🧱", title: `Strengthen “${base.topic}” first`, reason: `“${w.topic}” builds on it, and you had ${percent(base.accuracy)} there.`, button: "Practise", action: practise(base) });
      else out.push({ id: "weak", icon: "🎯", title: `Practise “${w.topic}”`, reason: `You got ${percent(w.accuracy)} of your last ${w.recent} answers right. Short practice at your level helps most here.`, button: "Practise", action: practise(w) });
    }
    if (s.open_mistakes > 0) out.push({ id: "review", icon: "🔁", title: `Revise ${s.open_mistakes} mistake${s.open_mistakes === 1 ? "" : "s"}`, reason: "Answer the questions you missed again. A right answer clears them.", button: "Revise", action: { type: "review" } });
    const stale = usable.filter((t) => t.state === "strong" && c.now.getTime() - Date.parse(t.last_at) > 7 * DAY).sort((a, b) => a.last_at.localeCompare(b.last_at))[0];
    if (stale) out.push({ id: "refresh", icon: "🌿", title: `Refresh “${stale.topic}”`, reason: "You know this well, but you have not used it for over a week.", button: "Practise", action: practise(stale) });
    const level = subjectLevel(s, c.adventure.subject);
    if (c.adventure.complete) {
      const d = adventureDifficulty(level ?? 3);
      out.push({ id: "create", icon: "✨", title: `New ${c.adventure.subject} adventure`, reason: `You finished “${c.adventure.title}”. ${level !== null ? `Your results fit ${d.toLowerCase()} difficulty now.` : "Go on with new questions."}`, button: "Create", action: { type: "create", subject: c.adventure.subject, difficulty: d } });
    } else if (level !== null && level >= 4 && !weak.length) {
      out.push({ id: "challenge", icon: "⚔️", title: "Challenge a friend", reason: `You are at ${levelName(level)} level in ${c.adventure.subject}. A quiz battle tests you under time pressure.`, button: "Play", action: { type: "battle" } });
    }
  }
  if (c.adventure.next) out.push({ id: "continue", icon: "🌍", title: `Next mission: “${c.adventure.next}”`, reason: `Go on with ${c.adventure.title}.`, button: "Go", action: { type: "continue" } });
  return out.slice(0, max);
}
