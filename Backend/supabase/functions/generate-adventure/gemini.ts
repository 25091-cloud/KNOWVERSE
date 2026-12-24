// Google Gemini back end (used when the server has a Gemini API key and no Claude key).
// The key comes from the GEMINI_API_KEY secret or the Vault secret gemini_api_key and never leaves this function.
// Each call asks for JSON matching the schema (responseJsonSchema); the reply is parsed here and validated by
// validate.ts. Nothing the model writes is ever executed.
//
// Free-tier keys often meet "high demand" (503) or rate limits (429), so each call walks a list of models and
// retries with backoff while the invocation still has time.

import { ApiError, GoogleGenAI } from "@google/genai";
import { AiError, type JsonGenerator, type JsonRequest, parseJsonObject } from "./ai.ts";
import { SYSTEM_PROMPT } from "./prompts.ts";

/** Tried in order; override with the KV_GEMINI_MODELS secret (comma separated). */
export const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-flash-latest"];
/** One model attempt may take at most this long before the next model is tried. */
export const ATTEMPT_TIMEOUT_MS = 55_000;
/** Full passes over the model list before giving up. */
export const ROUNDS = 3;

const REFUSAL_REASONS = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "IMAGE_SAFETY", "OTHER"]);
const BLOCKED_FINISH = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "IMAGE_SAFETY"]);

