# Lumi, playing together, and the learning dashboard

This page explains the three systems added in December 2026 to the mobile game in `Game/`. The Unity version shares
the database and keeps working, but it has no screens for them. The analysis made before the work is in
[EXPANSION_ASSESSMENT.md](EXPANSION_ASSESSMENT.md).

```
Game (TypeScript)                       Supabase
  ui/tutorScreens  → backend/tutor    → Edge Function tutor ──► Gemini or Claude
  ui/togetherScreens → backend/multiplayer → RPCs (migration 11) + Realtime private channels
  ui/dashboard     → backend/learning → RPCs (migration 9)
```

## 1. Learning results (migration 9)

`question_results` holds one row per answered question: subject, topic, skill, difficulty, right or wrong. Only server
functions write it. A trigger on `mission_attempts` fills it when a mission is graded, and the migration adds the
results players already had. Revision, practice and matches add rows too.

- **Level of a player in a subject** (`kv_adaptive_level`, 1 to 5). The difficulty of the first eight questions sets the
  start (easy 2, medium 3, hard 4). It then moves by at most one step per block of 8 answers: up with 7 or more right,
  down with 4 or fewer. No single answer decides it.
- **State of a topic** (`kv_topic_stats`): new, learning, weak or strong, from the recent answers.
- **Open mistakes** (`kv_open_mistakes`): questions whose last answer was wrong. A right answer in a revision closes one.

| RPC | Purpose |
|---|---|
| `get_learning_stats(p_days)` | Everything the dashboard shows |
| `get_my_mistakes(p_limit)` | Questions for a revision |
| `submit_review(p_review_id, p_items)` | Grades a revision. Gives no XP. Sending it twice counts once |

## 2. The tutor Lumi (migration 10 and the Edge Function `tutor`)

Lumi is a lantern keeper who stands in the village and can be opened from anywhere (the lantern button, or **T**).

| Mode | What it does |
|---|---|
| Ask anything | Answers questions about the subject of the adventure |
| Explain this | Explains a concept, or why the player's answer was wrong, with one similar exercise |
| Help me solve | Three hints, each a bit clearer. Never the answer |
| Practice with me | Four exercises at the player's level, played in the normal quiz screen |
| Review my mistakes | Looks for the pattern behind recent mistakes |
| Code assistant | Explains or debugs code. It never runs code |

How a request works:

1. The function checks the player's token. The request holds only a mode, a text (limited length) and a *reference* to a
   question. The question itself is read from the database, so a client cannot invent one.
2. `kv_tutor_begin` counts the request against the limits. A failed AI call is given back.
3. `kv_tutor_context` loads this player's level, weak topics, last mistakes and the last messages. The AI provider gets
   learning data only: no name, no email, no user id.
4. The answer must match a JSON schema. Exercises go through the same validation as adventures.
5. A hint that contains the correct answer is thrown away and replaced by a safe one.
6. The next activity is chosen by rules (`chooseActivity`), not by the AI.

A final challenge is a test: the function refuses to help with its questions until the player has answered them.

Conversations are stored in `tutor_conversations` and `tutor_messages`. Players can read and delete only their own.

## 3. Playing together (migration 11)

**Friends.** Search by name or by the player code from the Friends tab. A public card shows name, hero, level and
online state, nothing else. "Let players find me by name" turns off the search by name; the code still works. Limits:
20 requests an hour, 50 open requests. After a refusal the same player cannot ask again for 7 days (the sender still
sees "sent").

**Rooms.** 6-character code or invitation of a friend. The host picks the game and the adventure. While they wait,
players can walk through the world together. There is no free chat, only six fixed quick messages, because children play.

| | Team mission (2 to 4 players) | Quiz battle (2 to 8 players) |
|---|---|---|
| Questions | Everyone gets a different one | The same for everyone |
| Working together | Each player holds a clue for a teammate. At a council gate all must choose the same answer | – |
| Losing | The team shares hearts. A wrong answer costs one | – |
| Points | – | 100 for a right answer, up to 50 more for speed |

**The server decides.** Questions, clock, answers, points and rewards live in the database. A snapshot
(`session_tick`) holds no answer until the round is closed. Any player's request moves the clock forward, so a match goes
on when the host leaves; the host role moves to another player. Matches give at most 150 XP and 100 coins in 24 hours.

**Realtime.** Two private channels, checked by policies on `realtime.messages`:

| Channel | Who can use it | Content |
|---|---|---|
| `user:<id>` | Only that player, read only | "Something changed" for requests and invitations |
| `session:<id>` | Members of the room | "Something changed" from the server, positions and quick messages between players |

Positions are sent 5 times a second while walking and never touch the database. If the channel is down, the game asks
the server every 2.5 seconds instead, so a match continues. A player who reloads the page is offered the running match.

## 4. The dashboard

Main menu → **Progress**, or **B** in the world. It shows what to do next, this week's results, answers per day, topics
with their state, and the level per subject. The recommendations come from rules in `Game/src/core/insights.ts` and
open the right thing directly: the saved mission, practice for a weak topic (or for the earlier topic it builds
on), a revision, or a new adventure at the right difficulty. Without a connection it shows the last saved statistics.

## 5. Settings of the tutor

Edge Function secrets, all optional:

| Name | Default | Meaning |
|---|---|---|
| `KV_TUTOR_DAILY_LIMIT` | `40` | Questions per player in 24 hours |
| `KV_TUTOR_GUEST_DAILY_LIMIT` | `15` | The same for guests |
| `KV_TUTOR_PER_MINUTE` | `6` | Questions per player per minute |
| `KV_TUTOR_GLOBAL_DAILY_LIMIT` | `1000` | Questions of all players together in 24 hours. This is the cost ceiling |
| `KV_TUTOR_CLAUDE_MODEL` | same as adventures | Another Claude model for the tutor |

The tutor uses the same AI key as the adventures, so on Gemini's free tier both share one daily quota.

## 6. Known limits

- The person who created an adventure has its answers on their own device. In a battle with that adventure they could
  read them. That is why match rewards are small and capped.
- Team missions and battles need enough questions in the adventure. The server says so when there are too few.
- Without a server that has migrations 9 to 11, the new screens say that the feature is not available. Everything else works.
