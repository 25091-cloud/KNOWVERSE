# KNOWVERSE setup

This guide takes you from a fresh computer to the game running on an Android phone, with AI adventures
working. Steps marked **(once)** only need doing one time.

| Part | What you need | Time |
|---|---|---|
| 1. Unity | Unity Hub + a Unity 6 editor with Android Build Support | 30-60 min (download) |
| 2. Open the project | This repository | 5 min (+ first import) |
| 3. Backend | A Supabase project (already set up for the main project) | 5 min |
| 4. AI key | A Google Gemini API key (free) or an Anthropic Claude key. **Done** for the main project | 5 min |
| 5. Build | An Android phone with USB debugging, or just the APK file | 10 min |

The game is playable **without** steps 3-4: the starter adventure, the world, quests, XP and saving all work
offline. Steps 3-4 add accounts, cloud saves and "Create my adventure".

---

## 1. Install Unity (once)

1. Install **Unity Hub** from <https://unity.com/download>.
2. In Unity Hub open **Installs → Install Editor** and pick a **Unity 6 LTS** release.
   The project was created with `6000.0.23f1`; newer Unity 6 releases (for example 6000.7.x) also work and
   upgrade the project when it is first opened.
3. On the modules page tick:
   - **Android Build Support**
   - **OpenJDK** (under Android Build Support)
   - **Android SDK & NDK Tools** (under Android Build Support)

   Web Build Support and Documentation are not needed.

Already installed the editor without Android? In Unity Hub: **Installs → (your editor) → gear icon → Add
modules →** tick the three Android items above **→ Install**.

## 2. Open the project

1. Get the code: on GitHub press **Code → Download ZIP** and unzip it, or `git clone` the repository.
2. Unity Hub → **Projects → Add → Add project from disk** → select the folder that contains `Assets/`,
   `Packages/` and `ProjectSettings/`.
3. Open it with your Unity 6 editor. If Unity asks to upgrade the project to your editor version, accept.
4. The first import takes several minutes. Then the **automatic setup** runs once and shows its report in the
   Console (`KNOWVERSE project setup complete`). It:
   - creates the main scene `Assets/Scenes/Main.unity` and adds it to the build settings,
   - creates the URP pipeline asset and the game materials,
   - sets Android player settings (IL2CPP, ARM64, landscape, internet permission, app id `com.knowverse.game`),
   - switches input handling to the Input System (**restart Unity if the report asks you to**),
   - checks `Assets/Resources/Knowverse/KnowverseConfig.json`.

   You can run it again at any time from the menu **Knowverse → Setup Project**.
5. Open **Knowverse → Open Main Scene** and press **Play**. The scene is almost empty on purpose: the world,
   characters and UI are generated at runtime.

Editor controls: **WASD / arrows** move, **mouse drag (right button)** looks, **Space** jumps, **Shift**
sprints, **E or F** interacts, **M** opens the map, **Esc / P** pauses. A gamepad also works.

If the Console shows red errors after opening, take a screenshot of the **first** red error; it is usually the
cause of the others.

## 3. Backend (Supabase)

### 3a. The main project is already configured

The Supabase project `ccczjrpopdijadzxucic` already has the database schema, security rules, game functions,
the starter adventure and the `generate-adventure` function deployed. The game's connection settings are in
`Assets/Resources/Knowverse/KnowverseConfig.json`:

```json
{
  "supabaseUrl": "https://ccczjrpopdijadzxucic.supabase.co",
  "supabaseAnonKey": "sb_publishable_…",
  "generateFunction": "generate-adventure",
  "allowAnonymousAuth": true,
  "generationConcurrency": 2
}
```

The `sb_publishable_…` key is **meant to be public** (it only allows what the row-level security rules
allow). Never put a `sb_secret_…` key, a `service_role` key or an AI key in this file.

Two dashboard switches remain:

1. **Guest play** - Dashboard → **Authentication → Sign In / Providers** → turn on
   **Allow anonymous sign-ins** → **Save**. Without it, "Play as guest" shows
   "Guest accounts are disabled on this server" and players must sign up with email.
2. **Email sign-up (optional)** - by default Supabase sends a confirmation email. The game tells the player to
   confirm and then sign in. To skip confirmation while testing: **Authentication → Sign In / Providers →
   Email → Confirm email** off.

### 3b. Setting up a different Supabase project (for forks)

