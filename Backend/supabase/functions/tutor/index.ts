// Supabase Edge Function entry point: tutor (Lumi, the AI personal tutor).
//
// Uses the same AI key and provider choice as generate-adventure (see ../generate-adventure/index.ts). Its own settings:
//   KV_TUTOR_DAILY_LIMIT         questions per player per 24 hours (default 40)
//   KV_TUTOR_GUEST_DAILY_LIMIT   the same for guest accounts (default 15)
//   KV_TUTOR_PER_MINUTE          questions per player per minute (default 6)
//   KV_TUTOR_GLOBAL_DAILY_LIMIT  questions of ALL players together per 24 hours (default 1000): the cost ceiling
//   KV_TUTOR_CLAUDE_MODEL        Claude model for the tutor (default: the one in ../generate-adventure/claude.ts)
//
// Deploy with verify_jwt = false (see ../../config.toml): the function verifies the player's access token itself.

import { createProviderResolver, effortFromEnv, intFrom } from "../generate-adventure/provider.ts";
import { serviceKeyFromEnv } from "../generate-adventure/store.ts";
import { createTutorHandler } from "./handler.ts";
import { SupabaseTutorStore } from "./store.ts";

const url = Deno.env.get("SUPABASE_URL");
const serviceKey = serviceKeyFromEnv(Deno.env);
if (!url || !serviceKey) throw new Error("SUPABASE_URL and a secret/service key must be available to this function.");

const store = new SupabaseTutorStore(url, serviceKey);
const log = (m: string) => console.error(m);

Deno.serve(createTutorHandler({
  store,
  resolveGenerator: createProviderResolver({
    env: Deno.env,
    secret: (name) => store.aiSecret(name),
    effort: effortFromEnv(Deno.env.get("KV_CLAUDE_EFFORT"), "low"),
    claudeModel: Deno.env.get("KV_TUTOR_CLAUDE_MODEL")?.trim() || undefined,
    attemptTimeoutMs: 20_000,
    log,
  }),
  limits: {
    daily: intFrom(Deno.env, "KV_TUTOR_DAILY_LIMIT", 40, 1, 1000),
    guestDaily: intFrom(Deno.env, "KV_TUTOR_GUEST_DAILY_LIMIT", 15, 0, 1000),
    perMinute: intFrom(Deno.env, "KV_TUTOR_PER_MINUTE", 6, 1, 60),
    globalDaily: intFrom(Deno.env, "KV_TUTOR_GLOBAL_DAILY_LIMIT", 1000, 1, 1_000_000),
  },
  budgetMs: 75_000,
  log,
}));
