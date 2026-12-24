// Tutor storage on supabase-js with the project's secret key. Every call goes through a SECURITY DEFINER function of
// migration 0010 that receives the verified player id, so one player's data can never be read for another.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { LimitError, type Limits, type Reservation, type SaveTurn, type TutorContext, type TutorStore } from "./handler.ts";

function fail(what: string, error: { message: string; code?: string }): never {
  throw new Error(`${what}: ${error.message}${error.code ? ` (${error.code})` : ""}`);
}

export class SupabaseTutorStore implements TutorStore {
  private db: SupabaseClient;

  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  }

  async aiSecret(name: "anthropic_api_key" | "gemini_api_key"): Promise<string | null> {
    const { data, error } = await this.db.rpc("kv_ai_secret", { p_name: name });
    if (error) fail("kv_ai_secret", error);
    return typeof data === "string" && data.trim() ? data.trim() : null;
  }

  async userFromToken(token: string): Promise<string | null> {
    const { data, error } = await this.db.auth.getUser(token);
    return error || !data?.user ? null : data.user.id;
  }

  async begin(userId: string, l: Limits): Promise<Reservation> {
    const { data, error } = await this.db.rpc("kv_tutor_begin", {
      p_user: userId, p_daily: l.daily, p_guest_daily: l.guestDaily, p_per_minute: l.perMinute, p_global_daily: l.globalDaily,
    });
    if (error) {
      for (const code of ["rate_limited", "slow_down", "tutor_busy"] as const) if (error.message?.includes(code)) throw new LimitError(code);
      fail("kv_tutor_begin", error);
    }
    return data as Reservation;
  }

  async refund(id: string): Promise<void> {
    const { error } = await this.db.rpc("kv_tutor_refund", { p_usage: id });
    if (error) fail("kv_tutor_refund", error);
  }

  async context(userId: string, adventureId: string, conversationId: string | null, missionKey: string | null, questionIndex: number | null): Promise<TutorContext | null> {
    const { data, error } = await this.db.rpc("kv_tutor_context", {
      p_user: userId, p_adventure: adventureId, p_conversation: conversationId, p_mission_key: missionKey, p_question_index: questionIndex,
    });
    if (error) fail("kv_tutor_context", error);
    return (data ?? null) as TutorContext | null;
  }

  async save(t: SaveTurn): Promise<string> {
    const { data, error } = await this.db.rpc("kv_tutor_save", {
      p_user: t.userId, p_conversation: t.conversationId, p_adventure: t.adventureId, p_mode: t.mode,
      p_player: t.player, p_tutor: t.tutor, p_data: t.data, p_question_ref: t.questionRef,
    });
    if (error) fail("kv_tutor_save", error);
    return data as string;
  }

  async savePractice(userId: string, adventureId: string, topic: string, level: number, questions: unknown[]): Promise<string> {
    const { data, error } = await this.db.rpc("kv_tutor_save_practice", {
      p_user: userId, p_adventure: adventureId, p_topic: topic, p_level: level, p_questions: questions,
    });
    if (error) fail("kv_tutor_save_practice", error);
    return data as string;
  }
}