Install the Supabase CLI (<https://supabase.com/docs/guides/local-development/cli/getting-started>), then from
`Backend/`:

```bash
supabase login
```

```bash
supabase link --project-ref YOUR_PROJECT_REF
```

```bash
supabase db push
```

```bash
supabase functions deploy generate-adventure --no-verify-jwt
```

```bash
supabase functions deploy tutor --no-verify-jwt
```

`--no-verify-jwt` is required: each function checks the player's token itself (this also works with the new
publishable keys, which the platform's JWT check rejects). Then enable anonymous sign-ins as in 3a and put
your project URL and **publishable** key in `KnowverseConfig.json` (menu **Knowverse → Select Backend
Config**).

### 3c. Switching on Lumi, friends, matches and the dashboard

Projects set up before 24 December 2026 need three more migrations and one more function. From `Backend/`:

```bash
supabase db push
```

```bash
supabase functions deploy tutor --no-verify-jwt
```

```bash
supabase functions deploy generate-adventure --no-verify-jwt
```

- The migrations only add tables, columns and functions. Players keep their XP, coins and progress, and their earlier
  answers appear in the dashboard.
- The tutor uses the AI key that is already stored. Its limits are in
  [LEARNING_TOGETHER.md](LEARNING_TOGETHER.md#5-settings-of-the-tutor).
- Realtime is on by default. In **Realtime → Settings** you can turn off **Allow public access**: the game only uses
  private channels.
- Order: database first, then the functions, then the new version of the game. A new game on an old server shows "not
  available on the server yet" on the new screens; everything else works.

## 4. The AI key (enables "Create my adventure")

The function works with a **Google Gemini** key or an **Anthropic Claude** key. The key is stored **only**
on the Supabase server. It is never in the game, the APK or the repository.

**Main project status:** a Gemini API key (free tier) is stored in Supabase Vault under the name
`gemini_api_key`, and AI adventures work. You only need this section to replace that key or to switch to
Claude.

### Where the function looks for a key

| Provider | Edge Function secret | or Vault secret |
|---|---|---|
| Claude | `ANTHROPIC_API_KEY` | `anthropic_api_key` |
| Gemini | `GEMINI_API_KEY` | `gemini_api_key` |

An Edge Function secret wins over a Vault secret of the same provider. When both providers have a key,
Claude is used, unless `KV_AI_PROVIDER` is set to `gemini`. Keys are re-read every few minutes, so adding
or changing one needs no redeploy. Vault secrets are encrypted. Only the server's service role can read
them, through the function `kv_ai_secret`. Players and anonymous users cannot.

### 4a. Gemini (what the main project uses)

1. Create a key at <https://aistudio.google.com/apikey> (**Create API key**). Gemini keys start with
   `AIza` or `AQ.`.
2. Store it in one of two ways:
   - **Edge Function secret** (simplest): Supabase dashboard → **Edge Functions** → **Secrets**
     (<https://supabase.com/dashboard/project/ccczjrpopdijadzxucic/functions/secrets>) → **Add new
     secret**. Name `GEMINI_API_KEY`, value the key, **Save**.
   - **Vault** (how the current key is stored): dashboard → **SQL Editor**. Replace the stored key with:

     ```sql
     select vault.update_secret((select id from vault.secrets where name = 'gemini_api_key'), 'PASTE_NEW_KEY');
     ```

     For a project that has no stored key yet:

     ```sql
     select vault.create_secret('PASTE_KEY', 'gemini_api_key', 'Gemini API key for generate-adventure');
     ```

The function tries `gemini-3.5-flash-lite` first. When Google answers "busy" or "quota exceeded", it falls
back to `gemini-3.1-flash-lite`, then `gemini-flash-latest`. It goes through that list up to 3 times,
waiting between rounds as long as Google asks. `KV_GEMINI_MODELS` changes the list (comma-separated, in
order).

About the free tier:

- Google limits requests per minute and per day for each model. When the daily quota is used up, players
  see "The AI service's daily free quota is used up. Please try again tomorrow." The quota resets once a
  day. A failed attempt does not use up the player's own daily limit.
- On the free tier, Google may use requests and answers to improve its products. Turn on billing for the
  key's Google Cloud project to get the paid terms and higher limits. Requests contain only the subject,
  levels, language and the player's optional notes.
- In testing, a 2-level adventure was created on the live project in about a minute.

### 4b. Claude (optional)

1. Go to <https://platform.claude.com>, sign in and add credit under **Billing**. API usage is
   pay-as-you-go and separate from a claude.ai subscription.
2. **API Keys → Create Key**. A Claude API key always starts with **`sk-ant-`**.
3. Add it as the Edge Function secret `ANTHROPIC_API_KEY` (same Secrets page as above), or run:

   ```bash
   supabase secrets set ANTHROPIC_API_KEY=sk-ant-... --project-ref ccczjrpopdijadzxucic
   ```

Once a Claude key exists it takes over from Gemini (unless `KV_AI_PROVIDER=gemini`).

Do **not** use *Project Settings → API Keys → New secret key* for either provider. That page creates
Supabase keys; it is not a place to store other services' keys.

If no key is found or the provider rejects it, the game shows "The server's AI key is not configured yet"
(or "is missing or invalid"). The failed attempt does **not** use up the player's daily limit.

### Optional function settings (same Secrets page)

| Name | Default | Meaning |
|---|---|---|
| `KV_DAILY_GENERATION_LIMIT` | `5` | Adventures one player may create per 24 hours |
| `KV_AI_PROVIDER` | automatic | `gemini` or `claude` to force one provider when both have a key |
| `KV_GEMINI_MODELS` | see 4a | Gemini models to try, in order, comma-separated |
| `KV_CLAUDE_EFFORT` | `medium` | Claude only: `low` is faster and cheaper, `high` is more thorough |
| `KV_FUNCTION_BUDGET_MS` | `135000` | Time budget per call; the free plan stops a call at 150 s |

**Cost:** Gemini on the free tier costs nothing within Google's quota. With Claude (estimate, not measured),
a 5-level adventure with 2 missions per level makes about 16 AI calls and costs roughly US$1-1.50 with
Claude Opus 5.5 at medium effort. Check real usage in the Claude Console after your first adventures.

## 5. Build the Android APK

1. Menu **Knowverse → Build Android APK**. It runs the setup check, switches the platform to Android and
   writes `Builds/Android/Knowverse.apk`, then opens the folder.
   **Knowverse → Build Android APK (Development)** builds a debuggable version with the developer options
   (including the offline mock generator).
2. Install on the phone:
   - copy the APK to the phone and open it (allow "install unknown apps"), or
   - with USB debugging on: `adb install -r Builds/Android/Knowverse.apk`, or
   - use Unity's **File → Build Profiles → Android → Build And Run** with the phone connected.

Command-line build (CI):

```bash
Unity -batchmode -quit -projectPath . -executeMethod Knowverse.EditorTools.KnowverseBuild.BuildAndroidCli -apkPath Builds/Android/Knowverse.apk
```

Requirements: a 64-bit (ARM64) Android phone that Unity 6 supports. The build is ARM64-only to keep the APK small.

## Troubleshooting

| Symptom | Fix |
|---|---|
| "Android Build Support is not installed" | Add the Android modules in Unity Hub (step 1) and restart Unity |
| Pink/magenta objects | Run **Knowverse → Setup Project** (assigns the URP pipeline); restart Unity |
| Keyboard does nothing in Play mode | The setup changed the input backend: restart Unity |
| "Guest accounts are disabled" | Enable anonymous sign-ins (step 3a) |
| "The server's AI key is not configured yet" / "missing or invalid" | Store a key (step 4). Gemini: check it was copied completely. Claude: check it starts with `sk-ant-` and the account has credit |
| "The AI service is busy" / "daily free quota is used up" | Gemini free-tier limits: wait a minute, or until tomorrow for the daily quota. Turn on billing in Google Cloud for higher limits |
| "You've reached today's adventure creation limit" | Wait 24 h or raise `KV_DAILY_GENERATION_LIMIT` |
| Generation fails repeatedly | Dashboard → Edge Functions → generate-adventure → **Logs** shows the reason |
| "This feature is not available on the server yet" | Apply the new migrations and deploy `tutor` (step 3c) |
| Lumi says the daily limit is reached | Wait, or raise `KV_TUTOR_DAILY_LIMIT` / `KV_TUTOR_GLOBAL_DAILY_LIMIT` |
| Arabic shows as boxes | The device has no Arabic system font: add one (see ARCHITECTURE.md → Text and Arabic) |
