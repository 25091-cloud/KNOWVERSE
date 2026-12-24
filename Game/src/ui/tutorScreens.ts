// Lumi's dialogue: six ways to learn, the conversation, follow-up exercises and the way into practice and revision.
// Everything the AI writes is inserted as text, never as HTML.
import type { Game } from "../game/game";
import type { TutorActivity, TutorMessage, TutorMode, TutorPractice, TutorQuestion } from "../backend/tutor";
import { ServerError } from "../backend/rpc";
import { checkTyped, expectedAnswer } from "../core/answers";
import { levelName, percent, subjectLevel } from "../core/insights";
import { button, clear, h, text } from "./dom";
import { LUMI_NAME } from "../actors/lumi";
import { lumiPortrait } from "./lumiPortrait";
import { questionCard } from "./questionCard";

interface ModeInfo { id: TutorMode; icon: string; label: string; placeholder: string }
const MODES: ModeInfo[] = [
  { id: "ask", icon: "💬", label: "Ask anything", placeholder: "Ask about your subject…" },
  { id: "explain", icon: "🌱", label: "Explain this", placeholder: "What should Lumi explain more simply?" },
  { id: "hint", icon: "🧭", label: "Help me solve", placeholder: "Where are you stuck? (optional)" },
  { id: "practice", icon: "🎯", label: "Practice with me", placeholder: "Or type a topic to practise…" },
  { id: "review", icon: "🔁", label: "Review my mistakes", placeholder: "Ask about your mistakes…" },
  { id: "code", icon: "💻", label: "Code assistant", placeholder: "Paste code or describe the problem…" },
];

/** The exercise on the screen when Lumi was called from a mission. */
export interface TutorCall { question: TutorQuestion; questionText: string; mode: "hint" | "explain" | "ask" }

type Entry = { kind: "message"; m: TutorMessage } | { kind: "error"; message: string; retry: (() => void) | null };

export class TutorScreens {
  /** The conversation per adventure, kept while the game runs. */
  private logs = new Map<string, Entry[]>();
  private loaded = new Set<string>();
  private followUps = new WeakMap<TutorPractice, HTMLElement>();
  constructor(private readonly game: Game) {}

  /** Forgets everything on this device (another account, new game). */
  reset() { this.logs.clear(); this.loaded.clear(); }

