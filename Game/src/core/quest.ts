// State machine for one mission: one question at a time, immediate feedback with the explanation, then a
// result. Multiple-choice options are shuffled per attempt (from a seed, so a saved mission resumes with the same
// order) and answers are recorded in the ORIGINAL option order so the server can grade them. Typed exercises
// (code completion, gap fills, speaking) record the text the player entered; the server re-checks it.
import { checkTyped, expectedAnswer } from "./answers";
import { attemptReward, clampXp, type MissionReward } from "./progression";
import { rng } from "./random";
import type { Mission, Question } from "./types";

export type QuestState = "notStarted" | "awaitingAnswer" | "showingFeedback" | "completed";

export interface AnswerFeedback {
  correct: boolean;
  /** MCQ only: the option the player picked and the right one, in display order (-1 for typed questions). */
  selectedDisplayIndex: number;
  correctDisplayIndex: number;
  /** The correct answer as text (typed questions show it after a wrong answer). */
  expected: string;
  explanation: string;
  xp: number;
}

export interface ReviewItem { question: Question; answered: number; text: string[] | null; correct: boolean }

/** Everything needed to resume a mission after the game was closed (stored in PlayerSave.activeMission). */
export interface SessionSnapshot {
  seed: number;
  index: number;
  state: "awaitingAnswer" | "showingFeedback";
  answers: number[];
  texts: (string[] | null)[];
  correct: boolean[];
}

export class QuestSession {
  state: QuestState = "notStarted";
  index = -1;
  correctCount = 0;
  runningXp = 0;
  private readonly orders: number[][];
  private readonly answers: number[];
  private readonly texts: (string[] | null)[];
  private readonly correct: boolean[];

  constructor(readonly mission: Mission, readonly seed: number) {
    const rand = rng(seed);
    this.orders = mission.questions.map((q) => {
      const order = q.options.map((_, i) => i);
      for (let k = order.length - 1; k > 0; k--) {
        const j = Math.floor(rand() * (k + 1));
        [order[k], order[j]] = [order[j], order[k]];
      }
      return order;
    });
    this.answers = mission.questions.map(() => -1);
    this.texts = mission.questions.map(() => null);
    this.correct = mission.questions.map(() => false);
  }

  /** Rebuilds a session from a snapshot; returns null when the snapshot does not fit this mission. */
  static restore(mission: Mission, snap: SessionSnapshot): QuestSession | null {
    const n = mission.questions.length;
    if (!n || snap.answers.length !== n || snap.texts.length !== n || snap.correct.length !== n) return null;
    if (!Number.isInteger(snap.index) || snap.index < 0 || snap.index >= n) return null;
    const s = new QuestSession(mission, snap.seed);
    for (let i = 0; i < n; i++) {
      const answered = i < snap.index || (i === snap.index && snap.state === "showingFeedback");
      if (!answered) continue;
      const q = mission.questions[i];
      // Re-grade from the stored answer instead of trusting the stored flag.
      const ok = q.kind === "mcq" ? snap.answers[i] === q.correctAnswerIndex : checkTyped(q, snap.texts[i] ?? []);
      s.answers[i] = snap.answers[i];
      s.texts[i] = snap.texts[i] ? [...snap.texts[i]!] : null;
      s.correct[i] = ok;
      if (ok) { s.correctCount++; s.runningXp += clampXp(q.xpReward); }
    }
    s.index = snap.index;
    s.state = snap.state;
    return s;
  }

  snapshot(): SessionSnapshot | null {
    if (this.state !== "awaitingAnswer" && this.state !== "showingFeedback") return null;
    return { seed: this.seed, index: this.index, state: this.state, answers: [...this.answers], texts: this.texts.map((t) => (t ? [...t] : null)), correct: [...this.correct] };
  }

  get count() { return this.mission.questions.length; }
  get question(): Question | null { return this.index >= 0 && this.index < this.count ? this.mission.questions[this.index] : null; }
  get isLast() { return this.index === this.count - 1; }
  /** Questions answered so far (for progress bars). */
  get answeredCount() { return this.answers.filter((a) => a >= 0).length; }

