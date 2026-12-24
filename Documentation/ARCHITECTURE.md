# KNOWVERSE architecture

> This page describes the Unity client and the shared backend. The mobile game is described in [GDD.md](GDD.md), and its
> tutor, multiplayer and dashboard in [LEARNING_TOGETHER.md](LEARNING_TOGETHER.md).

KNOWVERSE is a single-scene Unity game. Almost everything (the world, characters, UI, audio) is generated
from code at runtime, so the repository has no binary art assets and the project opens on any Unity 6
editor. The AI writes learning content into fixed world systems; it never writes code or geometry.

```
┌────────────────────────── Unity client (C#) ──────────────────────────┐
│  Knowverse.Core (pure C#, no UnityEngine)                              │
│    Data · Json · Quests · Progression · World generation · Typography  │
│  Knowverse.Runtime (MonoBehaviours)                                    │
│    Bootstrap · World · Player · Camera · NPC · Quests · UI · Audio ·   │
│    Settings · Data (save, library) · Backend (auth, sync) · AI client  │
└───────────────┬───────────────────────────────────┬───────────────────┘
                │ REST + RPC (row-level security)   │ Edge Function
                ▼                                   ▼
        Supabase Postgres + Auth          generate-adventure (Deno) ──► Gemini or Claude API
```

## Folders

| Path | Contents |
|---|---|
| `Assets/Scripts/Core` | Engine-independent logic, compiled and unit-tested outside Unity (`Tools/CoreTests`) |
| `Assets/Scripts/Bootstrap` | `GameBootstrap` (auto-created in any scene), `Game` (composition root and state machine), `GameEvents` |
| `Assets/Scripts/World` | Turns the generated world model into meshes, colliders, props, chests, region barriers, sky and lighting |
| `Assets/Scripts/Player` | Third-person controller, procedural character rig and animation, input hub, interaction detection |
| `Assets/Scripts/Camera` | Third-person and menu cameras (Cinemachine 3 when installed, a built-in follow camera otherwise) |
| `Assets/Scripts/NPC` | NPCs that offer missions and final challenges, with dialogue state and quest markers |
| `Assets/Scripts/Quests` | `QuestDirector`: assigns an adventure's missions to NPCs and tracks the next objective |
| `Assets/Scripts/UI` | Code-built uGUI: theme, factory, widgets, every screen (`UI/Screens`), the Arabic-aware `KvText` |
| `Assets/Scripts/AI` | `AdventureGenerator` (calls the Edge Function) and a developer-only offline mock |
| `Assets/Scripts/Backend` | `SupabaseClient` (HTTP), `AuthService`, `CloudSync` |
| `Assets/Scripts/Data` | Local save, adventure library (device cache), backend config |
| `Assets/Scripts/Settings` | Quality tiers and URP settings |
| `Assets/Shaders` | URP shaders: stylized lit, water, glow, barrier |
| `Assets/Editor` | One-click project setup and Android build menu |
| `Assets/Resources/Knowverse` | Backend config and the starter adventure |
| `Assets/Tests/EditMode` | Unity Test Framework tests (also run by `Tools/CoreTests`) |
| `Backend/supabase` | Migrations, SQL tests, the Edge Function, `config.toml` |
| `Tools` | Compile checks without Unity, the core test runner, the starter-adventure generator |

Folders such as `Assets/Models`, `Assets/Animations` and `Assets/Audio` are intentionally empty: see
"Placeholder content" below.

## Runtime flow

`GameBootstrap` creates `Game`, which builds the services (save, library, Supabase client, auth, sync,
generator, audio, quality), builds the world on a worker thread, then shows the UI.

States: `Boot → Menu ⇄ Playing ⇄ Dialogue / Quiz`, plus `Paused`.

Screens: Splash → Auth (first run: guest or email) → Character Select → Main Menu → {Play, Create my
adventure → Preview, Library, Profile, World Map, Settings} → HUD in game → Dialogue → Quiz → Results; Pause
from the HUD.

## World

- `Core/World/WorldLayout` defines the first realm: five regions placed along a path:
  Lumen Village (0), Whispering Forest (1), Silverstream Crossing with the bridge (2), Astral Academy (3),
  Temple of Echoes (4). Each region has NPC sites, a guardian site, a chest and a barrier gate.
