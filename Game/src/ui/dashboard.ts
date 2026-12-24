// The learning dashboard: what to do next, how the last weeks went, which topics are solid and which are not.
// Numbers come from the server (graded answers); recommendations are rules in core/insights.ts.
import type { Game } from "../game/game";
import {
  accuracyChange, dailySeries, LEVEL_NAMES, levelName, percent, ratio, recommend, STATE_LABEL, type Action, type LearningStats, type Recommendation, type TopicState,
} from "../core/insights";
import { MODES, type ModeId } from "../core/learningModes";
import { visibleStreak } from "../core/learning";
import { completedMissionCount } from "../core/save";
import type { MatchStats } from "../backend/multiplayer";
import { button, clear, fmt, h, text } from "./dom";

const dayLabel = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const COUNT = 28;

export class Dashboard {
  constructor(private readonly game: Game) {}

  open() {
    const g = this.game;
    const body = h("div", { class: "dash", "data-test": "dashboard" });
    const status = h("div", { class: "muted small", "data-test": "dash-status" }, "Loading your latest results…");
    let match: MatchStats | null = null;
    const render = (stats: LearningStats | null) => { clear(body); body.append(...this.content(stats, match)); };
    render(g.learning.loadCache());
    g.ui.openPanel(g.ui.panel("Learning dashboard", [status, body], { wide: true }));
    void (async () => {
      try {
        if (!(await g.ensureOnline())) throw new Error("No connection to the server.");
        await g.sync.flush(6000);
        const [stats, m] = await Promise.all([g.learning.refresh(), g.multiplayer.stats().catch(() => null)]);
        match = m;
        if (!body.isConnected) return;
        render(stats);
        status.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
      } catch (e) {
        if (!body.isConnected) return;
        const at = g.learning.stats?.generated_at;
        status.textContent = `${(e as Error).message} ${at ? `Showing your results from ${new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}.` : "Detailed results appear when you are online."}`;
      }
    })();
  }

  recommendations(stats: LearningStats | null): Recommendation[] {
    const g = this.game, next = g.director.objective().mission;
    return recommend(stats, {
      savedMission: g.savedMission()?.mission.title ?? null,
      adventure: { id: g.adventure.id, title: g.adventure.title, subject: g.adventure.subject, complete: g.director.progress.isComplete, next: next?.title ?? null },
      now: new Date(),
    });
  }

  private run(a: Action) {
    const g = this.game;
    switch (a.type) {
      case "resume": g.ui.closeAllPanels(); g.resumeMission(); break;
      case "review": void g.startReview(() => this.open()); break;
      case "practice": void g.practiseTopic(a.adventureId, a.topic, () => this.open()); break;
      case "continue": g.ui.closeAllPanels(); if (g.mode === "menu") g.play(); break;
      case "create": g.screens.openCreatorFor(a.subject, a.difficulty); break;
      case "battle": g.together.open(); break;
    }
  }

