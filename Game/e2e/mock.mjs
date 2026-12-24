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
  /** Realtime stand-in: channels join and heartbeats are answered; nothing is ever pushed. */
  function handleSocket(ws) {
    ws.onMessage((raw) => {
      let m;
      try { m = JSON.parse(String(raw)); } catch { return; }
      const [joinRef, ref, topic, event] = Array.isArray(m) ? m : [m.join_ref, m.ref, m.topic, m.event];
      if (!["phx_join", "heartbeat", "phx_leave", "access_token"].includes(event)) return;
      const payload = { status: "ok", response: {} };
      ws.send(JSON.stringify(Array.isArray(m) ? [joinRef, ref, topic, "phx_reply", payload] : { join_ref: joinRef, ref, topic, event: "phx_reply", payload }));
    });
  }
  return { calls, state, handle, handleSocket };
}

/** A fake generate-adventure function that follows the real protocol (start → level × n → finalize). */
export function defaultGenerator(failFirstLevel = false) {
  let failed = false;
  let category = "general";
  return (body, json) => {
    if (body?.action === "start") category = body.request?.category ?? "general";
    if (body?.action === "start") return json(200, { generationId: "gen-1", outline: { title: "Volcanoes", levels: [{ title: "Inside the Earth" }, { title: "Eruptions" }] } });
    if (body?.action === "level") {
      if (failFirstLevel && !failed) { failed = true; return json(503, { error: { code: "ai_unavailable", message: "busy", retryable: true } }); }
      return json(200, { levelIndex: body.levelIndex, missions: [], cached: false });
    }
    if (body?.action === "finalize") {
      // Like the real function: the adventure matches the category and modes that were asked for.
      const adventure = category === "programming" ? programmingAdventure() : category === "language" ? languageAdventure() : sampleAdventure();
      return json(200, { adventureId: adventure.id ?? "11111111-2222-4333-8444-555555555555", adventure });
    }
    return json(400, { error: { code: "invalid_request", message: "bad action", retryable: false } });
  };
}

const FACTS = [
  ["What is molten rock below the surface called?", "Magma"], ["What is molten rock that reaches the surface called?", "Lava"],
  ["Which layer of the Earth lies directly under the crust?", "The mantle"], ["What instrument measures earthquakes?", "A seismograph"],
  ["What do we call a volcano that has not erupted for a very long time?", "Dormant"], ["Which gas makes up most volcanic emissions?", "Water vapour"],
  ["What is the bowl-shaped opening at a volcano's summit?", "A crater"], ["What is a large collapsed volcanic depression called?", "A caldera"],
  ["Which ocean is ringed by the 'Ring of Fire'?", "The Pacific"], ["What are fragments of rock thrown out by an eruption called?", "Tephra"],
  ["Which kind of volcano has gentle slopes built by fluid lava?", "Shield volcano"], ["What hot, fast cloud of gas and ash flows down a volcano?", "Pyroclastic flow"],
  ["What moves the Earth's tectonic plates?", "Mantle convection"], ["What forms when lava cools quickly into glass?", "Obsidian"],
  ["Where do most volcanoes form?", "At plate boundaries"], ["What is a scientist who studies volcanoes called?", "A volcanologist"],
  ["What mudflow can a volcano cause when ash mixes with water?", "A lahar"], ["What do we call a crack where lava escapes on a volcano's side?", "A fissure"],
];
let factIndex = 0;
const q = (_question, _correct, i) => {
  const [question, answer] = FACTS[factIndex++ % FACTS.length];
  return { question, options: [answer, `Wrong A${i}`, `Wrong B${i}`, `Wrong C${i}`], correctAnswerIndex: 0, explanation: `Because the answer is ${answer}.`, difficulty: "Easy", xpReward: 10 };
};
export function sampleAdventure() {
  factIndex = 0;
  const npc = (name) => ({ name, role: "Volcanologist", greeting: "Hello!", offer: "Ready to learn?", completion: "Great work!" });
  const mission = (levelId, id, final = false) => ({ id: final ? 0 : id, title: final ? `Final ${levelId}` : `Mission ${levelId}.${id}`, description: "Learn about lava.", npc: npc(final ? "Guardian Ash" : `Dr. Magma ${id}`), questions: [0, 1, 2].map((i) => q(`Volcano question ${levelId}.${id}.${i}?`, `Right ${levelId}.${id}.${i}`, i)) });
  return {
    id: "11111111-2222-4333-8444-555555555555", schemaVersion: 1, title: "Volcanoes", subject: "Volcanoes", difficulty: "Easy", description: "Fire mountains.", language: "English",
    currentKnowledge: "Beginner", targetLevel: "Intermediate", source: "ai", createdAt: new Date().toISOString(), learningObjectives: ["Explain eruptions"],
    levels: [1, 2].map((l) => ({ id: l, title: l === 1 ? "Inside the Earth" : "Eruptions", description: "Level", topics: ["Magma"], missions: [mission(l, 1)], finalChallenge: mission(l, 0, true) })),
  };
}

// ---------------------------------------------------------------- learning-mode fixtures (programming / language)

const npcInfo = (name, role) => ({ name, role, greeting: "Welcome, traveller!", offer: "Shall we practise?", completion: "Excellent work!" });
const mcq = (skill, question, options, explanation, extra = {}) => ({ kind: "mcq", skill, question, options, correctAnswerIndex: 0, explanation, difficulty: "Easy", xpReward: 10, ...extra });
const typed = (kind, skill, question, template, answers, explanation) => ({ kind, skill, question, template, answers, options: [], correctAnswerIndex: -1, explanation, difficulty: "Medium", xpReward: 20 });

