# KNOWVERSE: mobile game (TypeScript + Three.js)

This is the mobile version of KNOWVERSE, a 3D open-world learning adventure. You develop it in VS Code with
TypeScript, and it runs on Android (through Capacitor) and in any modern browser. It uses the same Supabase
backend, rules and starter adventure as the Unity version in the repository root.

You explore Lumen Village, the Whispering Forest, Silverstream Crossing, the Astral Academy and the Temple of
Echoes. Villagers give you missions made of exercises: multiple-choice questions, code to complete, gap fills,
reading, listening and speaking. Every new region stays sealed behind a barrier until you pass the final
challenge of the level before it. Visiting a region never unlocks it.

### Learning modes

The AI World Creator detects what kind of subject you typed and offers the modes that fit it:

| Subject | Question | Modes |
|---|---|---|
| A programming language (Python, Java, JavaScript, C++, C#, PHP…) | What do you want to practice? (one choice) | MCQ · Complete the Code · Both |
| A natural language (English, French, Spanish, German, Arabic…) | What do you want to learn? (one or more) | Writing · Speaking · Reading · Listening · Grammar · Vocabulary · All skills |
| Anything else (The Solar System, History…) | – | Multiple-choice questions |

You can override the detected category. Programming and language exercises are never mixed: the game and the
server both reject an adventure that contains an exercise outside the chosen modes. Typed answers (code, gap
fills, speaking) are graded by comparison in the game and again on the server. Code is never executed.
Listening uses text-to-speech and speaking uses speech recognition; where the device has neither, the text is
shown and you can type the phrase.

### Missions are never lost

- Progress is saved after every answer. Close the game at any point and the main menu offers
  **Continue mission** at exactly the same question (with the feedback still open if you closed it there).
- The ⏸ button, Esc or the Android back button pause a mission: **Resume**, **Save & leave** (continue later from
  the quest tracker, the pause menu or the main menu) or **Cancel mission** (asks first; only that attempt is
  discarded, never your XP, level, completed missions or achievements).
- Starting a different mission while one is saved asks whether to continue the saved one or discard it.
- **New game** in the main menu explains what happens first. An email account is signed out and keeps its
  progress on the server. Guest progress is deleted only after you tick a confirmation, and you are offered to
  save it with an email first. Settings are kept.

### Lumi, friends and the dashboard

- **Lumi** is an AI tutor in the village. Ask questions, get three hints without the answer, have a mistake explained,
  or practise at your level.
- **Friends**: add players by name or code, open a room, walk together, play **team missions** and **quiz battles**.
- **Progress**: a dashboard with your results, your weak and strong topics, and what to do next.

These three need an internet connection and the server parts from
[SETUP.md, step 3c](../Documentation/SETUP.md). How they work:
[LEARNING_TOGETHER.md](../Documentation/LEARNING_TOGETHER.md).

### No repeated questions

Every answered question is stored (a fingerprint of its normalized content plus a short copy). New adventures
on the same subject send that history to the server, which also reads your previous adventures on the subject.
The Edge Function rejects exact and near duplicates (same fingerprint, or trigram similarity ≥ 0.82 with the
same numbers, or the same specific answer with similar wording) and asks the AI for replacements. It does not
rely on the prompt alone.

| | |
|---|---|
| Language | TypeScript 6 (strict) |
| 3D | three.js r187 (WebGL 2) |
| Build | Vite 8 |
| Android | Capacitor 8 (a native Android app that hosts the game in a full-screen WebView) |
| Backend | Supabase: Auth (guest + email), Postgres with row-level security, RPCs, Edge Function `generate-adventure` and `tutor`, Realtime |
| Tests | Vitest (unit), Playwright (end-to-end, in real Chromium with WebGL) |

The reasons for this stack are in [Documentation/GDD.md](../Documentation/GDD.md), section 3, "Engine selection".

## 1. Play on a PC (Windows, macOS, Linux)

1. Install **Node.js LTS** from https://nodejs.org (accept the defaults).
2. Get the project. You can use `git clone https://github.com/25091-cloud/KNOWVERSE.git`, or on GitHub choose
   **Code → Download ZIP** and extract it.
3. **Windows:** open the `Game` folder and double-click **`play-on-pc.bat`**. The first run installs the
   packages, which takes a minute or two. The game then opens in your browser. Keep the black window open while
   you play, and close it to stop the game.

   **macOS / Linux:** in a terminal inside the `Game` folder, run `npm install` once, then `npm run play`.

The game uses your keyboard and mouse (see Controls below). Your progress is saved in the browser, and it
also syncs to your account when you are online.

## 2. Develop in VS Code

You need **Node.js 20 or newer** (22 LTS recommended) and VS Code.

```bash
cd Game
```

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:5173 in Chrome or Edge. The page reloads by itself when you save a file.

> **Windows, "running scripts is disabled on this system":** VS Code's default PowerShell terminal can block
> `npm`. Either switch the terminal to **Command Prompt** (the **⌄** next to **+** in the terminal panel), or run
> `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once in PowerShell.

To try it on your phone without building an APK, connect the phone to the same Wi-Fi network. Then open the
`Network:` address that `npm run dev` prints, for example `http://192.168.1.20:5173`.

### Controls

| | Keyboard and mouse | Touch (phone) |
|---|---|---|
| Move | WASD or arrow keys | Joystick: touch anywhere on the left side of the screen |
| Sprint | Shift | Push the joystick to its edge |
| Jump | Space | Jump button |
| Talk / interact | E, F or Enter | Talk button |
| Look around | Drag with the mouse | Drag on the right side of the screen |
| Zoom | Mouse wheel | Pinch |
| Answer a question | 1–4 or A–D, then Enter | Tap an answer |
| Lumi / friends / dashboard | T / F (when nobody is near to talk to) / B | Buttons in the top-right corner, main menu |
| Map / pause menu | M / Esc (P: profile, L: adventures) | Buttons in the top-right corner |

## 3. Tests

```bash
npm test
```

This runs 116 unit tests: progression, the adventure validator, quests, rewards, achievements, world layout
and collision, the quest director, NPC behaviour, cloud sync merging, the AI generator client, local storage,
recommendations, match snapshots, movement smoothing and the tutor client.

```bash
npm run build
```

```bash
npx playwright install chromium
```

You only need the `playwright install` step once, on a new computer.

```bash
npm run e2e
```

This runs 25 end-to-end tests. They play the real game in Chromium with a mocked Supabase:

- boot and the draw-call budget
- hero selection and profile sync
- movement, jumping and terrain
- barriers that never unlock by visiting
- an NPC mission with rewards and server submission
- failing a mission and retrying
- level 1 unlocking only the forest
- **a complete playthrough of all 15 missions** (all regions open, the trophy appears)
- a treasure chest
- the touch joystick
- the AI creator, with a retry after a server error and with a clear message on a permanent error
- all panels and the quality setting
- offline play
- saving across reloads
- learning modes, typed answers, pausing and resuming a mission, New game, reset

Screenshots go to `e2e/screenshots/`. To run one test by name, use `node e2e/run.mjs "AI creator"`.

`npm run e2e:together` runs 12 more tests with two browsers, a local PostgreSQL and the real tutor function (only the AI
answers are scripted). [TESTING.md](../Documentation/TESTING.md) lists what it needs.

A separate **live test** plays against the real Supabase project with no mocks. It creates one guest
account, plays a mission that the server scores, and checks that the server totals match the game.
Add `-- --ai` to also generate a small AI adventure. That step uses AI quota.

```bash
npm run e2e:live -- --ai
```

It prints the id of the guest account it created, so you can delete it in the Supabase dashboard
(Authentication → Users).

## 4. Build the Android app

You need **Android Studio** (it includes the Android SDK and Java 21).

1. Build the game and copy it into the Android project:

   ```bash
   npm run android:sync
   ```

2. Open the Android project in Android Studio:

   ```bash
   npm run android:open
   ```

3. Plug in your phone with **USB debugging** enabled (Settings → About phone → tap Build number 7 times, then
   Developer options → USB debugging) and press **Run ▶**.
   Or use **Build → Build App Bundle(s) / APK(s) → Build APK(s)**.
   The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`.

If Android Studio and the SDK are already installed, you can build from the command line instead:

```bash
cd android && ./gradlew assembleDebug
```

Run `npm run android:sync` again after every change to the game code before you build again.

**Release build (Google Play):** in Android Studio, choose **Build → Generate Signed App Bundle / APK** and
create a keystore. Keep the keystore file and its passwords safe and outside this repository. Google Play
needs the same keystore for every update.

**App settings already made:**

- landscape (either way up)
- full screen (swipe from an edge to show the system bars)
- the screen stays on while you play
- the Android back button closes panels and pauses
- progress is saved when the app goes to the background
- WebGL 2 / OpenGL ES 3.0 is required (almost all phones since 2014)

The icon and splash screens come from `public/icon.svg`. Run `node tools/android-assets.mjs` to regenerate them.

### Shared code with the server

The mode rules, answer checking and duplicate detection live in `src/core/learningModes.ts`, `answers.ts` and `dedupe.ts`. The Edge
Function has generated copies (`modes.ts`, `answers.ts`, `dedupe.ts`). After changing one of the game files run:

```bash
npm run sync-server
```

A Deno test fails if the copies differ. The SQL grader (`kv_check_answer` in migration
`20261220000007_knowverse_learning_modes.sql`) uses the same normalization; `tests/parity.test.ts` compares the
two against a local Postgres when `KV_PARITY_DB` is set.

A second live test generates small Python and French adventures on the real project and submits typed answers:

```bash
node e2e/live-modes.mjs
```

## 5. Backend and keys

The game talks to the Supabase project `ccczjrpopdijadzxucic`. Its URL and **publishable** key are in
`src/backend/config.ts`. The publishable key is designed to be public: row-level security and the RPC functions
decide what each player may read or write. The server checks every answer, so a modified client cannot give
itself XP or coins.

**The AI key (Gemini) is never in the game or in this repository.** It is stored only in Supabase Vault
(`gemini_api_key`). The game calls the `generate-adventure` Edge Function with the player's login token, and
the function calls the AI on the server. The game shows the generated adventure only as text and validates
it before use. It never runs AI-generated code.

Players start as guests automatically (anonymous sign-ins are enabled in the Supabase dashboard). In
**Profile** they can turn the guest account into an email account and keep their progress. Without a
connection the game still works fully. Results are queued and sent when the connection returns.

## 6. Project layout

```
Game/
  index.html            page with the canvas and the UI layer
  src/
    main.ts             start-up, WebGL check, Android back button and pause handling
    core/               game rules with no 3D: types, adventure validation, progression, quests, rewards, achievements
    engine/             renderer, quality tiers and adaptive resolution, input (keyboard, mouse, touch), camera, model loading
    world/              region layout, terrain, water, sky, barriers, vegetation, buildings, collision
    actors/             heroes, animated characters, NPC behaviour, quest markers, the player controller
    game/               the game loop and modes, the quest director, local save and adventure library
    backend/            Supabase auth, cloud sync, the AI generator client
    audio/              sound effects, generated music and ambience, text-to-speech and speech recognition
    ui/                 HUD, minimap, menus, dialogue, quiz, results, map, profile, creator, settings
    data/               the starter adventure (the same content as on the server)
  public/               Kenney models and sounds (CC0), icon, CREDITS.md
  tests/                Vitest unit tests
  e2e/                  Playwright end-to-end tests and the Supabase mock
  tools/                developer tools: world viewer, screenshot scripts, Android icon generator
  android/              the Capacitor Android project (generated; MainActivity and manifest are customised)
```

Developer tools: with `npm run dev` running, open http://localhost:5173/tools/worldview.html to fly
through the world from preset viewpoints. Open `tools/char.html` to preview the hero palettes.

## 7. Status

**Verified in this environment:**

- type checking and the production build
- 116 unit tests
- 25/25 end-to-end tests in Chromium with WebGL (software rendering), including a full playthrough of all 15
  missions and the touch controls on a phone-sized screen
- 12/12 two-player tests: tutor, friends, team mission, battle with a lost connection and a page reload, dashboard
- **the live backend** (before Lumi, friends and matches were added)**:** the real game against the real Supabase project. Guest sign-in works. The server scores
  the mission and its XP and coins match the game exactly. The profile syncs. A real AI adventure was generated
  by Gemini through the Edge Function in 18 seconds and loaded into the world.
- **the Android build:** `./gradlew assembleDebug` succeeds with Android SDK 36. The APK (6.8 MB,
  `app.knowverse.game`) is set to landscape and requires OpenGL ES 3. It contains the whole game.

**Not verified yet:**

- **Lumi, friends, matches and the dashboard on the live project**, with real AI answers and Supabase Realtime.

- **`play-on-pc.bat` on Windows.** There is no Windows machine here, so the launcher has not been run on
  Windows. The `npm run play` command it calls was tested: it builds the game, serves it, and the game loads
  without errors.

- **Running on a real Android phone.** The APK builds, but this environment cannot run an Android emulator,
  so nobody has opened it on a device yet. Performance on real phones is not measured either. The game picks
  a low, medium or high quality tier for the device and lowers its resolution automatically when the frame
  rate drops.

## 8. Assets

All 3D models and sound effects are by Kenney (CC0). The fonts are Nunito and Cairo (SIL OFL). Everything else
is original and made in code: terrain, water, sky, buildings, vegetation, UI, music and chimes. There are no
copyrighted characters, maps or logos. See [public/CREDITS.md](public/CREDITS.md).
