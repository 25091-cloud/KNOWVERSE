// AI World Creator client. The game never talks to an AI provider and holds no AI key: it calls the
// generate-adventure Edge Function (outline → one call per level → finalize). The returned JSON is data
// only; it is validated here again and nothing inside it is ever executed.
import { loadAdventure } from "../core/adventure";
import { requestBody, validateRequest, type AdventureRequest } from "../core/request";
import type { Adventure } from "../core/types";
import { GENERATOR_FUNCTION, SUPABASE_KEY, SUPABASE_URL } from "./config";

export interface GenerationProgress { ratio: number; stage: string; detail: string }
export interface HistoryItem { text: string; answer: string }
/** At most this many already-answered questions are sent with a request (the most recent ones). */
export const MAX_HISTORY = 120;

export class GenerationError extends Error {
  constructor(message: string, readonly retryable: boolean, readonly code = "") { super(message); }
}

const FRIENDLY: Record<string, string> = {
  rate_limited: "You've reached today's adventure creation limit. Try again tomorrow, or play one of your saved adventures.",
  unauthorized: "Your session expired. Please sign in again.",
  ai_refused: "The AI could not create an adventure for this subject. Try rephrasing it.",
  unsuitable_subject: "That subject can't be turned into a learning adventure. Please choose another one.",
  ai_unavailable: "The AI service is busy right now. Please try again in a minute.",
  ai_timeout: "The AI took too long to answer. Please try again.",
  ai_malformed: "The AI sent an answer we couldn't use. Please try again.",
  not_configured: "The server's AI key is not configured yet (see Documentation/SETUP.md).",
  invalid_request: "Some settings are not valid. Please check the form.",
  network: "No connection to the server. Check your internet connection and try again.",
};

export interface GeneratorDeps {
  token: () => Promise<string>;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  concurrency?: number;
  url?: string;
  timeoutMs?: number;
}

export class AdventureGenerator {
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly concurrency: number;
  private readonly url: string;

  constructor(private readonly deps: GeneratorDeps) {
    this.fetchImpl = deps.fetch ?? ((...a) => fetch(...a));
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.concurrency = Math.max(1, Math.min(4, deps.concurrency ?? 2));
    this.url = deps.url ?? `${SUPABASE_URL}/functions/v1/${GENERATOR_FUNCTION}`;
  }

  /**
   * `history` lists questions the player has already answered on this subject (content + answer); the server
   * rejects new questions that repeat them and asks the AI for others.
   */
  async generate(request: AdventureRequest, progress: (p: GenerationProgress) => void, signal?: AbortSignal, history: HistoryItem[] = []): Promise<Adventure> {
    const errors = validateRequest(request);
    if (errors.length) throw new GenerationError(errors.join("\n"), false, "invalid_request");
    progress({ ratio: 0.03, stage: "Designing your adventure", detail: "Planning levels and learning objectives…" });
    const start = await this.call({ action: "start", request: { ...requestBody(request), history: history.slice(-MAX_HISTORY) } }, signal);
    const generationId = String(start.generationId ?? "");
    const outline = (start.outline ?? {}) as { title?: string; levels?: unknown[] };
    const levelCount = Array.isArray(outline.levels) ? outline.levels.length : 0;
    if (!generationId || levelCount === 0) throw new GenerationError("The server returned an incomplete outline. Please try again.", true, "bad_outline");
    progress({ ratio: 0.15, stage: `Outline ready: ${outline.title ?? "Your adventure"}`, detail: `Writing ${levelCount} levels…` });

    let next = 0, done = 0;
    const worker = async () => {
      while (next < levelCount) {
        const index = next++;
        await this.call({ action: "level", generationId, levelIndex: index }, signal);
        done++;
        progress({ ratio: 0.15 + (0.7 * done) / levelCount, stage: "Writing levels", detail: `${done} of ${levelCount} levels written…` });
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.concurrency, levelCount) }, worker));

    progress({ ratio: 0.9, stage: "Checking every question", detail: "Validating answers and explanations…" });
    const fin = await this.call({ action: "finalize", generationId }, signal);
    let adv: Adventure;
    try { adv = loadAdventure(fin.adventure); } catch (e) {
      throw new GenerationError("The generated adventure did not pass validation. Please try again.", true, "validation_failed");
    }
    if (fin.adventureId) adv.id = String(fin.adventureId);
    adv.source = "ai";
    progress({ ratio: 1, stage: "Adventure ready!", detail: adv.title });
    return adv;
  }

  /** One Edge Function call with up to 3 attempts for transient failures (network, 429, 5xx, retryable). */
  private async call(body: unknown, signal?: AbortSignal): Promise<Record<string, unknown>> {
    let last: GenerationError | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal?.aborted) throw new GenerationError("Cancelled", false, "cancelled");
      if (attempt > 0) await this.sleep(attempt === 1 ? 2000 : 6000);
      const token = await this.deps.token();
      if (!token) throw new GenerationError("Please sign in (or play as a guest) to create adventures.", false, "not_signed_in");
      let res: Response;
      const timeout = new AbortController();
      const timer = setTimeout(() => timeout.abort(), this.deps.timeoutMs ?? 160_000);
      const onAbort = () => timeout.abort();
      signal?.addEventListener("abort", onAbort);
      try {
        res = await this.fetchImpl(this.url, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: SUPABASE_KEY },
          body: JSON.stringify(body),
          signal: timeout.signal,
        });
      } catch {
        if (signal?.aborted) throw new GenerationError("Cancelled", false, "cancelled");
        last = new GenerationError(FRIENDLY.network, true, "network");
        continue;
      } finally { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); }

      let json: Record<string, unknown> | null = null;
      try { json = (await res.json()) as Record<string, unknown>; } catch { json = null; }
      if (res.ok) {
        if (json && typeof json === "object" && !("error" in json)) return json;
        last = new GenerationError(FRIENDLY.ai_malformed, true, "malformed");
        continue;
      }
      const err = (json?.error ?? {}) as { code?: string; message?: string; retryable?: boolean };
      const code = err.code ?? String(res.status);
      const retryable = res.status === 429 || res.status >= 500 || !!err.retryable;
      const message = FRIENDLY[code] ?? (res.status === 401 ? FRIENDLY.unauthorized : err.message || `Server error ${res.status}`);
      last = new GenerationError(message, retryable && code !== "rate_limited", code);
      if (!last.retryable) throw last;
    }
    throw last ?? new GenerationError("Generation failed.", true);
  }
}
