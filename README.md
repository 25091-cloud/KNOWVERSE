# KNOWVERSE

An Android 3D open-world learning adventure. You explore a stylized realm with a village, a forest, a river
crossing, an academy and a temple. NPCs give you missions made of multiple-choice questions, and you earn
XP, coins, levels and achievements. Every new area has to be earned by learning.

With **Create my adventure**, players choose any subject, their level, a target level, a language and a
difficulty. Claude, called through a secure Supabase Edge Function, then writes a full adventure for the
existing world: missions, NPC dialogue, questions with explanations, and a final challenge for each level.

| | |
|---|---|
| Engine | Unity 6 (URP, Input System, Cinemachine 3, uGUI), C# |
| Platform | Android (ARM64). The editor also runs it on macOS and Windows |
| Backend | Supabase: Auth (guest + email), Postgres with row-level security, Edge Functions |
| AI | Claude API (`claude-opus-5-5`) with structured JSON output, called only from the server |

## Quick start

1. Install Unity Hub and a **Unity 6** editor with **Android Build Support** (including OpenJDK and the
   Android SDK & NDK Tools).
2. Open this folder in Unity Hub. The project configures itself on first open.
3. Run **Knowverse → Open Main Scene** and press **Play**.
4. Run **Knowverse → Build Android APK** to get `Builds/Android/Knowverse.apk`.

For AI adventures, add the `ANTHROPIC_API_KEY` secret to the Supabase Edge Function and enable anonymous
sign-ins. The full guide is in [Documentation/SETUP.md](Documentation/SETUP.md).

## Documentation

- [SETUP.md](Documentation/SETUP.md): install, backend, the Claude key, Android build, troubleshooting
- [ARCHITECTURE.md](Documentation/ARCHITECTURE.md): code layout, world, gameplay, data, security,
  performance, known limitations
- [AI_SCHEMA.md](Documentation/AI_SCHEMA.md): the generation protocol, JSON schemas, validation, errors, cost
- [TESTING.md](Documentation/TESTING.md): automated test suites and a manual test checklist

## Repository layout

```
Assets/            Unity project: Scripts, Shaders, Editor tools, Tests, Resources
Backend/supabase/  migrations/, functions/generate-adventure/, tests/, config.toml
Documentation/     Setup, architecture, AI schema, testing
Tools/             Unity-free compile checks, core test runner, starter-content generator
```

## Status

What has been verified:

- 69 core C# tests pass.
- 26 Edge Function tests pass.
- The SQL test suite passes.
- All runtime scripts compile against the Unity reference assemblies.
- The live Supabase project has the schema, the starter adventure and the deployed function.

What has not been verified yet:

- Running inside the Unity editor and on an Android device (no Unity in the build environment).
- A real AI generation, which needs the Claude API key.

All 3D art, animation and audio are original placeholders generated in code. See ARCHITECTURE.md →
Placeholder content.

The Claude API key must never be put in the game or this repository. It lives only as a Supabase Edge
Function secret.
