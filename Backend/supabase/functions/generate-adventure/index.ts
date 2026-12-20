// Supabase Edge Function entry point: generate-adventure.
//
// Secrets / settings (Dashboard > Edge Functions > Secrets, or `supabase secrets set`):
//   ANTHROPIC_API_KEY          required - the Claude API key. Only this function reads it.
//   KV_DAILY_GENERATION_LIMIT  optional - adventures a player may create per 24 hours (default 5)
//   KV_FUNCTION_BUDGET_MS      optional - time budget per call in ms (default 135000; the free plan stops a call at 150 s)
//   KV_CLAUDE_EFFORT           optional - low | medium | high (default medium)
// SUPABASE_URL and SUPABASE_SECRET_KEYS / SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
//
// Deploy with verify_jwt = false (see ../../config.toml): the function verifies the player's access token
// itself, which also works with the new publishable/secret API keys.

import { createClaudeGenerator } from "./claude.ts";
import { createHandler } from "./handler.ts";
import { serviceKeyFromEnv, SupabaseStore } from "./store.ts";

function intFromEnv(name: string, fallback: number, min: number, max: number): number {
  const v = Number.parseInt(Deno.env.get(name) ?? "", 10);
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

const url = Deno.env.get("SUPABASE_URL");
const serviceKey = serviceKeyFromEnv(Deno.env);
if (!url || !serviceKey) throw new Error("SUPABASE_URL and a secret/service key must be available to this function.");

const apiKey = Deno.env.get("ANTHROPIC_API_KEY")?.trim();
const effortEnv = Deno.env.get("KV_CLAUDE_EFFORT");
const effort = effortEnv === "low" || effortEnv === "high" ? effortEnv : "medium";

const handler = createHandler({
  store: new SupabaseStore(url, serviceKey),
  generate: apiKey ? createClaudeGenerator({ apiKey, effort }) : null,
  dailyLimit: intFromEnv("KV_DAILY_GENERATION_LIMIT", 5, 1, 1000),
  budgetMs: intFromEnv("KV_FUNCTION_BUDGET_MS", 135_000, 20_000, 390_000),
});

Deno.serve(handler);
