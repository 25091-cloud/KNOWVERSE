# Testing KNOWVERSE

## Automated tests

| Suite | What it covers | Needs |
|---|---|---|
| Core C# tests (69) | Adventure parsing and validation, request rules, XP/level/coin rules, unlock logic, replays, achievements, streaks, daily challenge, world layout and generation, starter adventure, Arabic shaping and reordering | .NET 8 **or** Unity |
| Edge Function tests (32) | Request validation, auth, daily limit, the start/level/finalize flow, caching and idempotency, refusals, unsuitable subjects, malformed or cut-off replies, retries, timeouts, option shuffling, XP assignment, the Gemini provider (request shape, model fallback, quota waits, bad keys), key lookup per request | Deno 2 |
| SQL tests | Every migration, row-level security per role, server grading, replay deltas, locked levels, reward idempotency, achievements, generation quota, starter adventure, AI key access in Vault, the Edge Function's table privileges | PostgreSQL 15+ and Python 3 |
| Compile checks | All runtime and editor scripts against Unity reference assemblies | .NET 8 |

### Run them

Core tests in Unity: **Window → General → Test Runner → EditMode → Run All**.

Core tests without Unity (same test files):

```bash
dotnet test Tools/CoreTests
```

Edge Function (from `Backend/supabase/functions/generate-adventure`):

```bash
deno task check
```

```bash
deno task test
```

SQL (applies every migration to a temporary database with a minimal Supabase stand-in, then runs the checks;
run as a user that can create databases):

```bash
python3 Backend/supabase/tests/run_sql_tests.py
```

Compile checks without Unity (they need the Unity reference assemblies from NuGet; restore runs
automatically):

```bash
dotnet build Tools/CompileCheck/Runtime.csproj
```

```bash
dotnet build Tools/CompileCheck/Editor.csproj
```

The editor check uses an older Unity reference assembly, so errors about `NamedBuildTarget` there are
expected and do not appear in a real Unity 6 editor.

## Manual test checklist (in Unity or on a phone)

Start: run **Knowverse → Delete Local Save Data** for a first-run experience.

**First run**

- [ ] The splash shows progress, then sign-in (guest / email / offline), then character select.
- [ ] Every button on every screen responds; Back returns to the previous screen; Android back button works.

**World and controls**

- [ ] Joystick moves, drag turns the camera, Jump/Sprint/Interact work; on desktop WASD/Space/Shift/E.
- [ ] Walk from the village through the forest to the bridge: the forest gate is closed with a hint about
      what to complete. Walking up to it does **not** open it.
- [ ] Chest in the village gives 20 coins once.

**Learning loop (starter adventure)**

- [ ] Talk to the NPC with the marker → dialogue → mission accepted → one question at a time.
- [ ] A correct answer shows green + explanation + XP; a wrong answer shows red + the correct option + the
      explanation and gives no XP.
- [ ] Results show score, XP, coins and the review. Replaying a passed mission only awards improvement.
- [ ] After every level-1 mission and its final challenge, the next region's gate opens with a banner.
- [ ] Level-up banner appears when XP crosses a level boundary; the profile shows level, XP, coins,
      achievements, streak.
- [ ] Daily challenge can be claimed once per rotation.

**AI World Creator** (needs the backend and an AI key; the main project has a Gemini key)

- [ ] Fill the form → **CREATE MY ADVENTURE** → progress per level → preview with title, objectives and
      levels → Play.
- [ ] Choose Arabic: text is joined and right-to-left in the preview, dialogue and quiz.
- [ ] Turn off Wi-Fi during generation: a clear error with **Retry**; retry continues without regenerating
      finished levels.
- [ ] An unsuitable subject is refused with a clear message.
- [ ] After the daily limit, the limit message appears.

**Persistence and sync**

- [ ] Close and reopen: progress, coins and the adventure are kept (also offline).
- [ ] Sign in on a second device: progress and adventures appear after sync.
- [ ] Deleting an adventure removes it from the library and, when online, from the cloud.

**Settings**

- [ ] Quality Low/Medium/High visibly changes shadows and view distance; music/SFX volumes; camera
      sensitivity; settings persist.

## Checking the backend

- Function logs: Supabase dashboard → Edge Functions → generate-adventure → Logs. Each failure logs the
  action, error code and reason (never the key).
- Generation jobs: table `adventure_generations` (status, error, timestamps).
- Gemini usage and quota: <https://aistudio.google.com> → Usage. Claude usage and cost: <https://platform.claude.com> → Usage.