  private content(s: LearningStats | null, match: MatchStats | null): HTMLElement[] {
    const out: HTMLElement[] = [];
    const recs = this.recommendations(s);
    if (recs.length) {
      out.push(h("h2", null, "What to do next"), h("div", { class: "recs", "data-test": "recommendations" }, ...recs.map((r, i) =>
        h("div", { class: `rec${i === 0 ? " first" : ""}`, "data-test": `rec-${r.id}` }, h("span", { class: "rec-icon" }, r.icon), h("div", { class: "grow" }, h("b", { dir: "auto" }, r.title), h("div", { class: "muted small", dir: "auto" }, r.reason)),
          button(r.button, () => this.run(r.action), i === 0 ? "btn small" : "btn small secondary")))));
    }
    if (!s || !s.totals.answered) {
      const save = this.game.save;
      out.push(h("h2", null, "On this device"), h("div", { class: "stats" }, tile("Missions passed", fmt(completedMissionCount(save))), tile("Correct answers", fmt(save.totalCorrect)), tile("Learning streak", days(visibleStreak(save, new Date()))), tile("Total XP", fmt(save.totalXp))),
        h("p", { class: "muted" }, s ? "Finish a mission and your progress, strengths and weak topics appear here." : ""));
      return out;
    }
    const t = s.totals, change = accuracyChange(s), more = t.week_answered - t.prev_answered;
    out.push(h("h2", null, "This week"), h("div", { class: "stats" },
      tile("Right answers", percent(ratio(t.week_correct, t.week_answered)), change === null ? null : delta(change, " points")),
      tile("Questions answered", fmt(t.week_answered), t.prev_answered ? delta(more, "") : null),
      tile("Days with practice", `${t.active_days_week} of 7`), tile("Learning streak", days(visibleStreak(this.game.save, new Date())))),
      ...(t.prev_answered ? [h("div", { class: "muted small", style: "margin-top:6px" }, "Compared with the seven days before.")] : []));
    out.push(...this.activity(s), ...this.topics(s));
    if (s.skills.length) {
      const subjects = [...new Set(s.skills.map((x) => x.subject))];
      out.push(h("h2", null, "Skills"), h("div", { class: "bars" }, ...s.skills.map((x) => {
        const m = MODES[x.skill as ModeId], r = ratio(x.correct, x.answered) ?? 0;
        return barRow(`${m ? `${m.icon} ${m.title}` : x.skill}${subjects.length > 1 ? ` · ${x.subject}` : ""}`, r, `${x.correct} of ${x.answered} right`);
      })));
    }
    if (s.difficulty.length) {
      out.push(h("h2", null, "Your difficulty"), h("p", { class: "muted small", style: "margin:0 0 8px" }, "It moves one step after every eight answers: up when you get at least seven right, down at four or fewer. Lumi's exercises use it."),
        h("div", { class: "stack" }, ...s.difficulty.slice(0, 4).map((d) => {
          const known = d.answered >= 8;
          return h("div", { class: "level-row" }, h("b", { class: "grow", dir: "auto" }, d.subject),
            h("span", { class: "steps", role: "img", "aria-label": known ? `Level ${d.level} of 5, ${levelName(d.level)}` : "Not enough answers yet" }, ...LEVEL_NAMES.map((_, i) => h("i", { class: known && i < d.level ? "on" : "" }))),
            h("span", { class: "level-name" }, known ? levelName(d.level) : `${8 - d.answered} more answers`));
        })));
    }
    if (match && (match.battles || match.coop)) {
      out.push(h("h2", null, "With friends"), h("div", { class: "stats" }, tile("Quiz battles won", `${match.wins} of ${match.battles}`), tile("Team missions won", `${match.coopWon} of ${match.coop}`)));
    }
    return out;
  }

  /** Stacked columns per day with a tooltip, a legend and a table. */
  private activity(s: LearningStats): HTMLElement[] {
    const data = dailySeries(s, new Date(), COUNT), max = Math.max(4, ...data.map((d) => d.answered));
    const step = max <= 10 ? 5 : max <= 40 ? 10 : max <= 100 ? 25 : 50, top = Math.ceil(max / step) * step;
    const tip = h("div", { class: "chart-tip hidden", role: "status" });
    const cols = h("div", { class: "chart-cols" });
    data.forEach((d, i) => {
      const wrong = d.answered - d.correct, label = `${dayLabel(d.day)}: ${d.answered ? `${d.correct} right, ${wrong} wrong` : "no answers"}`;
      const col = h("div", { class: "chart-col", tabIndex: 0, "aria-label": label },
        h("div", { class: "chart-stack", style: `height:${(100 * d.answered) / top}%` }, wrong ? h("i", { class: "wrong", style: `flex:${wrong}` }) : null, d.correct ? h("i", { class: "right", style: `flex:${d.correct}` }) : null));
      const show = () => {
        tip.replaceChildren(h("b", null, dayLabel(d.day)), h("div", null, d.answered ? `${d.correct} right · ${wrong} wrong` : "No answers"));
        tip.classList.remove("hidden");
        tip.style.left = `${Math.min(88, Math.max(12, ((i + 0.5) / data.length) * 100))}%`;
      };
      col.addEventListener("pointerenter", show); col.addEventListener("focus", show); col.addEventListener("pointerdown", show);
      cols.append(col);
    });
    const plot = h("div", { class: "chart-plot" }, ...[1, 0.5].map((f) => h("div", { class: "chart-grid", style: `bottom:${f * 100}%` }, h("span", null, String(top * f)))), cols, tip);
    plot.addEventListener("pointerleave", () => tip.classList.add("hidden"));
    const table = h("div", { class: "chart-table hidden" }, h("table", null, h("thead", null, h("tr", null, h("th", null, "Day"), h("th", null, "Right"), h("th", null, "Wrong"))),
      h("tbody", null, ...data.filter((d) => d.answered).reverse().map((d) => h("tr", null, h("td", null, dayLabel(d.day)), h("td", null, String(d.correct)), h("td", null, String(d.answered - d.correct)))))));
    const toggle = button("Show as table", () => { const on = table.classList.toggle("hidden"); toggle.textContent = on ? "Show as table" : "Hide table"; }, "btn ghost small");
    return [h("h2", null, "Answers per day, last 4 weeks"), h("div", { class: "card chart", "data-test": "activity-chart" },
      h("div", { class: "row chart-legend" }, h("span", null, h("i", { class: "key right" }), "Right"), h("span", null, h("i", { class: "key wrong" }), "Wrong"), h("span", { style: "flex:1" }), toggle),
      plot, h("div", { class: "chart-x" }, h("span", null, dayLabel(data[0].day)), h("span", null, dayLabel(data[Math.floor(COUNT / 2)].day)), h("span", null, "Today")), table)];
  }

