# KNOWVERSE

An Android 3D open-world learning adventure. You explore a stylized realm with a village, a forest, a river
crossing, an academy and a temple. NPCs give you missions made of multiple-choice questions, and you earn
XP, coins, levels and achievements. Every new area has to be earned by learning.

With **Create my adventure**, players choose any subject, their level, a target level, a language and a
difficulty. An AI model (Google Gemini or Anthropic Claude), called through a secure Supabase Edge Function, then writes a full adventure for the
existing world: missions, NPC dialogue, questions with explanations, and a final challenge for each level.

The mobile game also has **Lumi**, an AI tutor who explains, gives hints and prepares exercises at the player's level;
**friends, team missions and quiz battles**; and a **learning dashboard** with personal recommendations. See
[LEARNING_TOGETHER.md](Documentation/LEARNING_TOGETHER.md).

> **Two versions share this backend.** The recommended one is the **mobile game in [`Game/`](Game/README.md)**,
> written in TypeScript with three.js and packaged for Android with Capacitor. You work on it in VS Code with
> `npm install` and `npm run dev`. The original Unity version is still in this folder (`Assets/`, `ProjectSettings/`),
> and the rest of this page describes it. Both use the same Supabase project, server rules and starter adventure.

| | |
|---|---|
| Engine | Unity 6 (URP, Input System, Cinemachine 3, uGUI), C# |
| Platform | Android (ARM64). The editor also runs it on macOS and Windows |
| Backend | Supabase: Auth (guest + email), Postgres with row-level security, Edge Functions |
| AI | Google Gemini (the key in use now, free tier) or Claude API (`claude-opus-5-5`), with structured JSON output, called only from the server |

## Quick start

1. Install Unity Hub and a **Unity 6** editor with **Android Build Support** (including OpenJDK and the
   Android SDK & NDK Tools).
2. Open this folder in Unity Hub. The project configures itself on first open.
3. Run **Knowverse → Open Main Scene** and press **Play**.
4. Run **Knowverse → Build Android APK** to get `Builds/Android/Knowverse.apk`.

AI adventures are already switched on for the main Supabase project: a Gemini API key is stored in Supabase
Vault. Players also need **anonymous sign-ins** enabled in the Supabase dashboard (one switch, SETUP.md step 3a).
The full guide is in [Documentation/SETUP.md](Documentation/SETUP.md).

## Documentation

- [SETUP.md](Documentation/SETUP.md): install, backend, the AI key, Android build, troubleshooting
- [ARCHITECTURE.md](Documentation/ARCHITECTURE.md): code layout, world, gameplay, data, security,
  performance, known limitations
- [AI_SCHEMA.md](Documentation/AI_SCHEMA.md): the generation protocol, JSON schemas, validation, errors, cost
- [LEARNING_TOGETHER.md](Documentation/LEARNING_TOGETHER.md): the AI tutor, friends and matches, the learning dashboard
- [TESTING.md](Documentation/TESTING.md): automated test suites and a manual test checklist
- [GDD.md](Documentation/GDD.md): game design document, engine choice and architecture of the mobile game
- [Game/README.md](Game/README.md): run, test and build the mobile game

## Repository layout

```
Game/              Mobile game: TypeScript + three.js + Capacitor (Android). See Game/README.md
Assets/            Unity project: Scripts, Shaders, Editor tools, Tests, Resources
Backend/supabase/  migrations/, functions/ (generate-adventure, tutor), tests/, config.toml
Documentation/     Setup, architecture, AI schema, testing
Tools/             Unity-free compile checks, core test runner, starter-content generator
```

## Status

What has been verified:

- 69 core C# tests pass.
- 57 Edge Function tests pass (44 adventure generator, 13 tutor).
- The SQL test suite passes, with the default rights of older projects and with the stricter ones of the live project.
- All runtime scripts compile against the Unity reference assemblies.
- The live Supabase project has the schema, the starter adventure and the deployed function.
- A real AI generation on the live project: the deployed function created a 2-level English adventure with
  Gemini (start, level, finalize), validated it and saved it with its 6 missions and 26 questions.

What has not been verified yet:

- Running inside the Unity editor and on an Android device (no Unity in the build environment).
- Lumi, friends, matches and the dashboard on the live project: they need migrations 9 to 11 and the `tutor` function
  (SETUP.md, section 3c). They were tested with a local Postgres and scripted AI answers.
- The Claude provider against the real Claude API (no Claude key yet; its code paths are covered by tests).

All 3D art, animation and audio are original placeholders generated in code. See ARCHITECTURE.md →
Placeholder content.

AI keys must never be put in the game or this repository. They live only on the Supabase server, in Vault or
as an Edge Function secret.