- `WorldGenerator` builds terrain, river, bridge, buildings, trees and props from a fixed seed into chunked
  meshes. It is deterministic, so every player sees the same world. Generation runs off the main thread;
  `WorldRuntime` uploads the meshes.
- New biomes: add a region to `WorldLayout.Regions` with its sites and a generator pass. Adventures map
  their levels onto however many regions exist.

### Unlocking

Nothing opens because the player walked somewhere. A level opens when the previous level's missions **and**
final challenge are passed. A region's barrier opens when every level hosted by the regions before it is
complete (`Core/Quests/AdventureProgress`). The server enforces the same level locks when it grades results
(`submit_mission_result` rejects missions of a locked level).

## Player, camera and controls

- `PlayerController` uses a `CharacterController`: walk, run, sprint, jump with coyote time, slopes, and
  rotation toward the movement direction relative to the camera. `CharacterAnimators` drives idle, walk, run,
  jump and fall on a procedural low-poly rig.
- `PlayerInputHub` merges touch, keyboard/mouse and gamepad through the Input System. On phones: a floating
  joystick on the bottom left, jump, interact and sprint (toggle) buttons on the bottom right, and drag
  anywhere else on the screen to turn the camera.
- `CameraDirector` uses a Cinemachine 3 orbital follow camera with collision avoidance, plus menu and
  character-preview shots blended by the Cinemachine brain.

## Learning loop

1. An NPC offers a mission (AI-written greeting and offer).
2. `QuestSession` asks one question at a time and shows right or wrong plus the explanation after each
   answer.
3. The results screen shows the score, XP, coins and a review of each question.
4. `MissionCompletion` and `ProgressionRules` award XP and coins. Replays only award the improvement over
   your best result.

| Rule | Value |
|---|---|
| Question XP | Easy 10, Medium 20, Hard 30 (wrong answers: 0) |
| Final challenge | ×1.5 XP, 70 % to pass |
| Mission | 60 % to pass |
| Perfect score | +20 % XP |
| Coins | 5 per correct answer, +10 for passing, +15 for perfect |
| Level curve | XP for level L = 100(L−1) + 25(L−1)(L−2) |
| Daily challenge | Rotates every 3 days; 30 XP + 50 coins |
| Chest | 20 coins, once per region |

Achievements, the learning streak (consecutive days with a passed mission) and level-up and region-unlock banners are in
`Core/Progression/LearningRules`.

## Data and sync

- **Local first.** `SaveSystem` keeps the whole player state in `knowverse_save.json` (written atomically).
  `AdventureLibrary` keeps adventures in `adventures/<id>.json` and validates every file it loads.
- **Cloud.** When signed in, `CloudSync` sends queued mission answers and reward claims to Postgres
  functions that **re-grade** them. The server never accepts XP from the client. Server state is then merged
  back, so progress follows the account across devices. Deleted adventures are tracked so they are removed
  from the cloud too.

### Database (`Backend/supabase/migrations`)

| Table | Purpose |
|---|---|
| `profiles` | Username, avatar (character), total XP, coins, level (created by a trigger on sign-up) |
| `adventures` | Adventure JSON (`adventure_data`), owner, `is_public` (the starter adventure is public) |
| `missions` | One row per mission or final challenge, with its questions |
| `player_progress` | Best result per player and mission |
| `achievements` | Unlocked achievements |
| `mission_attempts`, `reward_claims` | Server-graded history and idempotent reward claims |
| `adventure_generations`, `adventure_generation_levels` | AI generation jobs, partial levels and the daily quota |
| `question_results` | One row per answered question. Feeds the tutor and the dashboard |
| `tutor_conversations`, `tutor_messages`, `tutor_usage`, `tutor_practice` | The AI tutor: conversations, limits, prepared exercises |
| `friendships`, `multiplayer_sessions`, `multiplayer_players`, `multiplayer_answers`, `multiplayer_invites` | Friends, rooms and matches. No direct access for clients |

