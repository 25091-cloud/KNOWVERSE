// Chooses the AI back end (Claude or Gemini) for an Edge Function. Shared by generate-adventure and tutor.

import type { JsonGenerator } from "./ai.ts";
import { createClaudeGenerator } from "./claude.ts";
import { createGeminiGenerator } from "./gemini.ts";

export interface Env {
  get(name: string): string | undefined;
}
export type Effort = "low" | "medium" | "high";

export function intFrom(env: Env, name: string, fallback: number, min: number, max: number): number {
  const v = Number.parseInt(env.get(name) ?? "", 10);
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

export const effortFromEnv = (v: string | undefined, fallback: Effort = "medium"): Effort =>
  v === "low" || v === "medium" || v === "high" ? v : fallback;

export interface ProviderOptions {
  env: Env;
  /** Reads a key from Supabase Vault (null when it is not set). */
  secret: (name: "anthropic_api_key" | "gemini_api_key") => Promise<string | null>;
  effort: Effort;
  /** Claude model for this function (default: the one in claude.ts). */
  claudeModel?: string;
  /** Longest wait for one Gemini model before the next one is tried. */
  attemptTimeoutMs?: number;
  log: (message: string) => void;
}

/**
 * Returns a function that finds the configured provider. Keys are looked up per request (cached briefly), so adding
 * or changing a key needs no redeploy. Claude is used when both keys exist, unless KV_AI_PROVIDER says otherwise.
 */
export function createProviderResolver(o: ProviderOptions): () => Promise<JsonGenerator | null> {
  const provider = (o.env.get("KV_AI_PROVIDER") ?? "").trim().toLowerCase();
  const geminiModels = (o.env.get("KV_GEMINI_MODELS") ?? "").split(",").map((m) => m.trim()).filter(Boolean);
  let cache: { at: number; ttl: number; generate: JsonGenerator | null } | null = null;

  async function keyFrom(envName: string, vaultName: "anthropic_api_key" | "gemini_api_key"): Promise<string | null> {
    const fromEnv = o.env.get(envName)?.trim();
    if (fromEnv) return fromEnv;
    try {
      return await o.secret(vaultName);
    } catch (e) {
      o.log(`vault lookup ${vaultName} failed: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }

  return async () => {
    if (cache && Date.now() - cache.at < cache.ttl) return cache.generate;
    const [claudeKey, geminiKey] = await Promise.all([
      provider === "gemini" ? null : keyFrom("ANTHROPIC_API_KEY", "anthropic_api_key"),
      provider === "claude" ? null : keyFrom("GEMINI_API_KEY", "gemini_api_key"),
    ]);
    let generate: JsonGenerator | null = null;
    if (claudeKey) generate = createClaudeGenerator({ apiKey: claudeKey, effort: o.effort, model: o.claudeModel });
    else if (geminiKey) generate = createGeminiGenerator({ apiKey: geminiKey, models: geminiModels, log: o.log, attemptTimeoutMs: o.attemptTimeoutMs });
    cache = { at: Date.now(), ttl: generate ? 5 * 60_000 : 30_000, generate };
    return generate;
  };
}
