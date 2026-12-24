// Provider-neutral pieces shared by the AI back ends (claude.ts, gemini.ts) and the handler.
// Every back end returns a parsed JSON object; validate.ts then checks it. Nothing a model writes is executed.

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
  /** Replaces the adventure writer's system prompt (the tutor function has its own). */
  system?: string;
  prompt: string;
  schema: Record<string, unknown>;
  maxTokens: number;
  signal: AbortSignal;
}

/** Calls the model and returns the parsed JSON object. Throws AiError. */
export type JsonGenerator = (req: JsonRequest) => Promise<unknown>;

/** Parses a reply's text as one JSON object, or throws a retryable ai_malformed error. */
export function parseJsonObject(text: string, label: string, context: string): Record<string, unknown> {
  const trimmed = text.trim();
  if (trimmed) {
    try {
      const value = JSON.parse(trimmed);
      if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
    } catch {
      // reported below
    }
  }
  throw new AiError(502, "ai_malformed", "The AI returned data the game could not read. Please try again.", true,
    `${label}: unparseable reply (${context}, ${trimmed.length} chars)`);
}