/** The part of the SDK response we read, so tests can pass plain objects. */
export interface GeminiReply {
  text?: string;
  candidates?: Array<{ finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
  modelVersion?: string;
}

export interface GeminiClient {
  models: { generateContent(params: Record<string, unknown>): Promise<GeminiReply> };
}

export interface GeminiOptions {
  apiKey: string;
  models?: string[];
  /** Injected for tests. */
  client?: GeminiClient;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  log?: (message: string) => void;
  attemptTimeoutMs?: number;
}

/** Turns one reply into a JSON object or an AiError (refusal, cut-off, unreadable). */
export function parseGeminiReply(reply: GeminiReply, label: string): Record<string, unknown> {
  const blocked = reply.promptFeedback?.blockReason;
  if (blocked && REFUSAL_REASONS.has(blocked)) {
    throw new AiError(422, "ai_refused", "The AI declined to create content for this request. Try a different subject or wording.", false,
      `${label}: prompt blocked (${blocked})`);
  }
  const finish = reply.candidates?.[0]?.finishReason ?? "none";
  if (BLOCKED_FINISH.has(finish)) {
    throw new AiError(422, "ai_refused", "The AI declined to create content for this request. Try a different subject or wording.", false,
      `${label}: finish ${finish}`);
  }
  if (finish === "MAX_TOKENS") {
    throw new AiError(502, "ai_malformed", "The AI response was cut off. Please try again.", true, `${label}: max tokens`);
  }
  return parseJsonObject(reply.text ?? "", label, `finish=${finish}`);
}

/** Seconds from a 429 body's RetryInfo ("retryDelay": "17s"), if present. */
export function retryDelayMs(message: string): number | null {
  const m = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(message) ?? /retry in (\d+(?:\.\d+)?)s/i.exec(message);
  return m ? Math.ceil(Number(m[1]) * 1000) : null;
}

type Outcome = { kind: "next"; error: AiError; waitMs?: number } | { kind: "fatal"; error: AiError };

/** Classifies an SDK / network failure: try the next model, or stop. */
export function classifyGeminiError(e: unknown, label: string, model: string): Outcome {
  if (e instanceof AiError) return e.retryable ? { kind: "next", error: e } : { kind: "fatal", error: e };
  const msg = e instanceof Error ? e.message : String(e);
  const status = e instanceof ApiError ? e.status : (e as { status?: unknown })?.status;
  if (typeof status === "number") {
    const detail = `${label}: ${model} ${status} ${msg.slice(0, 300)}`;
    if (/location is not supported/i.test(msg)) {
      return { kind: "fatal", error: new AiError(424, "not_configured", "The AI service is not available in the server's region.", false, detail) };
    }
    if (status === 401 || status === 403 || /API[_ ]KEY[_ ]INVALID|API key not valid|API key expired/i.test(msg)) {
      return { kind: "fatal", error: new AiError(424, "not_configured", "The server's AI key is missing or invalid.", false, detail) };
    }
    if (status === 429) {
      const daily = /per ?day|PerDay|daily/i.test(msg);
      return {
        kind: "next",
        waitMs: retryDelayMs(msg) ?? undefined,
        error: new AiError(503, "ai_unavailable", daily
          ? "The AI service's daily free quota is used up. Please try again tomorrow."
          : "The AI service is busy right now. Please try again in a minute.", true, detail),
      };
    }
    if (status === 404) {
      // Model retired or not available to this key: another model in the list may work.
      return { kind: "next", error: new AiError(500, "ai_request_rejected", "The AI service rejected the request. Please report this problem.", false, detail) };
    }
    if (status >= 500) {
      return { kind: "next", error: new AiError(503, "ai_unavailable", "The AI service is busy right now. Please try again in a minute.", true, detail) };
    }
    return { kind: "fatal", error: new AiError(500, "ai_request_rejected", "The AI service rejected the request. Please report this problem.", false, detail) };
  }
  return { kind: "next", error: new AiError(503, "ai_unavailable", "Could not reach the AI service. Please try again.", true, `${label}: ${model} ${msg.slice(0, 300)}`) };
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

function timeoutError(label: string): AiError {
  return new AiError(504, "ai_timeout", "Creating this part took too long. Please try again.", true, `${label}: aborted`);
}

export function createGeminiGenerator(opts: GeminiOptions): JsonGenerator {
  const client: GeminiClient = opts.client ??
    (new GoogleGenAI({ apiKey: opts.apiKey, httpOptions: { apiVersion: "v1beta" } }) as unknown as GeminiClient);
  const models = opts.models?.length ? opts.models : GEMINI_MODELS;
  const sleep = opts.sleep ?? defaultSleep;
  const log = opts.log ?? (() => {});
  const attemptTimeout = opts.attemptTimeoutMs ?? ATTEMPT_TIMEOUT_MS;

  async function attempt(req: JsonRequest, model: string, signal: AbortSignal): Promise<Record<string, unknown>> {
    const reply = await client.models.generateContent({
      model,
      contents: req.prompt,
      config: {
        systemInstruction: req.system ?? SYSTEM_PROMPT,
        responseMimeType: "application/json",
        responseJsonSchema: req.schema,
        maxOutputTokens: req.maxTokens,
        abortSignal: signal,
      },
    });
    if (signal.aborted) throw signal.reason ?? new DOMException("aborted", "AbortError");
    return parseGeminiReply(reply, req.label);
  }

  return async (req) => {
    let last: AiError | null = null;
    for (let round = 0; round < ROUNDS; round++) {
      let waitMs = 0;
      let worthRetrying = false;
      for (const model of models) {
        if (req.signal.aborted) throw timeoutError(req.label);
        const attemptSignal = AbortSignal.any([req.signal, AbortSignal.timeout(attemptTimeout)]);
        try {
          const value = await attempt(req, model, attemptSignal);
          if (round > 0 || model !== models[0]) log(`${req.label}: answered by ${model} (round ${round + 1})`);
          return value;
        } catch (e) {
          if (req.signal.aborted) throw timeoutError(req.label);
          const isAbort = attemptSignal.aborted || (e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError"));
          const outcome: Outcome = isAbort
            ? { kind: "next", error: new AiError(504, "ai_timeout", "The AI service took too long to answer. Please try again.", true, `${req.label}: ${model} slow`) }
            : classifyGeminiError(e, req.label, model);
          last = outcome.error;
          log(`${req.label}: ${model} failed: ${outcome.error.code} ${outcome.error.detail ?? outcome.error.message}`);
          if (outcome.kind === "fatal") throw outcome.error;
          if (outcome.error.retryable) worthRetrying = true;
          if (outcome.waitMs) waitMs = Math.max(waitMs, outcome.waitMs);
        }
      }
      // Every model refused the request itself (e.g. all retired): waiting will not help.
      if (!worthRetrying) break;
      if (round < ROUNDS - 1) await sleep(Math.min(20_000, Math.max(waitMs, 2_000 * (round + 1))), req.signal);
    }
    throw last ?? new AiError(503, "ai_unavailable", "The AI service is busy right now. Please try again in a minute.", true, `${req.label}: no model answered`);
  };
}
