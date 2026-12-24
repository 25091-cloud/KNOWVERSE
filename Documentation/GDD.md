# KNOWVERSE: Game Design Document (mobile, v1)

Studio workflow: `.claude/skills/pro-game-studio`. This document covers stages 1-4 (concept, design, engine
selection, architecture). Status of each feature is tracked in `Game/README.md`, which lists only what was
actually built and tested.

## 1. Concept

**Pitch.** A cozy 3D open-world adventure for phones where every new place is earned by learning. Players
pick any subject ("photosynthesis", "Python loops", "the French Revolution"), and an AI writes a whole
adventure for it: villagers with missions, quizzes with explanations, and a guardian's final challenge for
each level. Walking, talking and answering is the whole game: no combat, no ads, no pay-to-win.

| | |
|---|---|
| Audience | Students 10+, self-learners, families; casual players |
| Platforms | Android phones (primary, landscape); also any modern browser on desktop or mobile |
| Session | 5-15 minutes: one or two missions |
| Core loop | Explore → meet an NPC → dialogue → 4-option quiz → rewards → unlock the next level and region → guardian challenge → new region |
| Hook | Infinite, personal content: the world stays, the knowledge inside it changes with every adventure |
| Pillars | 1. Learning is the progression. 2. Calm, friendly, readable world. 3. Fair rewards that cannot be farmed |

## 2. Design

### 2.1 Controls

| Action | Touch (phone) | Keyboard / mouse |
|---|---|---|
| Move | Virtual joystick (left half, appears where the thumb lands) | WASD / arrows |
| Camera | Drag on the right half | Right mouse drag (or left drag on empty space) |
| Sprint | Push the joystick to the edge, or the Sprint button | Shift |
| Jump | Jump button | Space |
| Talk / open | Context button (appears near NPCs, chests and signs) | E |
| Map / pause | HUD buttons | M / Esc |

Feel targets: acceleration and turn smoothing, coyote time (0.12 s) and jump buffering (0.12 s), camera
follow with damping and collision against buildings and terrain.

### 2.2 World: the first realm

About 240 m × 240 m, five regions connected by dirt roads. Hand-placed layout, procedural detail
(terrain height, tree scatter, rocks, flowers) from a fixed seed, so the world is the same for everyone.

| # | Region | Landmark | Theme | NPC theme |
|---|---|---|---|---|
| 0 | Lumen Village (centre) | Fountain plaza, cottages | Warm, home | Elders, merchants, farmers |
| 1 | Whispering Forest (west) | Ranger camp in dense pines | Green, calm | Rangers, herbalists |
| 2 | Silverstream Crossing (east) | River and the old wooden bridge | Blue, open | Ferrymen, fishers |
| 3 | Astral Academy (far east, across the river) | Towers with blue roofs | Purple, scholarly | Professors, alchemists |
| 4 | Temple of Echoes (north hill) | Columns, statue, gate | Sandstone, ancient | Sages, guardians |

Each region has 3 quest NPCs, a guardian (final challenges), one treasure chest and one signpost/lore stone.
The river can only be crossed on the bridge. The world edge is a ring of hills.

**Locked regions.** Every region except the village is sealed by a glowing barrier dome. A barrier opens
only when the adventure's levels hosted by earlier regions are complete. Visiting never unlocks anything.
Walking into a locked barrier shows which level to finish.

### 2.3 Adventures, levels and missions

An adventure = 1-8 levels; a level = 1-3 missions + 1 final challenge; a mission = 3-6 four-option questions.
Level *i* of *L* lives in region `min(i, 4)` when L ≤ 5, otherwise `min(4, floor(i × 5 / L))`. Regions
without a level open when the whole adventure is complete. Within a region, missions are dealt round-robin to
the 3 quest NPCs; final challenges belong to the guardian.

- A level is unlocked when the previous level (missions and final challenge) is passed.
- A final challenge is unlocked when every mission of its level is passed.
- A mission is passed at ≥ 60 % correct; a final challenge at ≥ 70 %.

The built-in starter adventure ("How Computers Think", 5 levels) makes the game playable offline from the
first minute.

### 2.4 Quiz flow

One question at a time. Options are shuffled for every attempt. After answering: green/red feedback, the
correct option highlighted, the explanation, and the XP earned for that question. Wrong answers earn no XP.
After the last question: the results screen (score, stars, XP, coins, level-ups, unlocks, achievements, and a
review of every question).

### 2.5 Progression and economy (identical to the server functions)

| Rule | Value |
|---|---|
| XP per correct answer | Question's xpReward clamped to 5-50 (Easy 10, Medium 20, Hard 30) |
| Final challenge | × 1.5 XP |
| Perfect attempt | + 20 % XP, + 15 coins |
| Coins | 5 per correct answer, + 10 when passed |
| Replays | Pay only the improvement over the best previous result |
| Player level | XP to next level = 100 + 50 × (level − 1), max level 100 |
| Stars | 1 at 60 %, 2 at 80 %, 3 at 100 % |
| Chest | 20 coins once |
| Daily challenge | Rotates daily (UTC): complete 2 missions / answer 12 correctly / one perfect mission; 30 XP + 50 coins |
| Streak | Consecutive UTC days with a passed mission |

15 achievements (first mission, perfect score, guardian, 10/50 missions, 100 correct answers, level 5/10,
adventure complete, creator, 3/7-day streak, all regions, 500 coins, 5 daily challenges).

The server re-grades every mission from the raw answers. The client never sends XP.

### 2.6 AI World Creator