  open(call: TutorCall | null = null) {
    const g = this.game;
    const adventure = (call && g.library.get(call.question.adventureId)) || g.adventure;
    const log: Entry[] = this.logs.get(adventure.id) ?? [];
    this.logs.set(adventure.id, log);
    const programming = adventure.category === "programming" || /program|python|java|script|coding|c\+\+|c#|sql|html|computer/i.test(adventure.subject);
    const modes = MODES.filter((m) => m.id !== "code" || programming);
    let mode: TutorMode = call?.mode ?? "ask";
    let busy: AbortController | null = null;
    const inMission = !!call;

    const list = h("div", { class: "tutor-log", role: "log", "aria-live": "polite", "data-test": "tutor-log" });
    const tools = h("div", { class: "tutor-tools" });
    const usage = h("span", { class: "muted small", "data-test": "tutor-usage" });
    const input = h("textarea", { rows: 1, maxLength: 800, "aria-label": "Your message to Lumi", "data-test": "tutor-input",
      onKeydown: (e: KeyboardEvent) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } else if (e.key === "Escape") g.ui.closePanel(); } }) as HTMLTextAreaElement;
    const send = button("➤", () => submit(), "btn small tutor-send", { "aria-label": "Send", "data-test": "tutor-send" });
    const chips = modes.map((m) => button(h("span", null, `${m.icon} ${m.label}`), () => setMode(m.id, true), "chip", { "data-test": `tutor-mode-${m.id}`, "aria-pressed": "false" }));
    const level = subjectLevel(g.learning.loadCache(), adventure.subject);
    const obj = g.director.objective();
    const context = [adventure.title, adventure.id === g.adventure.id ? obj.levelTitle : "", level !== null ? `Difficulty: ${levelName(level)}` : ""].filter(Boolean).join(" · ");

    const showUsage = () => { const u = g.tutor.usage; usage.textContent = u ? `${Math.max(0, u.limit - u.used)} of ${u.limit} questions left today` : ""; };
    const scroll = () => requestAnimationFrame(() => { list.scrollTop = list.scrollHeight; });

    const render = () => {
      clear(list);
      if (!log.length) list.append(this.bubble("tutor", h("div", { dir: "auto" }, inMission ? "I'm here. Let's look at this question together." : `Hello, ${g.save.username || "explorer"}! I'm Lumi, keeper of this lantern. What shall we light up in ${adventure.subject} today?`)));
      for (const e of log) {
        if (e.kind === "error") {
          list.append(h("div", { class: "error", role: "alert", "data-test": "tutor-error" }, e.message, e.retry ? h("div", { style: "margin-top:8px" }, button("↻ Try again", e.retry, "btn small secondary")) : null));
        } else list.append(this.message(e.m, { inMission, last: e === log[log.length - 1], send: (t) => void ask(mode === "hint" || mode === "practice" ? "ask" : mode, t), activity: (a) => runActivity(a), lang: adventure.speechLang }));
      }
      if (busy) list.append(this.bubble("tutor", h("div", { class: "thinking", "data-test": "tutor-thinking" }, h("i"), h("i"), h("i"), h("span", { class: "muted small" }, "Lumi is thinking…"))));
      send.disabled = !!busy;
      chips.forEach((c, i) => { c.classList.toggle("sel", modes[i].id === mode); c.setAttribute("aria-pressed", String(modes[i].id === mode)); c.disabled = !!busy; });
      showUsage();
      scroll();
    };

    const work = async (f: (signal: AbortSignal) => Promise<void>, retry: () => void) => {
      if (busy) return;
      // An older error is no longer interesting.
      for (let i = log.length - 1; i >= 0; i--) if (log[i].kind === "error") log.splice(i, 1);
      const ctrl = busy = new AbortController();
      g.lumi.talking = true;
      render();
      try {
        if (!(await g.ensureOnline())) throw new ServerError("offline", "Lumi cannot hear you: no connection to the server.", true);
        await f(ctrl.signal);
      } catch (e) {
        const err = e instanceof ServerError ? e : new ServerError("internal", "Something went wrong. Please try again.", true);
        if (!(e instanceof ServerError)) console.error(e);
        if (err.code !== "cancelled") log.push({ kind: "error", message: err.message, retry: err.retryable ? retry : null });
      } finally {
        if (busy === ctrl) busy = null;
        g.lumi.talking = false;
        if (panel.isConnected) render();
      }
    };

    const ask = (m: TutorMode, message: string, shown = message) => {
      const mine: Entry = { kind: "message", m: { role: "player", mode: m, text: shown, concept: "", steps: null, code: "", suggestions: [], hintLevel: 0, activity: null, practice: null } };
      return work(async (signal) => {
        if (!log.includes(mine)) log.push(mine);
        render();
        const q = call && (m === "hint" || m === "explain" || m === "ask" || m === "code") ? call.question : null;
        const reply = await g.tutor.chat(adventure.id, m, message, q, signal);
        log.push({ kind: "message", m: reply });
        g.audio.chime("quest");
      }, () => void ask(m, message, shown));
    };

    const practise = (topic: string) => work(async (signal) => {
      const p = await g.tutor.practice(adventure.id, topic, signal);
      g.startPractice(p);
    }, () => void practise(topic));

    const runActivity = (a: TutorActivity) => {
      if (a.type === "review") { void g.startReview(); return; }
      if (a.type === "continue") { g.ui.closeAllPanels(); if (g.mode === "menu") g.play(); return; }
      void practise(a.topic);
    };

    const submit = () => {
      const t = input.value.trim();
      if (busy) return;
      if (mode === "practice") { input.value = ""; void practise(t); return; }
      if (mode === "hint") { if (!call) return; input.value = ""; void ask("hint", t, t || "Give me a hint, please."); return; }
      if (!t && mode === "review") { void ask("review", "", "What should I revise?"); return; }
      if (!t && mode === "explain" && call) { void ask("explain", "", "Can you explain this in a simpler way?"); return; }
      if (!t) { input.focus(); return; }
      input.value = "";
      void ask(mode, t);
    };

    /** The extra controls of a mode, above the text field. */
    const renderTools = () => {
      clear(tools);
      const stats = g.learning.loadCache();
      if (mode === "practice" && !inMission) {
        const topics = (stats?.topics ?? []).filter((t) => t.adventure_id === adventure.id);
        const weak = topics.filter((t) => t.state === "weak" || t.state === "learning").sort((a, b) => a.accuracy - b.accuracy).slice(0, 3);
        const li = Math.min(g.director.progress.currentLevelIndex, adventure.levels.length - 1);
        const now = adventure.id === g.adventure.id ? adventure.levels[li]?.title : "";
        tools.append(h("div", { class: "muted small" }, "Four new exercises at your level. Choose a topic:"), h("div", { class: "row" },
          button("✨ Lumi decides", () => void practise(""), "chip", { "data-test": "practice-auto" }),
          now ? button(h("span", { dir: "auto" }, `📍 ${now}`), () => void practise(now), "chip", { "data-test": "practice-current" }) : null,
          ...weak.filter((t) => t.topic !== now).map((t) => button(h("span", { dir: "auto" }, `${t.topic} · ${percent(t.accuracy)}`), () => void practise(t.topic), "chip"))));
      } else if (mode === "review" && !inMission) {
        const n = stats?.open_mistakes ?? 0;
        tools.append(h("div", { class: "row" }, button(n ? `🔁 Answer ${n} missed question${n === 1 ? "" : "s"} again` : "🔁 Answer missed questions again", () => void g.startReview(), "btn small", { "data-test": "start-review" }),
          button("🏮 Find the pattern", () => void ask("review", "", "What should I revise?"), "btn small secondary", { "data-test": "review-pattern" })));
      } else if (mode === "hint") {
        tools.append(call && !call.question.answered
          ? h("div", { class: "row" }, button("🧭 Give me a hint", () => void ask("hint", input.value.trim(), input.value.trim() || "Give me a hint, please."), "btn small", { "data-test": "tutor-hint" }), h("span", { class: "muted small" }, "Three steps: a nudge, the method, almost there. Never the answer."))
          : h("div", { class: "muted small" }, call ? "You have already answered this question. Choose “Explain this” instead." : "Open a mission question and press 💡 Hint there. Lumi then helps you step by step without telling the answer."));
      }
    };

    const setMode = (m: TutorMode, byPlayer = false) => {
      mode = m;
      input.placeholder = MODES.find((x) => x.id === m)!.placeholder;
      renderTools();
      render();
      if (byPlayer && (m === "ask" || m === "explain" || m === "code") && !matchMedia("(pointer: coarse)").matches) input.focus();
    };

    const panel = h("div", { class: "panel wide tutor", "data-test": "tutor" },
      h("div", { class: "tutor-head" }, lumiPortrait(64),
        h("div", { class: "grow" }, h("b", null, LUMI_NAME), h("small", null, "Lantern Keeper · your tutor"), h("div", { class: "muted small ctx", dir: "auto" }, context)),
        inMission ? null : button("🗑", () => g.ui.confirm("Delete this conversation?", `Your messages with Lumi about “${adventure.title}” will be deleted from the server. Your learning progress stays.`, "Delete",
          () => { void g.tutor.forget(adventure.id).then(() => { log.length = 0; render(); }, (e: Error) => g.ui.toast(e.message, "⚠️")); }, true), "close", { "aria-label": "Delete conversation", title: "Delete conversation" }),
        button("✕", () => g.ui.closePanel(), "close", { "aria-label": "Close", "data-test": "tutor-close" })),
      call ? h("div", { class: "tutor-question", dir: "auto" }, h("span", { class: "label" }, "Your question"), call.questionText) : null,
      h("div", { class: "chips tutor-modes" }, ...(inMission ? chips.filter((_, i) => ["ask", "explain", "hint", "code"].includes(modes[i].id)) : chips)),
      list, tools,
      h("div", { class: "tutor-compose" }, input, send),
      h("div", { class: "row tutor-foot" }, usage, h("span", { class: "muted small", style: "flex:1;text-align:end" }, "AI can make mistakes. Never share personal information.")));
    g.ui.openPanel(panel, { onClose: () => { busy?.abort(); g.lumi.talking = false; } });
    setMode(mode);

    if (!inMission && !this.loaded.has(adventure.id)) {
      this.loaded.add(adventure.id);
      void g.tutor.history(adventure.id).then((old) => { if (old.length && !log.length) { log.push(...old.map((m) => ({ kind: "message" as const, m }))); if (panel.isConnected) render(); } }).catch(() => undefined);
      void g.learning.refresh().then(() => { if (panel.isConnected) renderTools(); }).catch(() => undefined);
    }
    // Called with a clear wish from the mission screen: start at once.
    if (call?.mode === "hint") void ask("hint", "", "Give me a hint, please.");
    else if (call?.mode === "explain") void ask("explain", "", call.question.given ? `Why is “${call.question.given}” not right?` : "Can you explain this in a simpler way?");
  }

  private bubble(role: "player" | "tutor", ...children: (HTMLElement | null)[]) {
    return h("div", { class: `bubble by-${role}` }, role === "tutor" ? lumiPortrait(34) : null, h("div", { class: "bubble-body" }, ...children));
  }

  private message(m: TutorMessage, o: { inMission: boolean; last: boolean; send: (t: string) => void; activity: (a: TutorActivity) => void; lang: string }) {
    if (m.role === "player") return this.bubble("player", text("div", m.text, "say"));
    const parts: (HTMLElement | null)[] = [];
    if (m.hintLevel) parts.push(h("span", { class: "badge gold" }, `🧭 Hint ${m.hintLevel} of 3`));
    if (m.concept) parts.push(h("span", { class: "badge violet", dir: "auto" }, `💡 ${m.concept}`));
    if (m.steps) {
      const step = (label: string, value: string) => (value ? h("div", { class: "tutor-step" }, h("b", null, label), text("div", value, "say")) : null);
      parts.push(step("What happened", m.steps.why), step("In simple words", m.steps.simple), step("Example", m.steps.example));
    } else parts.push(text("div", m.text, "say"));
    if (m.code) parts.push(h("pre", { class: "code", dir: "ltr" }, m.code));
    if (m.practice) parts.push(this.followUp(m.practice, o.lang));
    if (o.last) {
      if (m.suggestions.length) parts.push(h("div", { class: "row tutor-suggest" }, ...m.suggestions.map((s) => button(h("span", { dir: "auto" }, s), () => o.send(s), "chip"))));
      const a = m.activity;
      if (a && !o.inMission && m.mode !== "hint") parts.push(this.activity(a, o.activity));
      else if (a && m.steps) parts.push(h("div", { class: "muted small", dir: "auto" }, `After this mission: ${ACTIVITY_TEXT[a.type](a)}`));
    }
    return this.bubble("tutor", ...parts);
  }

  private activity(a: TutorActivity, run: (a: TutorActivity) => void) {
    return h("div", { class: "tutor-activity" }, h("span", { dir: "auto" }, `Next: ${ACTIVITY_TEXT[a.type](a)}`), button(a.type === "continue" ? "Go" : "Start", () => run(a), "btn small", { "data-test": "tutor-activity" }));
  }

  /** The similar exercise after an explained mistake, answered right in the conversation. */
  private followUp(p: TutorPractice, lang: string) {
    // Kept per exercise, so new messages do not clear an answer.
    const known = this.followUps.get(p);
    if (known) return known;
    const g = this.game, q = p.questions[0];
    const box = h("div", { class: "card followup", "data-test": "followup" }, h("b", null, "Your turn: a similar one"));
    const feedback = h("div");
    const card = questionCard({ ...q, blanks: q.answers.length }, (choice, values) => {
      const correct = q.kind === "mcq" ? choice === q.correctAnswerIndex : checkTyped(q, values ?? []);
      card.lock(choice, values);
      card.result({ correct, correctIndex: q.correctAnswerIndex, choice });
      g.audio.chime(correct ? "correct" : "wrong");
      feedback.className = `explain ${correct ? "good" : "bad"}`;
      feedback.replaceChildren(h("b", null, correct ? "✅ Yes, that's it!" : "❌ Not yet."), correct || q.kind === "mcq" ? "" : h("div", { class: "expected" }, "Correct answer: ", h("code", { dir: "auto" }, expectedAnswer(q))), h("span", { dir: "auto" }, q.explanation));
      feedback.scrollIntoView({ block: "nearest" });
      void g.learning.submitPractice(p.id, [q.kind === "mcq" ? choice : 0], [values]);
    }, { speech: g.speech, lang });
    box.append(card.el, feedback);
    this.followUps.set(p, box);
    return box;
  }
}

const ACTIVITY_TEXT: Record<TutorActivity["type"], (a: TutorActivity) => string> = {
  prerequisite: (a) => `go back to “${a.topic}” first, this topic builds on it.`,
  review: (a) => `answer your ${a.count} missed questions again.`,
  practice: (a) => `practise “${a.topic}” with four exercises at your level.`,
  challenge: (a) => `you are strong here. Try expert exercises on “${a.topic}”.`,
  continue: () => "you are ready to go on with your adventure.",
};
