// Learning statistics, revision and practice results. Statistics are cached, so the dashboard opens offline too, and
// results that could not be sent wait in a small queue. Nothing here gives XP.
import { parseStats, type LearningStats } from "../core/insights";
import { parseQuestion } from "../core/adventure";
import type { Question } from "../core/types";
import type { KeyValueStore } from "../game/store";
import type { Auth } from "./auth";
import { rpc, ServerError } from "./rpc";

const CACHE_KEY = "kv_learning_v1";
const QUEUE_KEY = "kv_learning_queue_v1";
const QUEUE_LIMIT = 50;

export interface QuestionRef { adventureId: string; missionKey: string; index: number }
export interface Mistake { ref: QuestionRef; topic: string; timesWrong: number; question: Question }
interface QueueItem { user: string; rpc: "submit_review" | "submit_tutor_practice"; args: Record<string, unknown> }

export class Learning {
  stats: LearningStats | null = null;
  /** True while `stats` is an older copy from this device. */
  cached = false;
  private queue: QueueItem[] = [];
  private flushing = false;

  constructor(private readonly auth: Pick<Auth, "client" | "userId" | "signedIn" | "token">, private readonly kv: KeyValueStore) {
    try { const q = JSON.parse(kv.getItem(QUEUE_KEY) ?? "[]"); if (Array.isArray(q)) this.queue = q.filter((x) => x && typeof x.rpc === "string"); } catch { /* start empty */ }
  }

  get pending() { return this.queue.length; }

  /** The copy on this device, if it belongs to the signed-in player. */
  loadCache(): LearningStats | null {
    if (this.stats) return this.stats;
    try {
      const o = JSON.parse(this.kv.getItem(CACHE_KEY) ?? "null") as { user?: string; stats?: unknown } | null;
      if (o && o.user === this.auth.userId) { this.stats = parseStats(o.stats); this.cached = true; }
    } catch { /* no cache */ }
    return this.stats;
  }

  async refresh(): Promise<LearningStats> {
    if (!this.auth.signedIn || !(await this.auth.token())) throw new ServerError("not_signed_in", "Connect to the internet to see your latest results.");
    await this.flush();
    const raw = await rpc<unknown>(this.auth.client, "get_learning_stats", { p_days: 28 });
    const stats = parseStats(raw);
    if (!stats) throw new ServerError("server", "The server sent statistics the game could not read.", true);
    this.stats = stats;
    this.cached = false;
    this.write(CACHE_KEY, { user: this.auth.userId, stats: raw });
    return stats;
  }

  async mistakes(limit = 8): Promise<Mistake[]> {
    if (!(await this.auth.token())) throw new ServerError("not_signed_in", "Connect to the internet to load your mistakes.");
    await this.flush();
    const rows = await rpc<Record<string, unknown>[]>(this.auth.client, "get_my_mistakes", { p_limit: limit });
    return (Array.isArray(rows) ? rows : []).map((r) => ({
      ref: { adventureId: String(r.adventure_id), missionKey: String(r.mission_key), index: Number(r.question_index) },
      topic: String(r.topic ?? ""), timesWrong: Number(r.times_wrong ?? 1), question: parseQuestion(r.question),
    })).filter((m) => m.question.text !== "" && (m.question.kind === "mcq" ? m.question.options.length === 4 : m.question.answers.length > 0));
  }

  submitReview(id: string, items: { ref: QuestionRef; choice: number; text: string[] | null }[]): Promise<void> {
    return this.enqueue("submit_review", {
      p_review_id: id,
      p_items: items.map((i) => ({ adventure_id: i.ref.adventureId, mission_key: i.ref.missionKey, question_index: i.ref.index, choice: i.choice, text: i.text })),
    });
  }

  submitPractice(id: string, answers: number[], texts: (string[] | null)[]): Promise<void> {
    return this.enqueue("submit_tutor_practice", { p_practice: id, p_answers: answers, p_text_answers: texts.some((t) => t) ? texts : null });
  }

  private async enqueue(name: QueueItem["rpc"], args: Record<string, unknown>) {
    this.queue.push({ user: this.auth.userId, rpc: name, args });
    if (this.queue.length > QUEUE_LIMIT) this.queue.shift();
    this.write(QUEUE_KEY, this.queue);
    await this.flush();
  }

  /** Sends waiting results. Both functions ignore repeats, so sending one twice after a lost connection is safe. */
  async flush(): Promise<void> {
    if (this.flushing || !this.queue.length) return;
    this.flushing = true;
    try {
      // Results of another account on this device can never be sent.
      this.queue = this.queue.filter((q) => q.user === this.auth.userId);
      while (this.queue.length) {
        try { await rpc(this.auth.client, this.queue[0].rpc, this.queue[0].args); }
        catch (e) { if (e instanceof ServerError && (e.retryable || e.code === "not_signed_in" || e.code === "not_deployed")) break; }
        this.queue.shift();
      }
      this.write(QUEUE_KEY, this.queue);
    } finally { this.flushing = false; }
  }

  clearLocal() {
    this.queue = []; this.stats = null;
    this.kv.removeItem(CACHE_KEY); this.kv.removeItem(QUEUE_KEY);
  }

  private write(key: string, value: unknown) {
    try { this.kv.setItem(key, JSON.stringify(value)); } catch (e) { console.warn("[Knowverse] Could not store learning data", e); }
  }
}
