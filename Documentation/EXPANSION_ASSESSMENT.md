# KNOWVERSE expansion: technical assessment

Written before the AI tutor, multiplayer and learning dashboard were implemented (24 December 2026), from the
code at commit `0d9903d` and a read-only look at the live Supabase project.

## 1. Current architecture

| Part | What it is | State |
|---|---|---|
| `Game/` | TypeScript + three.js + Capacitor. The recommended client | **Active.** All recent work happened here (learning modes, typed exercises, saved missions) |
| `Assets/` | Unity 6 client (C#) | Shares the backend. Does not have learning modes or typed exercises. Never run on a device according to the README |
| `Backend/supabase` | Postgres with row-level security, RPCs that grade everything, one Edge Function | Live, 8 migrations applied, the same 8 as in the repository |

The game is offline-first: the save and the adventures live in `localStorage`, results are queued, and the server
grades them again when the player is online. The client never sends XP.

## 2. Existing features

Guest and email accounts, player profile (name, hero, XP, coins, level), 5 regions with barriers, 20 NPC sites,
missions and final challenges, 4 question kinds and 8 learning modes, daily challenge, streaks, 15 achievements,
AI-written adventures, cloud sync, saved missions, duplicate-question rejection.

## 3. Reusable parts

- `QuestSession` and `Screens.quiz()` render and grade every question kind.
- `kv_check_answer` grades every question kind on the server, `kv_grant` is the only place that adds XP.
- `claude.ts`, `gemini.ts`, `ai.ts` give structured JSON from either provider, with retries and model fallback.
- `checkQuestion` and `replacementSchemaFor` validate AI-written exercises.
- `Character` and palettes give new 3D characters without new assets.
- `Hud`, `UI` panels, `h()` and the CSS variables give a consistent look.

## 4. Database structure

`profiles` 1-n `adventures` 1-n `missions`; `player_progress` (best result per mission), `mission_attempts`
(every graded attempt with the raw answers), `achievements`, `reward_claims`, `adventure_generations` with its
levels. Players read only their own rows and public adventures. Rewards change only through
`SECURITY DEFINER` functions.

## 5. AI integration

One Edge Function, `generate-adventure`. The key stays in Supabase Vault or a function secret. Gemini is in use,
Claude is supported. The system prompt was fixed inside both providers, so a second use of the AI needs it to
become a parameter.

## 6. What was missing

| Area | Before |
|---|---|
| Tutor | Nothing. A wrong answer shows only the stored explanation |
| Learning history per question | Raw answers were stored per attempt, but nothing said which *question or topic* was wrong |
| Adaptive difficulty | Nothing. Difficulty was chosen once per adventure |
| Friends, sessions, realtime | Nothing. Supabase Realtime was not used |
| Dashboard | Only totals in the profile panel |

## 7. Risks and how they are handled

| Risk | Handling |
|---|---|
| AI cost. A new guest account gets a fresh daily limit | Per-player daily limit, lower for guests, a per-minute limit, and a **global** daily limit |
| The tutor gives away answers | The server checks each hint for the correct answer; the tutor is closed during final challenges |
| Private data sent to the AI provider | Only learning data is sent. No name, email or user id |
| Cheating in quiz battles | Questions, clock, scores and rewards live on the server. Answers are sent only after a round closes |
| The owner of an adventure can read its answers on their own device | Known limit. Multiplayer XP is small and capped per day |
| High-frequency database writes for movement | Movement uses Realtime Broadcast only and never touches the database |
| A host leaves or loses the connection | The host role moves to another player; any player can advance the server clock |
| Children playing with strangers | No free-text chat, only fixed quick messages. Public profiles show name, hero and level only |
| Older clients and Unity | Migrations only add tables and functions. No existing function changes its signature |

## 8. Implementation plan

1. **Learning analytics** (migration 9): one row per answered question, filled by a trigger and back-filled from
   past attempts. The tutor and the dashboard both read it.
2. **AI tutor** (migration 10 + Edge Function `tutor`): six modes, stored conversations, limits, practice sets.
3. **Friends and sessions** (migration 11): friends, invitations, lobby, co-op missions, quiz battles, Realtime
   authorization.
4. **Game client**: tutor character and dialogue, multiplayer client and screens, dashboard.
5. **Tests** at every layer, including two real browsers playing one match against a real Postgres.

The Unity client keeps working unchanged. It does not get the new screens in this phase.
