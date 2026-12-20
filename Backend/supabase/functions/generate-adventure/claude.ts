// The only place that talks to the Claude API. The key comes from the ANTHROPIC_API_KEY secret and never
// leaves this function. Each call asks for JSON matching a schema (structured outputs) and the reply is parsed
// here; the content is then validated by validate.ts. Nothing the model writes is ever executed.

import Anthropic from "@anthropic-ai/sdk";
import { SYSTEM_PROMPT } from "./prompts.ts";

export const MODEL = "claude-opus-5-5";

/** An error with the HTTP status / code the game understands (see AdventureGenerator.cs). */
export class AiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly retryable: boolean,
    public readonly detail?: string,
  ) {
    super(message);
  }
}

export interface JsonRequest {
  /** Short label for logs, e.g. "outline" or "L2-M1". */
  label: string;
  prompt: string;
  schema: Record<string, unknown>;
  maxTokens: number;
  signal: AbortSignal;
}

/** Calls the model and returns the parsed JSON object. Throws AiError. */
export type JsonGenerator = (req: JsonRequest) => Promise<unknown>;

/** Minimal view of the response we read (BetaMessage), so tests can pass plain objects. */
export interface ModelReply {
  stop_reason: string | null;
  content: Array<{ type: string; text?: string }>;
  stop_details?: { category?: string | null } | null;
}

/**
 * Extracts the JSON object from a reply. With server-side fallbacks a mid-stream refusal keeps the partial
 * text, then a `fallback` block, then the fallback model's continuation of that text; joining all text blocks
 * gives the whole document. If that does not parse, the text after the last fallback block is tried on its own.
 */
export function parseReply(reply: ModelReply, label: string): unknown {
  if (reply.stop_reason === "refusal") {
    throw new AiError(422, "ai_refused", "The AI declined to create content for this request. Try a different subject or wording.", false,
      `${label}: refusal (${reply.stop_details?.category ?? "no category"})`);
  }
  if (reply.stop_reason === "max_tokens") {
    throw new AiError(502, "ai_malformed", "The AI response was cut off. Please try again.", true, `${label}: max_tokens`);
  }
  const content = reply.content ?? [];
  const joined = content.filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
  const candidates = [joined];
  const lastFallback = content.map((b) => b.type).lastIndexOf("fallback");
  if (lastFallback >= 0) {
    candidates.push(content.slice(lastFallback + 1).filter((b) => b.type === "text").map((b) => b.text ?? "").join(""));
  }
  for (const text of candidates) {
    const trimmed = text.trim();
    if (!trimmed) continue;
    try {
      const value = JSON.parse(trimmed);
      if (value && typeof value === "object" && !Array.isArray(value)) return value;
    } catch {
      // try the next candidate
    }
  }
  throw new AiError(502, "ai_malformed", "The AI returned data the game could not read. Please try again.", true,
    `${label}: unparseable reply (stop_reason=${reply.stop_reason}, ${joined.length} chars)`);
}

/** Maps SDK / network failures to AiError. */
export function mapError(e: unknown, label: string): AiError {
  if (e instanceof AiError) return e;
  const msg = e instanceof Error ? e.message : String(e);
  if (e instanceof Anthropic.APIUserAbortError || (e instanceof Error && e.name === "AbortError")) {
    return new AiError(504, "ai_timeout", "Creating this part took too long. Please try again.", true, `${label}: aborted`);
  }
  if (e instanceof Anthropic.APIConnectionTimeoutError) {
    return new AiError(504, "ai_timeout", "The AI service took too long to answer. Please try again.", true, `${label}: timeout`);
  }
  if (e instanceof Anthropic.APIConnectionError) {
    return new AiError(503, "ai_unavailable", "Could not reach the AI service. Please try again.", true, `${label}: ${msg}`);
  }
  if (e instanceof Anthropic.APIError) {
    const status = e.status ?? 0;
    if (status === 401 || status === 403) {
      return new AiError(424, "not_configured", "The server's AI key is missing or invalid.", false, `${label}: ${status}`);
    }
    if (status === 429 || status === 529 || status >= 500) {
      return new AiError(503, "ai_unavailable", "The AI service is busy right now. Please try again in a minute.", true, `${label}: ${status} ${msg}`);
    }
    // 400/404/413/422: the request itself was rejected; that is a server bug, not something a retry fixes.
    return new AiError(500, "ai_request_rejected", "The AI service rejected the request. Please report this problem.", false, `${label}: ${status} ${msg}`);
  }
  return new AiError(500, "internal", "Something went wrong while creating the adventure.", true, `${label}: ${msg}`);
}

export interface ClaudeOptions {
  apiKey: string;
  model?: string;
  effort?: "low" | "medium" | "high";
  /** Injected for tests. */
  client?: Pick<Anthropic, "beta">;
}

export function createClaudeGenerator(opts: ClaudeOptions): JsonGenerator {
  const client = opts.client ?? new Anthropic({ apiKey: opts.apiKey, maxRetries: 2 });
  const model = opts.model ?? MODEL;
  return async (req) => {
    let reply: ModelReply;
    try {
      // Streaming keeps long generations from hitting HTTP timeouts; finalMessage() assembles the reply.
      const stream = client.beta.messages.stream(
        {
          model,
          max_tokens: req.maxTokens,
          // Server-side refusal fallback: if the safety classifiers decline, the API retries on a fallback model.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          output_config: {
            effort: opts.effort ?? "medium",
            format: { type: "json_schema", schema: req.schema },
          },
          system: SYSTEM_PROMPT,
          messages: [{ role: "user", content: req.prompt }],
        },
        { signal: req.signal },
      );
      reply = (await stream.finalMessage()) as unknown as ModelReply;
    } catch (e) {
      throw mapError(e, req.label);
    }
    return parseReply(reply, req.label);
  };
}
