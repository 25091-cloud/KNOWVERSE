// Client of the `tutor` Edge Function. The game holds no AI key and sends no learning data: it names the adventure and
// the question, and the server loads what the tutor may know about the signed-in player.
import { cleanText, parseQuestion, validateQuestion, type ValidationResult } from "../core/adventure";
import type { Question } from "../core/types";
import type { KeyValueStore } from "../game/store";
import type { Auth } from "./auth";
import { SUPABASE_KEY, SUPABASE_URL } from "./config";
import type { QuestionRef } from "./learning";
import { ServerError } from "./rpc";

export type TutorMode = "ask" | "explain" | "hint" | "practice" | "review" | "code";
export interface TutorPractice { id: string; topic: string; level: number; questions: Question[] }
export interface TutorActivity { type: "prerequisite" | "review" | "practice" | "challenge" | "continue"; topic: string; levelIndex: number | null; count: number }
export interface TutorMessage {
  role: "player" | "tutor";
  mode: TutorMode;
  text: string;
  concept: string;
  steps: { why: string; simple: string; example: string } | null;
  code: string;
  suggestions: string[];
  hintLevel: number;
  activity: TutorActivity | null;
  practice: TutorPractice | null;
}
export interface TutorUsage { used: number; limit: number }
export interface TutorQuestion extends QuestionRef { answered: boolean; given: string }

const CONVERSATION_KEY = "kv_tutor_v1";
const str = (v: unknown) => (typeof v === "string" ? v : "");

function parsePractice(raw: unknown): TutorPractice | null {
  const p = raw as { id?: unknown; topic?: unknown; level?: unknown; questions?: unknown } | null;
  if (!p || typeof p !== "object" || !Array.isArray(p.questions)) return null;
  const questions = p.questions.map(parseQuestion);
  // The answers are sent back by position, so one unreadable exercise makes the set unusable.
  const r: ValidationResult = { errors: [], warnings: [], valid: true };
  questions.forEach((q, i) => validateQuestion(r, q, `practice[${i}]`));
  if (!questions.length || r.errors.length) return null;
  return { id: str(p.id), topic: str(p.topic), level: Number(p.level) || 3, questions };
}

const ACTIVITIES = ["prerequisite", "review", "practice", "challenge", "continue"];

export function parseTutorMessage(raw: unknown, role: "player" | "tutor" = "tutor"): TutorMessage {
  const m = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const s = m.steps as Record<string, unknown> | undefined, a = m.activity as Record<string, unknown> | undefined;
  return {
    role, mode: (str(m.mode) || "ask") as TutorMode, text: str(m.text), concept: str(m.concept), code: str(m.code),
    steps: s && typeof s === "object" ? { why: str(s.why), simple: str(s.simple), example: str(s.example) } : null,
    suggestions: Array.isArray(m.suggestions) ? m.suggestions.map((x) => cleanText(x)).filter(Boolean).slice(0, 3) : [],
    hintLevel: Number(m.hintLevel) || 0,
    activity: a && ACTIVITIES.includes(str(a.type)) ? { type: a.type as TutorActivity["type"], topic: str(a.topic), levelIndex: typeof a.levelIndex === "number" ? a.levelIndex : null, count: Number(a.count) || 0 } : null,
    practice: parsePractice(m.practice),
  };
}

export interface TutorDeps { fetch?: typeof fetch; url?: string; timeoutMs?: number }

export class TutorClient {
  usage: TutorUsage | null = null;
  private conversations: Record<string, string> = {};
  private readonly fetchImpl: typeof fetch;
  private readonly url: string;

  constructor(private readonly auth: Pick<Auth, "client" | "userId" | "token">, private readonly kv: KeyValueStore, private readonly deps: TutorDeps = {}) {
    this.fetchImpl = deps.fetch ?? ((...a) => fetch(...a));
    this.url = deps.url ?? `${SUPABASE_URL}/functions/v1/tutor`;
    try { const o = JSON.parse(kv.getItem(CONVERSATION_KEY) ?? "{}"); if (o && typeof o === "object") this.conversations = o; } catch { /* start empty */ }
  }