  private topics(s: LearningStats): HTMLElement[] {
    const subjects = [...new Set(s.topics.map((t) => t.subject))];
    const order: Record<TopicState, number> = { weak: 0, learning: 1, new: 2, strong: 3 };
    const list = h("div", { class: "bars", "data-test": "topics" });
    let all = false;
    const render = (subject: string) => {
      const rows = s.topics.filter((t) => !subject || t.subject === subject).sort((a, b) => order[a.state] - order[b.state] || a.accuracy - b.accuracy);
      clear(list);
      for (const t of rows.slice(0, all ? rows.length : 8)) {
        const l = STATE_LABEL[t.state];
        list.append(barRow(t.topic, t.accuracy, `${t.recent} recent answer${t.recent === 1 ? "" : "s"}${!subject && subjects.length > 1 ? ` · ${t.subject}` : ""}`,
          h("span", { class: `state ${t.state}` }, `${l.icon} ${l.label}`),
          t.adventure_id && t.state !== "strong" && this.game.library.has(t.adventure_id) ? button("Practise", () => void this.game.practiseTopic(t.adventure_id!, t.topic, () => this.open()), "btn small ghost") : null));
      }
      if (!all && rows.length > 8) list.append(button(`Show all ${rows.length} topics`, () => { all = true; render(subject); }, "btn ghost small"));
    };
    render("");
    const filter = subjects.length > 1 ? h("label", { class: "field", style: "max-width:320px;margin-bottom:10px" }, "Subject", h("select", { onChange: (e: Event) => render((e.target as HTMLSelectElement).value) }, h("option", { value: "" }, "All subjects"), ...subjects.map((x) => h("option", { value: x }, x)))) : null;
    const m = s.open_mistakes;
    return [h("h2", null, "Topics"), h("p", { class: "muted small", style: "margin:0 0 8px" }, "Share of right answers among your last 20 in each topic."),
      ...(filter ? [filter] : []), list,
      ...(m ? [h("div", { class: "card row", style: "margin-top:12px" }, h("span", { class: "grow" }, h("b", null, `${m} question${m === 1 ? "" : "s"} to revise`), h("div", { class: "muted small" }, "Answer them again. A right answer removes them from this list.")), button("Revise", () => this.run({ type: "review" }), "btn small", { "data-test": "dash-review" }))] : [])];
  }
}

const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
const tile = (label: string, value: string, extra: HTMLElement | null = null) => h("div", { class: "stat" }, h("small", null, label), h("b", null, value), extra);
const delta = (n: number, unit: string) => h("span", { class: `delta ${n > 0 ? "up" : n < 0 ? "down" : ""}` }, n === 0 ? "= same" : `${n > 0 ? "▲" : "▼"} ${Math.abs(n)}${unit}`);

function barRow(label: string, r: number, note: string, state: HTMLElement | null = null, action: HTMLElement | null = null) {
  return h("div", { class: "bar-row" }, h("div", { class: "bar-head" }, text("span", label, "bar-label"), state, action),
    h("div", { class: "bar-line" }, h("div", { class: "track" }, h("i", { style: `width:${Math.round(r * 100)}%` })), h("b", null, percent(r))), h("div", { class: "muted small", dir: "auto" }, note));
}