  start() {
    if (this.state !== "notStarted") return;
    if (this.count === 0) { this.state = "completed"; return; }
    this.index = 0;
    this.state = "awaitingAnswer";
  }

  /** Options of the current question in display (shuffled) order. */
  options(): string[] {
    const q = this.question;
    return q ? this.orders[this.index].map((o) => q.options[o]) : [];
  }

  /** Display index of the correct option for the current question (used by tests and the review). */
  correctDisplayIndex(): number {
    const q = this.question;
    return q && q.kind === "mcq" ? this.orders[this.index].indexOf(q.correctAnswerIndex) : -1;
  }

  /** The player's stored answer for the current question (to redraw feedback after resuming). */
  currentAnswer(): { displayIndex: number; text: string[] | null; correct: boolean } {
    const i = this.index;
    const display = this.answers[i] >= 0 && this.question?.kind === "mcq" ? this.orders[i].indexOf(this.answers[i]) : -1;
    return { displayIndex: display, text: this.texts[i], correct: this.correct[i] };
  }

  answer(displayIndex: number): AnswerFeedback {
    if (this.state !== "awaitingAnswer") throw new Error("Not awaiting an answer");
    const q = this.question!;
    if (q.kind !== "mcq") throw new Error("This question needs a typed answer");
    const order = this.orders[this.index];
    if (displayIndex < 0 || displayIndex >= order.length) throw new RangeError("displayIndex");
    const original = order[displayIndex];
    return this.record(original === q.correctAnswerIndex, original, null, displayIndex);
  }

  /** Answers a typed question (one value per blank; speaking: the transcript). */
  answerText(values: string[]): AnswerFeedback {
    if (this.state !== "awaitingAnswer") throw new Error("Not awaiting an answer");
    const q = this.question!;
    if (q.kind === "mcq") throw new Error("This question needs an option");
    const clean = values.map((v) => String(v ?? "").slice(0, 300));
    return this.record(checkTyped(q, clean), 0, clean, -1);
  }

  private record(ok: boolean, answer: number, text: string[] | null, displayIndex: number): AnswerFeedback {
    const q = this.question!;
    this.answers[this.index] = answer;
    this.texts[this.index] = text;
    this.correct[this.index] = ok;
    let xp = 0;
    if (ok) {
      this.correctCount++;
      xp = clampXp(q.xpReward);
      this.runningXp += xp;
    }
    this.state = "showingFeedback";
    return { correct: ok, selectedDisplayIndex: displayIndex, correctDisplayIndex: this.correctDisplayIndex(), expected: expectedAnswer(q), explanation: q.explanation, xp };
  }

  /** The feedback for the current, already answered question (redrawn after a resume). */
  feedback(): AnswerFeedback | null {
    if (this.state !== "showingFeedback") return null;
    const q = this.question!, cur = this.currentAnswer();
    return { correct: cur.correct, selectedDisplayIndex: cur.displayIndex, correctDisplayIndex: this.correctDisplayIndex(), expected: expectedAnswer(q), explanation: q.explanation, xp: cur.correct ? clampXp(q.xpReward) : 0 };
  }

  /** Advances to the next question; returns false when the mission is finished. */
  next(): boolean {
    if (this.state !== "showingFeedback") return this.state !== "completed";
    this.index++;
    if (this.index >= this.count) { this.state = "completed"; return false; }
    this.state = "awaitingAnswer";
    return true;
  }

  /** MCQ: original option index; typed: 0 when answered. -1 = unanswered. */
  originalAnswers(): number[] { return [...this.answers]; }
  /** Typed answers per question (null for multiple choice). */
  textAnswers(): (string[] | null)[] { return this.texts.map((t) => (t ? [...t] : null)); }

  reward(): MissionReward {
    return attemptReward(this.mission.questions.map((q) => q.xpReward), this.correct, this.mission.isFinal);
  }

  review(): ReviewItem[] {
    return this.mission.questions.map((question, i) => ({ question, answered: this.answers[i], text: this.texts[i], correct: this.correct[i] }));
  }
}