/** A Python adventure with both programming modes: MCQ (with code) and Complete the Code. */
export function programmingAdventure(id = "22222222-3333-4444-8555-666666666666") {
  const m1 = [
    mcq("mcq", "What does this code print?", ["6", "123", "Error", "None"], "sum() adds the numbers 1 + 2 + 3 = 6.", { code: "nums = [1, 2, 3]\nprint(sum(nums))" }),
    typed("code_completion", "code", "Complete the loop so it prints 0 to 4.", "for i in ___(5):\n    print(i)", [["range"]], "range(5) yields 0, 1, 2, 3, 4."),
    typed("code_completion", "code", "Define a function named greet that takes one parameter.", "___ greet(___):\n    return 'Hi ' + name", [["def"], ["name"]], "Functions start with def; the parameter used in the body is name."),
  ];
  const fin = [
    mcq("mcq", "Which keyword leaves a loop early?", ["break", "stop", "exit", "return loop"], "break ends the nearest enclosing loop.", { code: "for x in items:\n    if x < 0:\n        ???" }),
    typed("code_completion", "code", "Make the list comprehension return the squares.", "squares = [x ___ 2 for x in nums]", [["**"]], "** is the power operator in Python."),
    typed("code_completion", "code", "Check whether the key exists in the dictionary.", "if 'age' ___ person:\n    print(person['age'])", [["in"]], "The in operator tests membership in a dict's keys."),
  ];
  return {
    id, schemaVersion: 1, title: "Python Quest", subject: "Python basics", difficulty: "Medium", description: "Learn Python by doing.", language: "English",
    currentKnowledge: "Beginner", targetLevel: "Elementary", source: "ai", createdAt: new Date().toISOString(), learningObjectives: ["Write loops and functions"],
    category: "programming", modes: ["mcq", "code"], targetLanguage: "Python", speechLang: "",
    levels: [{ id: 1, title: "First Steps", description: "Loops and functions", topics: ["loops", "functions"],
      missions: [{ id: 1, title: "The Looping Path", description: "Loops and functions.", npc: npcInfo("Coda", "Scribe"), questions: m1 }],
      finalChallenge: { title: "Trial of Code", description: "Prove your skills.", npc: npcInfo("Warden Byte", "Guardian"), questions: fin } }],
  };
}

/** A French adventure with every language skill. */
export function languageAdventure(id = "33333333-4444-4555-8666-777777777777") {
  const passage = "Marie habite à Lyon. Chaque matin, elle prend le métro pour aller au travail. Le soir, elle aime lire un livre dans le parc près de chez elle.";
  const m1 = [
    mcq("reading", "Comment Marie va-t-elle au travail ?", ["En métro", "À vélo", "En voiture", "À pied"], "The text says « elle prend le métro ».", { passage }),
    mcq("listening", "Where is the speaker going?", ["To the bakery", "To the station", "To school", "To the beach"], "« Je vais à la boulangerie » means I'm going to the bakery.", { audioText: "Bonjour ! Je vais à la boulangerie acheter du pain." }),
    typed("fill_blank", "grammar", "Complete with the verb être (present tense).", "Nous ___ contents.", [["sommes"]], "être → nous sommes."),
  ];
  const m2 = [
    typed("speaking", "speaking", "Say this greeting out loud.", "Bonjour, je m'appelle Marie.", [["Bonjour, je m'appelle Marie."]], "A simple self-introduction."),
    mcq("vocabulary", "What does « la pomme » mean?", ["The apple", "The potato", "The door", "The bridge"], "« La pomme » is an apple; « la pomme de terre » is a potato."),
    typed("fill_blank", "writing", "Translate into French: I like coffee.", "___", [["J'aime le café", "J'aime le café."]], "aimer + le café: J'aime le café."),
  ];
  const fin = [
    mcq("grammar", "Choose the correct article: ___ maison", ["la", "le", "les", "un"], "Maison is feminine singular: la maison."),
    typed("fill_blank", "vocabulary", "Write the French word for 'book'.", "un ___", [["livre"]], "Book = le livre / un livre."),
    typed("speaking", "speaking", "Say: Thank you very much.", "Merci beaucoup.", [["Merci beaucoup."]], "Merci beaucoup = thank you very much."),
  ];
  return {
    id, schemaVersion: 1, title: "Bonjour France", subject: "French", difficulty: "Easy", description: "Everyday French.", language: "English",
    currentKnowledge: "Beginner", targetLevel: "Elementary", source: "ai", createdAt: new Date().toISOString(), learningObjectives: ["Introduce yourself"],
    category: "language", modes: ["writing", "speaking", "reading", "listening", "grammar", "vocabulary"], targetLanguage: "French", speechLang: "fr-FR",
    levels: [{ id: 1, title: "Premiers Pas", description: "Basics", topics: ["greetings"],
      missions: [
        { id: 1, title: "Le Marché", description: "Read and listen.", npc: npcInfo("Lucie", "Baker"), questions: m1 },
        { id: 2, title: "La Place", description: "Speak and write.", npc: npcInfo("Hugo", "Painter"), questions: m2 },
      ],
      finalChallenge: { title: "L'Épreuve", description: "Show what you know.", npc: npcInfo("Gardienne Lune", "Guardian"), questions: fin } }],
  };
}
