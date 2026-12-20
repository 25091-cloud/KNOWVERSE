// MCQ state machine for one mission: one question at a time, immediate feedback with the explanation, then a
// result. Options are shuffled per attempt; answers are recorded in the ORIGINAL option order so the server
// can grade them.
import { attemptReward, clampXp, type MissionReward } from "./progression";
import { rng } from "./random";
import type { Mission, Question } from "./types";

export type QuestState = "notStarted" | "awaitingAnswer" | "showingFeedback" | "completed";

export interface AnswerFeedback {
  correct: boolean;
  selectedDisplayIndex: number;
  correctDisplayIndex: number;
  explanation: string;
  xp: number;
}

export interface ReviewItem { question: Question; answered: number; correct: boolean }

export class QuestSession {
  state: QuestState = "notStarted";
  index = -1;
  correctCount = 0;
  runningXp = 0;
  private readonly orders: number[][];
  private readonly answers: number[];
  private readonly correct: boolean[];

  constructor(readonly mission: Mission, seed: number) {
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
    this.correct = mission.questions.map(() => false);
  }

  get count() { return this.mission.questions.length; }
  get question(): Question | null { return this.index >= 0 && this.index < this.count ? this.mission.questions[this.index] : null; }
  get isLast() { return this.index === this.count - 1; }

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
    return q ? this.orders[this.index].indexOf(q.correctAnswerIndex) : -1;
  }

  answer(displayIndex: number): AnswerFeedback {
    if (this.state !== "awaitingAnswer") throw new Error("Not awaiting an answer");
    const q = this.question!;
    const order = this.orders[this.index];
    if (displayIndex < 0 || displayIndex >= order.length) throw new RangeError("displayIndex");
    const original = order[displayIndex];
    const ok = original === q.correctAnswerIndex;
    this.answers[this.index] = original;
    this.correct[this.index] = ok;
    let xp = 0;
    if (ok) {
      this.correctCount++;
      xp = clampXp(q.xpReward);
      this.runningXp += xp;
    }
    this.state = "showingFeedback";
    return { correct: ok, selectedDisplayIndex: displayIndex, correctDisplayIndex: order.indexOf(q.correctAnswerIndex), explanation: q.explanation, xp };
  }

  /** Advances to the next question; returns false when the mission is finished. */
  next(): boolean {
    if (this.state !== "showingFeedback") return this.state !== "completed";
    this.index++;
    if (this.index >= this.count) { this.state = "completed"; return false; }
    this.state = "awaitingAnswer";
    return true;
  }

  originalAnswers(): number[] { return [...this.answers]; }

  reward(): MissionReward {
    return attemptReward(this.mission.questions.map((q) => q.xpReward), this.correct, this.mission.isFinal);
  }

  review(): ReviewItem[] {
    return this.mission.questions.map((question, i) => ({ question, answered: this.answers[i], correct: this.correct[i] }));
  }
}