Form: subject, current level, target level, language (8), difficulty, number of levels (1-8), missions per
level (1-3), questions per mission (3-6), optional notes. The game calls the `generate-adventure` Supabase
Edge Function (start → one call per level → finalize) with the player's session. The server holds the AI key,
validates every reply and stores the adventure. The game validates it again and shows a preview (title,
objectives, levels) before playing. Errors are explained with Retry where it makes sense. The daily limit is
enforced by the server.

### 2.7 Characters and NPC behaviour

- Hero: 4 selectable looks (Aria the Scholar, Kenji the Wanderer, Zara the Mystic, Leo the Explorer).
  Animations: idle, walk, sprint, jump, fall, talk (interact), cheer (emote).
- NPCs: same rig with palette and accessory variations per region. Behaviour state machine:
  `Idle → Wander (within a leash radius) → Idle`; `Notice` (turns toward the player within 6 m and waves
  when they have an available mission); `Talk` (faces the player, frozen during dialogue); guardians stand
  still. A floating marker shows "!" (mission available), "?" (final challenge ready), a lock (locked) or
  a check (all done).

### 2.8 Screens

Splash → Main menu (Continue / New game, Create adventure, Library, Profile, Settings) → Hero select →
World (HUD: level badge, XP bar, coins, streak, quest tracker, minimap, map/pause buttons, controls) →
Dialogue → Quiz → Results. Also: World map, Profile (stats, achievements, account), Library (adventures:
play/delete), Creator → Generating → Preview, Settings (quality, volumes, camera sensitivity, invert Y, FPS
counter), Pause. Lumi (tutor), Progress (learning dashboard), Friends, Room, Team mission, Quiz battle: see
[LEARNING_TOGETHER.md](LEARNING_TOGETHER.md).

### 2.9 Audio

Kenney CC0 effects (footsteps, jump, land, coin, UI click/confirm) and an ambient bed. Synthesised chimes for
correct/wrong answers, level-up and unlock fanfares, and a soft generative music layer. Music and effects
have separate volumes.

### 2.10 Accessibility and text

Large touch targets (≥ 48 px), high-contrast panels, scalable UI, no time pressure in quizzes. Content in any
of the 8 languages renders natively, including right-to-left Arabic (`dir="auto"`).

## 3. Engine selection

Requirements: Android phone first, code written in VS Code in a mainstream language, no Unity editor
workflow, fast iteration, 3D with a stylized look, an existing Supabase + Edge Function backend, and the
ability to test the whole game automatically.

| Option | Verdict |
|---|---|
| **TypeScript + Three.js + Vite, packaged with Capacitor** | **Chosen.** Plain TypeScript in VS Code, hot reload in the browser, runs on the phone over Wi-Fi during development, Android app via Capacitor. The Supabase JS client is first-class. Every flow can be tested automatically in a real browser (Playwright). Native browser text rendering solves Arabic/RTL. Stylized low-poly 3D fits WebGL well on mid-range phones. |
| Babylon.js | Equally valid; more built in (physics, GUI). Rejected for a larger bundle and a smaller ecosystem than Three.js. |
| Godot | Excellent and free, but editor-centric (the user asked to leave editor workflows) and GDScript is less mainstream. |
| Unity | Tried first. The user found the editor workflow and the result unsatisfying, and it cannot be tested in this build environment. |
| Native Kotlin + OpenGL/Filament | Most work per feature; no browser version. |

Trade-offs accepted: we write our own character controller and collision (simple kinematic shapes are enough
for this game), and WebGL limits visual ambition compared to native engines.

## 4. Architecture

```
Game/
  index.html, src/main.ts         bootstrap
  src/core/      pure rules, no DOM/Three.js: adventure model + validation, progression, quest session,
                 unlocks, achievements, daily/streak, save format, request validation   (unit tested)
  src/world/     layout (pure data: regions, roads, NPC sites, colliders), terrain height (pure),
                 world builder, water, barriers, vegetation, buildings                  (layout/terrain tested)
  src/actors/    character models, player controller, NPCs + NPC brain (pure state machine, tested)
  src/engine/    renderer + quality tiers, game loop, asset loading, input (keyboard/touch), camera rig
  src/game/      Game orchestration (state machine), quest director, adventure library, save store
  src/ui/        DOM/CSS screens, HUD, minimap, toasts
  src/audio/     WebAudio: samples + synthesised music/chimes
  src/backend/   Supabase auth, offline-first cloud sync, adventure generator client
  tests/         Vitest unit tests      e2e/   Playwright play tests (real browser, WebGL)
  public/        models, audio, credits     android/   Capacitor Android project
```

- **Rules are pure and shared in spirit with the server**: `core/progression.ts` mirrors
  `kv_level_from_xp` / `kv_mission_reward` in SQL; tests pin the same numbers as the SQL test suite.
- **Offline-first**: the local save (localStorage, versioned) is the source of play; queued answers and
  claims sync to server RPCs that re-grade them, then the server state is merged back.
- **Collision**: kinematic capsule against circles and oriented boxes from the layout, a terrain height
  function, river and barrier rules. Deterministic and unit-testable.
- **Rendering budget (mid-range phone)**: ≤ 150 draw calls (instanced vegetation, merged static
  geometry), one shadow-casting light with a small frustum following the player, pixel ratio capped by the
  quality tier (Low 1.0 / Medium 1.5 / High 2.0), fog to hide the far plane.
- **Testing hooks**: with `?e2e=1` the game exposes a read-only state probe (`window.__kv`) and test helpers
  used by the Playwright suite; production play never sees them.
