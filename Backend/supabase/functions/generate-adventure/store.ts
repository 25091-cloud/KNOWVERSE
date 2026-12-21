// Store implementation on supabase-js with the project's secret (service) key. Only this function uses it;
// the key bypasses row level security and never leaves the server.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { type AdventureKey, type GenerationRow, RateLimitedError, type Store } from "./handler.ts";
import type { Adventure, Level, Outline } from "./schema.ts";
import type { GenerationRequest } from "./validate.ts";

/** The secret key: the new `SUPABASE_SECRET_KEYS` JSON ("default" entry), else the legacy service_role key. */
export function serviceKeyFromEnv(env: { get(name: string): string | undefined }): string | null {
  const keys = env.get("SUPABASE_SECRET_KEYS");
  if (keys) {
    try {
      const parsed = JSON.parse(keys) as Record<string, string>;
      const key = parsed["default"] ?? Object.values(parsed)[0];
      if (key) return key;
    } catch {
      // fall through to the legacy key
    }
  }
  return env.get("SUPABASE_SERVICE_ROLE_KEY") ?? null;
}

function fail(what: string, error: { message: string; code?: string } | null): never {
  throw new Error(`${what}: ${error?.message ?? "unknown error"}${error?.code ? ` (${error.code})` : ""}`);
}

export class SupabaseStore implements Store {
  private db: SupabaseClient;

  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }

  /** Reads an AI key from Supabase Vault through the service-only kv_ai_secret function (null if unset). */
  async aiSecret(name: "anthropic_api_key" | "gemini_api_key"): Promise<string | null> {
    const { data, error } = await this.db.rpc("kv_ai_secret", { p_name: name });
    if (error) fail("kv_ai_secret", error);
    return typeof data === "string" && data.trim() ? data.trim() : null;
  }

  async userFromToken(token: string): Promise<string | null> {
    const { data, error } = await this.db.auth.getUser(token);
    if (error || !data?.user) return null;
    return data.user.id;
  }

  async beginGeneration(userId: string, request: GenerationRequest, dailyLimit: number): Promise<string> {
    const { data, error } = await this.db.rpc("kv_begin_generation", {
      p_user: userId,
      p_request: request,
      p_daily_limit: dailyLimit,
    });
    if (error) {
      if (error.message?.includes("rate_limited")) throw new RateLimitedError(error.message);
      fail("kv_begin_generation", error);
    }
    return data as string;
  }

  async getGeneration(id: string, userId: string): Promise<GenerationRow | null> {
    const { data, error } = await this.db.from("adventure_generations")
      .select("id, user_id, request, outline, status, adventure_id")
      .eq("id", id).eq("user_id", userId).maybeSingle();
    if (error) fail("getGeneration", error);
    if (!data) return null;
    return {
      id: data.id,
      userId: data.user_id,
      // Generations started before learning modes existed have no category, modes or history: they are general.
      request: { category: "general", modes: [], targetLanguage: "", speechLang: "", history: [], ...(data.request ?? {}) } as GenerationRequest,
      outline: (data.outline ?? null) as Outline | null,
      status: data.status,
      adventureId: data.adventure_id ?? null,
    };
  }

  async saveOutline(id: string, outline: Outline): Promise<void> {
    const { error } = await this.db.from("adventure_generations")
      .update({ outline, status: "writing" }).eq("id", id);
    if (error) fail("saveOutline", error);
  }

  async failGeneration(id: string, message: string, countsTowardLimit: boolean): Promise<void> {
    const { error } = await this.db.from("adventure_generations")
      .update({ status: "failed", error: message.slice(0, 2000), counts_toward_limit: countsTowardLimit }).eq("id", id);
    if (error) fail("failGeneration", error);
  }

  async getLevel(id: string, levelIndex: number): Promise<Level | null> {
    const { data, error } = await this.db.from("adventure_generation_levels")
      .select("level").eq("generation_id", id).eq("level_index", levelIndex).maybeSingle();
    if (error) fail("getLevel", error);
    return (data?.level ?? null) as Level | null;
  }

  async saveLevel(id: string, levelIndex: number, level: Level): Promise<void> {
    const { error } = await this.db.from("adventure_generation_levels")
      .upsert({ generation_id: id, level_index: levelIndex, level }, {
        onConflict: "generation_id,level_index",
        ignoreDuplicates: true,
      });
    if (error) fail("saveLevel", error);
  }

  async listLevels(id: string): Promise<Map<number, Level>> {
    const { data, error } = await this.db.from("adventure_generation_levels")
      .select("level_index, level").eq("generation_id", id);
    if (error) fail("listLevels", error);
    return new Map((data ?? []).map((r) => [r.level_index as number, r.level as Level]));
  }

  async storeAdventure(userId: string, adventure: Adventure, adventureId: string): Promise<string> {
    const { data, error } = await this.db.rpc("kv_store_adventure", {
      p_user: userId,
      p_adventure: adventure,
      p_is_public: false,
      p_id: adventureId,
    });
    if (error) fail("kv_store_adventure", error);
    return data as string;
  }

  async getAdventureData(adventureId: string): Promise<Adventure | null> {
    const { data, error } = await this.db.from("adventures")
      .select("adventure_data").eq("id", adventureId).maybeSingle();
    if (error) fail("getAdventureData", error);
    return (data?.adventure_data ?? null) as Adventure | null;
  }

  async markFinalized(id: string, adventureId: string): Promise<void> {
    const { error } = await this.db.from("adventure_generations")
      .update({ status: "finalized", adventure_id: adventureId }).eq("id", id);
    if (error) fail("markFinalized", error);
  }

  /** Questions of the user's recent adventures on the same subject (the newest 6 that match among the last 40). */
  async previousQuestions(userId: string, match: (a: AdventureKey) => boolean, excludeId: string): Promise<unknown[]> {
    const { data, error } = await this.db.from("adventures")
      .select("id, subject, category:adventure_data->>category, targetLanguage:adventure_data->>targetLanguage")
      .eq("user_id", userId).neq("id", excludeId)
      .order("created_at", { ascending: false }).limit(40);
    if (error) fail("previousQuestions", error);
    const rows = (data ?? []) as unknown as Array<{ id: string; subject: string; category: string | null; targetLanguage: string | null }>;
    const ids = rows.filter((r) => match({ subject: r.subject, category: r.category ?? "general", targetLanguage: r.targetLanguage ?? "" }))
      .slice(0, 6).map((r) => r.id);
    if (!ids.length) return [];
    const { data: missions, error: e2 } = await this.db.from("missions")
      .select("questions:mission_data->questions").in("adventure_id", ids);
    if (e2) fail("previousQuestions missions", e2);
    return ((missions ?? []) as unknown as Array<{ questions: unknown }>).flatMap((m) => Array.isArray(m.questions) ? m.questions : []);
  }
}
