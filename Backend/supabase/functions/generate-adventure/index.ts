// Supabase Edge Function entry point: generate-adventure.
//
// AI key (one is needed; Claude is used when both exist, unless KV_AI_PROVIDER says otherwise):
//   ANTHROPIC_API_KEY  Claude API key   - Edge Function secret, or Vault secret "anthropic_api_key"
//   GEMINI_API_KEY     Gemini API key   - Edge Function secret, or Vault secret "gemini_api_key"
// Optional settings (Dashboard > Edge Functions > Secrets, or `supabase secrets set`):
//   KV_AI_PROVIDER             claude | gemini (default: automatic)
//   KV_GEMINI_MODELS           comma-separated Gemini models to try in order (default in gemini.ts)
//   KV_DAILY_GENERATION_LIMIT  adventures a player may create per 24 hours (default 5)
//   KV_FUNCTION_BUDGET_MS      time budget per call in ms (default 135000; the free plan stops a call at 150 s)
//   KV_CLAUDE_EFFORT           low | medium | high (default medium)
// SUPABASE_URL and SUPABASE_SECRET_KEYS / SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
//
// Deploy with verify_jwt = false (see ../../config.toml): the function verifies the player's access token
// itself, which also works with the new publishable/secret API keys.

import type { JsonGenerator } from "./ai.ts";
import { createClaudeGenerator } from "./claude.ts";
import { createGeminiGenerator } from "./gemini.ts";
import { createHandler } from "./handler.ts";
import { serviceKeyFromEnv, SupabaseStore } from "./store.ts";

function intFromEnv(name: string, fallback: number, min: number, max: number): number {
  const v = Number.parseInt(Deno.env.get(name) ?? "", 10);
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

const url = Deno.env.get("SUPABASE_URL");
const serviceKey = serviceKeyFromEnv(Deno.env);
if (!url || !serviceKey) throw new Error("SUPABASE_URL and a secret/service key must be available to this function.");

const store = new SupabaseStore(url, serviceKey);
const effortEnv = Deno.env.get("KV_CLAUDE_EFFORT");
const effort = effortEnv === "low" || effortEnv === "high" ? effortEnv : "medium";
const provider = (Deno.env.get("KV_AI_PROVIDER") ?? "").trim().toLowerCase();
const geminiModels = (Deno.env.get("KV_GEMINI_MODELS") ?? "").split(",").map((m) => m.trim()).filter(Boolean);
const log = (m: string) => console.error(m);

async function keyFrom(envName: string, vaultName: "anthropic_api_key" | "gemini_api_key"): Promise<string | null> {
  const fromEnv = Deno.env.get(envName)?.trim();
  if (fromEnv) return fromEnv;
  try {
    return await store.aiSecret(vaultName);
  } catch (e) {
    log(`vault lookup ${vaultName} failed: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

// Keys are looked up per request (cached briefly), so adding or changing a key needs no redeploy.
let cache: { at: number; ttl: number; generate: JsonGenerator | null } | null = null;

async function resolveGenerator(): Promise<JsonGenerator | null> {
  if (cache && Date.now() - cache.at < cache.ttl) return cache.generate;
  const [claudeKey, geminiKey] = await Promise.all([
    provider === "gemini" ? null : keyFrom("ANTHROPIC_API_KEY", "anthropic_api_key"),
    provider === "claude" ? null : keyFrom("GEMINI_API_KEY", "gemini_api_key"),
  ]);
  let generate: JsonGenerator | null = null;
  if (claudeKey) generate = createClaudeGenerator({ apiKey: claudeKey, effort });
  else if (geminiKey) generate = createGeminiGenerator({ apiKey: geminiKey, models: geminiModels, log });
  cache = { at: Date.now(), ttl: generate ? 5 * 60_000 : 30_000, generate };
  return generate;
}

const handler = createHandler({
  store,
  resolveGenerator,
  dailyLimit: intFromEnv("KV_DAILY_GENERATION_LIMIT", 5, 1, 1000),
  budgetMs: intFromEnv("KV_FUNCTION_BUDGET_MS", 135_000, 20_000, 390_000),
  log,
});

Deno.serve(handler);
