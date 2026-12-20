# AI World Creator: protocol and schema

The AI fills the existing world with content: missions, NPC dialogue and multiple-choice questions. It never
creates 3D models, and nothing it returns is executed: every reply is parsed as JSON, validated and then
treated as plain text.

```
Unity (CreatorScreen → AdventureGenerator)
   │  HTTPS, player's access token
   ▼
Supabase Edge Function  generate-adventure   (reads the AI key from Vault or its secrets)
   │  Gemini API or Claude API, structured JSON output
   ▼
Gemini (gemini-3.5-flash-lite, with fallbacks)  or  Claude (claude-opus-5-5)
```

The AI key exists only on the server, in one of these places:
- the Supabase Vault secret `gemini_api_key` or `anthropic_api_key`, which only the service role can read
  through `kv_ai_secret`;
- the Edge Function secret `GEMINI_API_KEY` or `ANTHROPIC_API_KEY`.

The game never sees it. A Claude key is used when there is one, otherwise the Gemini key; `KV_AI_PROVIDER`
can force either provider. The main project currently runs on a Gemini key stored in Vault.

## 1. What the player chooses

| Field | Values | Default |
|---|---|---|
| `subject` | 2-120 characters | (required) |
| `currentLevel` | Beginner, Elementary, Intermediate, Advanced, Expert | Beginner |
| `targetLevel` | same list; at or above `currentLevel` | Intermediate |
| `language` | English, Arabic, French, Spanish, German, Portuguese, Turkish, Indonesian | English |
| `difficulty` | Easy, Medium, Hard | Medium |
| `levelCount` | 1-8 | 5 |
| `missionsPerLevel` | 1-3 | 2 |
| `questionsPerMission` | 3-6 | 4 |
| `finalQuestions` | 3-8 | 5 |
| `notes` | optional, up to 300 characters | "" |

The same rules are enforced in the game (`Core/Data/AdventureRequest.cs`) and on the server
(`validate.ts → parseRequest`).

## 2. The three-call protocol

One adventure is too much work for a single function call (the free plan stops a call at 150 s), so the
game drives the generation in steps. All calls are `POST {SUPABASE_URL}/functions/v1/generate-adventure` with
headers `apikey: <publishable key>` and `Authorization: Bearer <player access token>`.

| Call | Body | Response | AI calls |
|---|---|---|---|
| start | `{"action":"start","request":{…fields above…}}` | `{"generationId","outline"}` | 1 (outline) |
| level | `{"action":"level","generationId","levelIndex":i}` | `{"levelIndex","missions","cached"}` | missions + 1 final, in parallel |
| finalize | `{"action":"finalize","generationId"}` | `{"adventureId","adventure"}` | 0 |

- The game runs `level` calls two at a time (`generationConcurrency` in `KnowverseConfig.json`) and shows
  progress per level.
- `level` is idempotent: a level that is already written comes back with `cached: true`, so a retry after a
  network drop never pays twice.
- `finalize` assembles the adventure, validates it again, stores it in `adventures` + `missions` (the
  generation id becomes the adventure id) and returns it. Calling it again returns the stored adventure.
- A 5-level adventure with 2 missions per level is 1 + 5 × 3 = **16 AI calls**.

### Errors

Every error is `{"error":{"code","message","retryable"}}` with a player-readable `message`. The game shows
the message with **Retry** when `retryable` is true (and for network errors, 429 and 5xx).