  private key(adventureId: string) { return `${this.auth.userId}:${adventureId}`; }

  async chat(adventureId: string, mode: TutorMode, message: string, question: TutorQuestion | null, signal?: AbortSignal): Promise<TutorMessage> {
    const res = await this.call({
      action: "chat", mode, adventureId, message, conversationId: this.conversations[this.key(adventureId)] ?? null,
      question: question ? { missionKey: question.missionKey, index: question.index, answered: question.answered, given: question.given } : null,
    }, signal);
    const id = str(res.conversationId);
    if (id) { this.conversations[this.key(adventureId)] = id; this.store(); }
    const m = parseTutorMessage(res.message);
    if (!m.text) throw new ServerError("ai_malformed", "Lumi's answer got mixed up. Please ask again.", true);
    return m;
  }

  async practice(adventureId: string, topic: string, signal?: AbortSignal): Promise<TutorPractice> {
    const p = parsePractice((await this.call({ action: "practice", adventureId, topic }, signal)).practice);
    if (!p) throw new ServerError("ai_malformed", "Lumi's exercises got mixed up. Please try again.", true);
    return p;
  }

  /** The last messages of this adventure's conversation (row-level security: only the player's own). */
  async history(adventureId: string, limit = 20): Promise<TutorMessage[]> {
    const id = this.conversations[this.key(adventureId)], c = this.auth.client;
    if (!id || !c || !(await this.auth.token())) return [];
    const { data, error } = await c.from("tutor_messages").select("role,mode,body,data").eq("conversation_id", id).order("id", { ascending: false }).limit(limit);
    if (error || !Array.isArray(data)) return [];
    return (data as { role: "player" | "tutor"; mode: string; body: string; data: Record<string, unknown> }[]).reverse()
      .map((r) => parseTutorMessage({ ...r.data, mode: r.mode, text: r.body }, r.role === "player" ? "player" : "tutor"));
  }

  /** Deletes the conversation on the server and starts a new one. */
  async forget(adventureId: string): Promise<void> {
    const k = this.key(adventureId), id = this.conversations[k], c = this.auth.client;
    if (!id) return;
    if (c && await this.auth.token()) {
      const { error } = await c.from("tutor_conversations").delete().eq("id", id);
      if (error) throw new ServerError("server", "The conversation could not be deleted. Please try again.", true);
    } else throw new ServerError("offline", "Connect to the internet to delete the conversation.", true);
    delete this.conversations[k];
    this.store();
  }

  clearLocal() { this.conversations = {}; this.kv.removeItem(CONVERSATION_KEY); }
  private store() { try { this.kv.setItem(CONVERSATION_KEY, JSON.stringify(this.conversations)); } catch { /* only the history link is lost */ } }

  private async call(body: unknown, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const token = await this.auth.token();
    if (!token) throw new ServerError("not_signed_in", "Lumi needs an internet connection and a (guest) account.");
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), this.deps.timeoutMs ?? 85_000);
    const stop = () => timeout.abort();
    signal?.addEventListener("abort", stop);
    let res: Response;
    try {
      res = await this.fetchImpl(this.url, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: SUPABASE_KEY }, body: JSON.stringify(body), signal: timeout.signal,
      });
    } catch {
      if (signal?.aborted) throw new ServerError("cancelled", "Cancelled");
      throw new ServerError("offline", "Lumi cannot hear you: no connection to the server.", true);
    } finally { clearTimeout(timer); signal?.removeEventListener("abort", stop); }
    let json: Record<string, unknown> = {};
    try { json = await res.json() as Record<string, unknown>; } catch { /* handled below */ }
    if (!res.ok) {
      const e = (json.error ?? {}) as { code?: string; message?: string; retryable?: boolean };
      if (res.status === 404 && !e.code) throw new ServerError("not_deployed", "Lumi has not arrived on this server yet.");
      throw new ServerError(e.code ?? String(res.status), e.message || "Lumi could not answer. Please try again.", !!e.retryable || res.status >= 500);
    }
    const u = json.usage as TutorUsage | undefined;
    if (u && typeof u.used === "number" && typeof u.limit === "number") this.usage = { used: u.used, limit: u.limit };
    return json;
  }
}