Row-level security is on for every table. Players can read their own rows and public adventures. Progress
and rewards can only change through the functions `submit_mission_result`, `claim_reward`,
`unlock_achievement` and `get_my_state`. These are `SECURITY DEFINER` on purpose: they validate and grade
everything themselves. Supabase's security advisor lists them as warnings, which is expected. Writing
adventures and generation jobs is reserved for the Edge Function's service role.

## AI generation

See [AI_SCHEMA.md](AI_SCHEMA.md). In short: three Edge Function actions (`start`, `level`, `finalize`),
structured JSON output from Gemini or Claude, double validation (server and client), a daily per-player
limit, and the AI key kept only on the server.

## Text and Arabic

Unity's built-in text does not join Arabic letters or lay out right-to-left text. `Core/Typography/RtlText`
converts Arabic to its joined presentation forms (including lam-alef) and reorders each line with a
simplified bidi algorithm (numbers and Latin words stay left-to-right). `UI/KvText` applies this per
rendered line, so wrapping stays correct.

Fonts: `UITheme` loads `Resources/Knowverse/Fonts/KnowverseUI` if present. Otherwise it builds a dynamic font
from installed system fonts (Roboto or Noto Sans with Noto Naskh Arabic on Android; Helvetica or Arial with
Geeza Pro on macOS; Segoe UI or Arial with Tahoma on Windows).

Limitations:

- Diacritics (harakat) are removed.
- Text typed into input fields is not shaped. Shaped text would break caret positions.
- Devices without an Arabic system font show boxes. Fix this by adding a font with Arabic glyphs, for
  example Noto Naskh Arabic (SIL Open Font License), at `Assets/Resources/Knowverse/Fonts/KnowverseUI.ttf`.

## Performance (mobile)

- The world is merged into chunked meshes (few draw calls, static colliders) and uses four shared
  materials: stylized, water, glow, barrier.
- Small props and details use their own layers with per-layer cull distances: details about 30-65 m,
  medium props about 70-140 m, depending on quality. This distance culling replaces Unity's baked occlusion
  culling, which cannot be baked for a world built at runtime.
- Quality tiers (Auto/Low/Medium/High) set render scale, MSAA, shadow distance and resolution, detail
  density, view distance and 30/60 FPS. Low turns off real-time shadows. Auto picks a tier from the device's
  memory, CPU cores and graphics memory.
- World generation runs on a worker thread. All network calls are async (`UnityWebRequest` + `Task`) with
  timeouts and cancellation.
- Pooling: sound-effect sources and toast notifications are reused. The world spawns nothing at runtime: no
  projectiles or enemies.
- Adventures are cached on the device, and the game plays offline.

## Security

- The AI key (Gemini or Claude) is kept only on the server: encrypted in Supabase Vault, where only the
  service role can read it through `kv_ai_secret`, or as an Edge Function secret. It is never in the client
  or the repository. The service role has only the table privileges the function needs (migration 0006).
- The client only has the publishable key. Everything else is protected by row-level security and by the
  server-side grading functions.
- The Edge Function verifies the player's token itself, rate-limits generation per player, treats the
  player's text as data in the prompt, and validates every model reply. Model output is only ever displayed
  as text.
- **Known limitation:** the client needs the questions and correct answers to play offline, so a modified
  client could always submit perfect answers. The server re-grades against the stored answers, which stops
  forged XP amounts but cannot stop a player who reads the answers. This is acceptable for a learning game;
  a competitive mode needs server-held answers. Team missions and quiz battles therefore run on the server: a snapshot
  holds no answer until the round is closed (see [LEARNING_TOGETHER.md](LEARNING_TOGETHER.md)).

## Placeholder content

These are placeholders, generated in code, with no third-party assets:

- **3D art:** low-poly procedural meshes for the terrain, buildings, trees, props and characters, made in
  `Core/World/Props.cs` and `Core/World/CharacterMeshes.cs`. You can replace them with Blender models (FBX
  or GLB in `Assets/Models`) by swapping the mesh builders for prefab references.
- **Animation:** a procedural rig in `CharacterAnimators`, not Mecanim clips.
- **Audio:** music, ambience and sound effects synthesized by `Audio/ProceduralAudio.cs`.
- **App icon:** generated by the setup script (`Assets/Settings/KV_Icon.png`).

All names, places and characters are original.
