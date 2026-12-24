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

import { createHandler } from "./handler.ts";
import { createProviderResolver, effortFromEnv, intFrom } from "./provider.ts";
import { serviceKeyFromEnv, SupabaseStore } from "./store.ts";

const intFromEnv = (name: string, fallback: number, min: number, max: number) => intFrom(Deno.env, name, fallback, min, max);

const url = Deno.env.get("SUPABASE_URL");
const serviceKey = serviceKeyFromEnv(Deno.env);
if (!url || !serviceKey) throw new Error("SUPABASE_URL and a secret/service key must be available to this function.");

const store = new SupabaseStore(url, serviceKey);
const log = (m: string) => console.error(m);
const resolveGenerator = createProviderResolver({
  env: Deno.env,
  secret: (name) => store.aiSecret(name),
  effort: effortFromEnv(Deno.env.get("KV_CLAUDE_EFFORT")),
  log,
});

const handler = createHandler({
  store,
  resolveGenerator,
  dailyLimit: intFromEnv("KV_DAILY_GENERATION_LIMIT", 5, 1, 1000),
  budgetMs: intFromEnv("KV_FUNCTION_BUDGET_MS", 135_000, 20_000, 390_000),
  log,
});

Deno.serve(handler);
