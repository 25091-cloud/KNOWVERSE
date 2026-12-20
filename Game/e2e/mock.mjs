// Supabase mock for the browser tests (this machine cannot reach the real project). It implements the
// endpoints the game uses with realistic response shapes, and records every call for assertions.
export const SUPABASE = "https://ccczjrpopdijadzxucic.supabase.co";

export function createMock(opts = {}) {
  const calls = [];
  const state = { profile: { id: "user-1", username: "", avatar: "", total_xp: 0, coins: 0, player_level: 1 }, progress: [], claims: [], achievements: [], adventures: [] };
  const session = () => ({
    access_token: "header.eyJzdWIiOiJ1c2VyLTEiLCJleHAiOjQxMDI0NDQ4MDB9.sig", token_type: "bearer", expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "refresh-1",
    user: { id: "user-1", aud: "authenticated", role: "authenticated", is_anonymous: true, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() },
  });
  const generator = opts.generator ?? defaultGenerator();
  async function handle(route) {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    let body = null;
    try { body = req.postDataJSON(); } catch { body = null; }
    calls.push({ method: req.method(), path, body, search: url.search });
    const json = (status, data) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(data) });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (path === "/auth/v1/signup") return json(200, session());
    if (path === "/auth/v1/token") return json(200, session());
    if (path === "/auth/v1/user") return json(200, session().user);
    if (path === "/auth/v1/logout") return route.fulfill({ status: 204 });
    if (path === "/rest/v1/rpc/submit_mission_result") { return json(200, { accepted: true }); }
    if (path === "/rest/v1/rpc/claim_reward") { state.claims.push(body?.p_reward_key); return json(200, { granted: true }); }
    if (path === "/rest/v1/rpc/unlock_achievement") { state.achievements.push({ achievement_type: body?.p_type, unlocked_at: new Date().toISOString() }); return json(200, { granted: true }); }
    if (path === "/rest/v1/rpc/get_my_state") return json(200, { profile: state.profile, progress: state.progress, claims: state.claims, achievements: state.achievements, best_streak: 0 });
    if (path === "/rest/v1/profiles") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
    if (path === "/rest/v1/adventures") return json(200, req.method() === "DELETE" ? [] : state.adventures);
    if (path === "/functions/v1/generate-adventure") return generator(body, json);
    return json(404, { message: "not mocked: " + path });
  }
  return { calls, state, handle };
}

/** A fake generate-adventure function that follows the real protocol (start → level × n → finalize). */
export function defaultGenerator(failFirstLevel = false) {
  let failed = false;
  return (body, json) => {
    if (body?.action === "start") return json(200, { generationId: "gen-1", outline: { title: "Volcanoes", levels: [{ title: "Inside the Earth" }, { title: "Eruptions" }] } });
    if (body?.action === "level") {
      if (failFirstLevel && !failed) { failed = true; return json(503, { error: { code: "ai_unavailable", message: "busy", retryable: true } }); }
      return json(200, { levelIndex: body.levelIndex, missions: [], cached: false });
    }
    if (body?.action === "finalize") return json(200, { adventureId: "11111111-2222-4333-8444-555555555555", adventure: sampleAdventure() });
    return json(400, { error: { code: "invalid_request", message: "bad action", retryable: false } });
  };
}

const q = (question, correct, i) => ({ question, options: [correct, `Wrong A${i}`, `Wrong B${i}`, `Wrong C${i}`], correctAnswerIndex: 0, explanation: `Because ${correct}.`, difficulty: "Easy", xpReward: 10 });
export function sampleAdventure() {
  const npc = (name) => ({ name, role: "Volcanologist", greeting: "Hello!", offer: "Ready to learn?", completion: "Great work!" });
  const mission = (levelId, id, final = false) => ({ id: final ? 0 : id, title: final ? `Final ${levelId}` : `Mission ${levelId}.${id}`, description: "Learn about lava.", npc: npc(final ? "Guardian Ash" : `Dr. Magma ${id}`), questions: [0, 1, 2].map((i) => q(`Volcano question ${levelId}.${id}.${i}?`, `Right ${levelId}.${id}.${i}`, i)) });
  return {
    id: "11111111-2222-4333-8444-555555555555", schemaVersion: 1, title: "Volcanoes", subject: "Volcanoes", difficulty: "Easy", description: "Fire mountains.", language: "English",
    currentKnowledge: "Beginner", targetLevel: "Intermediate", source: "ai", createdAt: new Date().toISOString(), learningObjectives: ["Explain eruptions"],
    levels: [1, 2].map((l) => ({ id: l, title: l === 1 ? "Inside the Earth" : "Eruptions", description: "Level", topics: ["Magma"], missions: [mission(l, 1)], finalChallenge: mission(l, 0, true) })),
  };
}