| HTTP | code | Meaning | Retryable |
|---|---|---|---|
| 400 | `invalid_request` | The request failed validation | no |
| 401 | `unauthorized` | Missing or expired sign-in | no |
| 403 | `rate_limited` | Daily limit reached (`KV_DAILY_GENERATION_LIMIT`, default 5) | no |
| 404 | `not_found` | Unknown generation id (or another player's) | no |
| 409 | `conflict` | `finalize` before every level was written | no |
| 422 | `unsuitable_subject` | The model judged the subject unsuitable for a learning game | no |
| 422 | `ai_refused` | The model's safety systems declined the request | no |
| 424 | `not_configured` | No AI key found, the key was rejected, or the AI service is not offered in the server's region | no |
| 500 | `ai_request_rejected` | The AI service rejected the request itself | no |
| 500 | `internal` | Unexpected server error | yes |
| 502 | `ai_malformed` | Reply cut off or failed validation | yes |
| 503 | `ai_unavailable` | AI service overloaded, rate-limited (for example the Gemini free-tier quota) or unreachable | yes |
| 504 | `ai_timeout` | A step ran out of time | yes |

Quota: a generation counts toward the daily limit when it is started, except when it then fails for a server
or AI reason. Refusals and unsuitable subjects still count, so they cannot be retried endlessly.

## 3. How the AI is called

### Claude (`claude.ts`)

- Official SDK `@anthropic-ai/sdk`, `client.beta.messages.stream(...)` + `finalMessage()` (streaming avoids
  HTTP timeouts on long replies).
- `model: "claude-opus-5-5"`, `max_tokens: 16000`, `output_config.effort` from `KV_CLAUDE_EFFORT`
  (default `medium`).
- **Structured outputs**: `output_config.format = {type: "json_schema", schema}` with the schemas in
  `schema.ts`, so the reply is JSON that matches the schema.
- **Refusal fallback**: `betas: ["server-side-fallback-2026-07-01"]`, `fallbacks: "default"`. If Claude's
  safety classifiers decline, the API retries on a fallback model; if the final answer is still a refusal
  (`stop_reason: "refusal"`) the function returns `ai_refused`. Remove these two fields in `claude.ts` to turn
  the fallback off.
- `stop_reason: "max_tokens"` → `ai_malformed` (retryable).
- The SDK retries connection errors and overloads twice; each step also has a deadline inside the 135 s budget.

### Gemini (`gemini.ts`)

- Official SDK `@google/genai`, API version `v1beta`, `ai.models.generateContent(...)` with the same system
  prompt (`systemInstruction`), `responseMimeType: "application/json"` and the same schemas as
  `responseJsonSchema`.
- Models are tried in order: `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-flash-latest`
  (`KV_GEMINI_MODELS` overrides the list). Each attempt has its own 55 s timeout inside the step deadline.
- What happens on each kind of failure:
  - "busy" (5xx), rate limit (429), a retired model (404) or a network error: the next model is tried.
  - When a whole pass over the list fails for retryable reasons: another pass, up to 3, waiting the delay
    Google asks for (between 2 and 20 s).
  - Bad key (401/403) or region not supported: `not_configured` at once.
  - Daily free-tier quota used up: `ai_unavailable` with a "try again tomorrow" message.
- `promptFeedback.blockReason` or a safety `finishReason` → `ai_refused`; `MAX_TOKENS` → `ai_malformed`
  (retryable).

### Both providers

- The player's subject and notes are passed as quoted JSON data inside `<player_request>`, and the system
  prompt tells the model to treat them as a topic, not as instructions.
- Each reply is parsed as JSON (`ai.ts`) and then checked by `validate.ts`, whichever model wrote it.

## 4. Schemas sent to the model (`schema.ts`)

All objects have `additionalProperties: false` and every property is required.

**Outline** (call 1):

```jsonc
{
  "suitable": true,                 // false → unsuitable_subject
  "unsuitableReason": "",
  "title": "…", "description": "…", "subject": "…",
  "learningObjectives": ["…"],
  "levels": [{
    "title": "…", "description": "…", "topics": ["…"],
    "missions": [{ "title": "…", "focus": "…", "npcName": "…", "npcRole": "…" }],
    "finalChallenge": { "title": "…", "guardianName": "…", "guardianRole": "…" }
  }]
}
```

**Mission or final challenge** (one call each):

```jsonc
{
  "description": "…",
  "npc": { "greeting": "…", "offer": "…", "completion": "…" },
  "questions": [{
    "question": "…",
    "options": ["…", "…", "…", "…"],
    "correctAnswerIndex": 0,
    "explanation": "…",
    "difficulty": "Easy" | "Medium" | "Hard"
  }]
}
```

Each prompt tells the model which world region hosts the level (village, forest, river, academy, temple), the
mission's focus, what the other missions in that level cover (to avoid overlap) and how difficulty should rise
across the adventure.

## 5. Validation (`validate.ts`, mirrored by `Core/Data/AdventureValidator.cs`)

The server checks every reply before saving it, and the game checks every adventure again before playing it
(including ones loaded from the cache or the cloud).

- Exact counts: levels, missions per level and questions per mission must match the request.
- Text lengths: title 3-80, level title 2-80, mission title 2-100, NPC name 1-40, NPC lines 1-600,
  question 5-500, explanation 5-800, option 1-200 characters.
- Questions: exactly 4 options, no empty or duplicate options (case-insensitive), `correctAnswerIndex` 0-3.
- Control characters are stripped; extra fields are dropped.
- Options are shuffled on the server (models tend to put the right answer first); the correct index follows
  the shuffle.
- `xpReward` is set by the server from difficulty (Easy 10, Medium 20, Hard 30), never taken from the model.
- At most 600 questions per adventure.

A mission reply that fails validation is regenerated once if more than 50 s of the call's budget is left;
otherwise the step returns `ai_malformed` and the player can retry (finished levels are kept).

## 6. The adventure format the game plays

Stored in `adventures.adventure_data`, cached on the device in `adventures/<id>.json`, and used for the starter
adventure (`Assets/Resources/Knowverse/StarterAdventure.json`).

```jsonc
{
  "adventure": {
    "id": "uuid",
    "schemaVersion": 1,
    "title": "…", "subject": "…", "description": "…",
    "difficulty": "Medium", "language": "English",
    "currentKnowledge": "Beginner", "targetLevel": "Intermediate",
    "source": "ai",                  // ai | starter | mock
    "createdAt": "2026-12-20T10:00:00.000Z",
    "learningObjectives": ["…"],
    "levels": [{
      "id": 1, "title": "…", "description": "…", "topics": ["…"],
      "missions": [{
        "id": 1, "title": "…", "description": "…",
        "npc": { "name": "…", "role": "…", "greeting": "…", "offer": "…", "completion": "…" },
        "questions": [{
          "question": "…", "options": ["…","…","…","…"], "correctAnswerIndex": 2,
          "explanation": "…", "difficulty": "Medium", "xpReward": 20
        }]
      }],
      "finalChallenge": { "title": "…", "description": "…", "npc": { … }, "questions": [ … ] }
    }]
  }
}
```

- Mission keys used for progress: `L{levelId}-M{missionId}` and `L{levelId}-FINAL`.
- Level *i* of *L* is placed in region `min(i, 4)` when L ≤ 5, else `min(4, floor(i × 5 / L))`
  (0 village, 1 forest, 2 river, 3 academy, 4 temple). The region's quest-giver NPCs take over the missions
  (they use the AI-written name, lines and a look derived from the name), and the region's guardian hosts the
  final challenge.
- Final challenges award 1.5× XP and need 70 % to pass; missions need 60 %.

## 7. Cost

Gemini on the free tier costs nothing within Google's per-minute and per-day quota; the daily limit per
player keeps one player from using up the shared quota.

With Claude (rough estimate, not measured): a default adventure (5 levels × 2 missions × 4 questions +
5-question finals) costs about US$1-1.50 at medium effort with Claude Opus 5.5 ($4 / $20 per million input /
output tokens). `KV_CLAUDE_EFFORT=low` reduces cost and time; the daily limit caps spending per player.
