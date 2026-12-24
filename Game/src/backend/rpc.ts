// One way to call the server's functions, with messages a player can understand.
import type { SupabaseClient } from "@supabase/supabase-js";

export class ServerError extends Error {
  constructor(readonly code: string, message: string, readonly retryable = false) { super(message); }
}

const MESSAGES: Record<string, string> = {
  session_not_found: "This room does not exist any more. Check the code.",
  session_started: "This match has already started.",
  session_full: "This room is full.",
  not_a_member: "You are not in this room any more.",
  host_only: "Only the host can do that.",
  need_two_players: "You need at least two players to start.",
  players_not_ready: "Wait until everyone is ready.",
  not_enough_questions: "This adventure has too few questions for a match. Choose another one.",
  adventure_not_found: "This adventure is not on the server yet. Connect to the internet, sync, and try again.",
  player_not_found: "This player could not be found.",
  request_not_found: "This request is not open any more.",
  not_friends: "You can only invite friends.",
  too_many_requests: "That was a lot at once. Please try again later.",
  invalid_answer: "That answer is not possible here.",
  offline: "No connection to the server. Check your internet connection and try again.",
  not_signed_in: "Please sign in (or play as a guest) first.",
  not_deployed: "This feature is not available on the server yet.",
};

export function toServerError(error: { message?: string; code?: string } | null, status: number): ServerError {
  const m = error?.message ?? "";
  const known = Object.keys(MESSAGES).find((k) => m.includes(k));
  if (known) return new ServerError(known, MESSAGES[known]);
  // PGRST202: the function does not exist (the migration has not been applied).
  if (error?.code === "PGRST202" || error?.code === "42883" || status === 404) return new ServerError("not_deployed", MESSAGES.not_deployed);
  if (status === 401 || error?.code === "28000") return new ServerError("not_signed_in", MESSAGES.not_signed_in);
  if (!status || /fetch|network|load failed/i.test(m)) return new ServerError("offline", MESSAGES.offline, true);
  return new ServerError("server", "The server could not do that. Please try again.", status >= 500 || status === 429);
}

export async function rpc<T>(client: SupabaseClient | null, name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!client) throw new ServerError("offline", MESSAGES.offline);
  let r: { data: unknown; error: { message: string; code?: string } | null; status: number };
  try { r = await client.rpc(name, args) as typeof r; } catch (e) { throw toServerError({ message: String((e as Error).message ?? e) }, 0); }
  if (r.error) throw toServerError(r.error, r.status);
  return r.data as T;
}
