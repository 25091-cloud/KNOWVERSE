using System;
using System.Collections;
using System.Threading.Tasks;
using Knowverse.AI;
using Knowverse.Audio;
using Knowverse.Backend;
using Knowverse.Cameras;
using Knowverse.Core.Data;
using Knowverse.Core.Progression;
using Knowverse.Core.Quests;
using Knowverse.Core.World;
using Knowverse.Data;
using Knowverse.Player;
using Knowverse.Quests;
using Knowverse.Settings;
using Knowverse.UI;
using Knowverse.World;
using UnityEngine;

namespace Knowverse
{
    public enum GameState { Boot, Menu, Playing, Dialogue, Quiz, Paused }

    /// <summary>
    /// Composition root and state machine. Created automatically by GameBootstrap in any scene, so the project runs
    /// from an empty scene: it builds services, the procedural world, the player, cameras and the UI.
    /// </summary>
    public sealed class Game : MonoBehaviour
    {
        public static Game Instance { get; private set; }

        public KnowverseConfig Config { get; private set; }
        public SaveSystem SaveSystem { get; private set; }
        public PlayerSave Save => SaveSystem.Data;
        public AdventureLibrary Library { get; private set; }
        public SupabaseClient Supabase { get; private set; }
        public AuthService Auth { get; private set; }
        public CloudSync Sync { get; private set; }
        public AdventureGenerator Generator { get; private set; }

        public WorldRuntime World { get; private set; }
        public PlayerController Player { get; private set; }
        public CameraDirector Cameras { get; private set; }
        public QuestDirector Quests { get; private set; }
        public UIRoot UI { get; private set; }

        public GameState State { get; private set; } = GameState.Boot;
        public Adventure ActiveAdventure { get; private set; }
        public AdventureProgress Progress { get; private set; }
        public int CurrentRegion { get; private set; }

        private const string PositionKey = "kv_last_position";
        private float _regionTimer;

        public static void Ensure()
        {
            if (Instance != null) return;
            var go = new GameObject("Knowverse");
            DontDestroyOnLoad(go);
            go.AddComponent<Game>();
        }

        private void Awake()
        {
            if (Instance != null && Instance != this) { Destroy(gameObject); return; }
            Instance = this;
        }

        private void Start() => StartCoroutine(Boot());

        private IEnumerator Boot()
        {
            Config = KnowverseConfig.Load();
            SaveSystem = new SaveSystem();
            SaveSystem.Load();
            LearningRules.EnsureToday(Save, DateTime.UtcNow);
            Library = new AdventureLibrary();

            PlayerInputHub.Create(transform);
            AudioManager.Create(transform);
            ApplySettings();
            MaterialLibrary.Init();
            Cameras = CameraDirector.Create(transform);
            UI = UIRoot.Create(transform);
            UI.ShowSplash();
            yield return null;

            Supabase = new SupabaseClient(Config);
            Auth = new AuthService(Supabase);
            Sync = new CloudSync(Supabase, Auth, () => Save, Library, OnSyncChanged);
            Generator = new AdventureGenerator(Supabase, Auth, Config.GenerateFunction, Config.GenerationConcurrency);
            var restore = Supabase.Configured ? Auth.RestoreAsync() : Task.CompletedTask;

            var worldGo = new GameObject("World");
            worldGo.transform.SetParent(transform, false);
            World = worldGo.AddComponent<WorldRuntime>();
            yield return World.Build((p, label) => UI.SetSplashProgress(p * 0.92f, label));
            if (!World.IsReady)
            {
                UI.ShowFatal("The world could not be created:\n" + World.Error);
                yield break;
            }

            Quests = new GameObject("Quests").AddComponent<QuestDirector>();
            Quests.transform.SetParent(transform, false);
            Quests.Build(World, World.transform);

            Player = PlayerController.Create(string.IsNullOrEmpty(Save.CharacterId) ? "aria" : Save.CharacterId, World.SpawnPoint, World.Model.SpawnYaw);
            Player.transform.SetParent(transform, true);
            Player.SetCamera(Cameras.transform);
            Player.InputEnabled = false;
            RestorePosition();
            Cameras.SetTarget(Player.transform);
            AudioManager.Instance.SetListenerTarget(Player.transform);

            SetActiveAdventure(string.IsNullOrEmpty(Save.ActiveAdventureId) ? AdventureLibrary.StarterId : Save.ActiveAdventureId, false);
            UI.SetSplashProgress(0.96f, "Connecting…");
            float waited = 0;
            while (!restore.IsCompleted && waited < 6f) { waited += Time.unscaledDeltaTime; yield return null; }
            UI.SetSplashProgress(1f, "Welcome!");
            yield return new WaitForSecondsRealtime(0.35f);

            Sync.Request();
            if (Supabase.Configured && !Auth.SignedIn && !PlayerPrefs.HasKey("kv_offline_ok")) UI.ShowAuth(true);
            else ContinueAfterAuth();
        }

        /// <summary>After sign-in (or choosing offline): character creation for new players, then the main menu.</summary>
        public void ContinueAfterAuth()
        {
            if (string.IsNullOrEmpty(Save.CharacterId) || string.IsNullOrEmpty(Save.Username)) UI.ShowCharacterSelect(true);
            else ShowMainMenu();
        }

        public void ApplySettings()
        {
            var s = Save.Settings;
            QualityManager.Apply(s);
            AudioManager.Instance?.SetVolumes(s.MusicVolume, s.SfxVolume);
            var input = PlayerInputHub.Instance;
            if (input != null) { input.Sensitivity = s.CameraSensitivity; input.InvertY = s.InvertY; }
        }

        // ------------------------------------------------------------------ state
        public void SetState(GameState state)
        {
            State = state;
            if (Player != null) Player.InputEnabled = state == GameState.Playing;
            if (state != GameState.Playing) PlayerInputHub.Instance?.ResetVirtual();
        }

        public void ShowMainMenu()
        {
            SetState(GameState.Menu);
            Cameras.ShowMenu(new Vector3(0, World.HeightAt(0, 0), 0));
            UI.ShowMainMenu();
        }

        public void EnterWorld()
        {
            SetState(GameState.Playing);
            Cameras.SetTarget(Player.transform);
            Cameras.ResetBehindTarget();
            Cameras.ShowGameplay();
            UI.ShowHud();
            var obj = Progress?.NextObjective();
            if (obj != null) GameEvents.RaiseToast("Objective: " + obj.Title, ToastKind.Info);
        }

        public void ResumeGameplay()
        {
            SetState(GameState.Playing);
            Cameras.ShowGameplay();
            UI.ShowHud();
        }

        public void Pause()
        {
            if (State != GameState.Playing) return;
            SetState(GameState.Paused);
            UI.ShowPause();
        }

        // ------------------------------------------------------------------ adventures
        public void SetActiveAdventure(string id, bool announce = true)
        {
            var adv = Library.Get(id) ?? Library.Starter;
            ActiveAdventure = adv;
            Save.ActiveAdventureId = adv.Id;
            SaveSystem.MarkDirty();
            RecomputeProgress();
            Quests.Assign(Progress);
            World.Barriers.Refresh(Progress, false);
            // Never leave the player stranded inside a region that is sealed for this adventure.
            if (Player != null)
            {
                var p = Player.transform.position;
                int region = WorldLayout.RegionAt(p.x, p.z);
                if (region > 0 && !Progress.IsRegionUnlocked(region)) Player.Teleport(World.SpawnPoint, World.Model.SpawnYaw);
            }
            GameEvents.RaiseProgressChanged();
            if (announce) GameEvents.RaiseToast("Active adventure: " + adv.Title, ToastKind.Info);
        }

        public void RecomputeProgress()
        {
            Progress = ActiveAdventure == null ? null
                : new AdventureProgress(ActiveAdventure, Save.ProgressFor(ActiveAdventure.Id), WorldLayout.RegionCount);
        }

        /// <summary>Stores a freshly generated adventure locally (the server already stored it) and counts it.</summary>
        public void RegisterGeneratedAdventure(Adventure adv)
        {
            Library.Store(adv);
            Save.AdventuresCreated++;
            var unlocked = AchievementCatalog.Evaluate(new AchievementContext
            {
                Save = Save, RegionsUnlocked = Progress?.UnlockedRegionCount ?? 1, TotalRegions = WorldLayout.RegionCount,
            }, DateTime.UtcNow);
            SaveSystem.MarkDirty();
            foreach (var a in unlocked) GameEvents.RaiseAchievement(a);
            GameEvents.RaiseProfileChanged();
        }

        public void DeleteAdventure(string id)
        {
            if (id == AdventureLibrary.StarterId) return;
            Library.Delete(id);
            if (Save.ActiveAdventureId == id) SetActiveAdventure(AdventureLibrary.StarterId, false);
        }

        /// <summary>Applies everything that follows a finished mission: save, unlocks, notifications, sync.</summary>
        public void AfterMission(MissionOutcome outcome)
        {
            SaveSystem.MarkDirty();
            SaveSystem.SaveNow();
            RecomputeProgress();
            Quests.Refresh(Progress);
            World.Barriers.Refresh(Progress, true);
            GameEvents.RaiseProfileChanged();
            GameEvents.RaiseProgressChanged();
            if (outcome.LeveledUp) GameEvents.RaiseLevelUp(outcome.LevelAfter);
            foreach (var r in outcome.RegionsUnlocked) GameEvents.RaiseRegionUnlocked(r);
            foreach (var a in outcome.NewAchievements) GameEvents.RaiseAchievement(a);
            Sync.Request();
        }

        public void OnRewardClaimed()
        {
            SaveSystem.MarkDirty();
            var unlocked = AchievementCatalog.Evaluate(new AchievementContext
            {
                Save = Save, RegionsUnlocked = Progress?.UnlockedRegionCount ?? 1, TotalRegions = WorldLayout.RegionCount,
            }, DateTime.UtcNow);
            foreach (var a in unlocked) GameEvents.RaiseAchievement(a);
            GameEvents.RaiseProfileChanged();
            Sync.Request();
        }

        public bool ClaimDailyChallenge()
        {
            int before = Save.PlayerLevel;
            if (!MissionCompletion.TryClaimDaily(Save, DateTime.UtcNow, out var challenge)) return false;
            AudioManager.Instance?.PlayUi(Sfx.Reward);
            GameEvents.RaiseToast($"Daily challenge complete! +{challenge.RewardXp} XP, +{challenge.RewardCoins} coins", ToastKind.Reward);
            if (Save.PlayerLevel > before) GameEvents.RaiseLevelUp(Save.PlayerLevel);
            OnRewardClaimed();
            return true;
        }

        public void ChangeHero(string heroId, string username)
        {
            Save.CharacterId = heroId;
            if (!string.IsNullOrWhiteSpace(username)) Save.Username = username.Trim();
            Player.SetHero(heroId);
            SaveSystem.MarkDirty();
            Sync.MarkProfileDirty();
            Sync.Request();
            GameEvents.RaiseProfileChanged();
        }

        public void ResetProgress()
        {
            SaveSystem.ResetProgress(true);
            SetActiveAdventure(AdventureLibrary.StarterId, false);
            Player.SetHero("aria");
            Player.Teleport(World.SpawnPoint, World.Model.SpawnYaw);
            PlayerPrefs.DeleteKey(PositionKey);
            GameEvents.RaiseProfileChanged();
            UI.ShowCharacterSelect(true);
        }

        private void OnSyncChanged()
        {
            SaveSystem.MarkDirty();
            RecomputeProgress();
            Quests.Refresh(Progress);
            World.Barriers.Refresh(Progress, false);
            GameEvents.RaiseProfileChanged();
            GameEvents.RaiseProgressChanged();
        }

        // ------------------------------------------------------------------ loop
        private void Update()
        {
            SaveSystem?.Tick();
            if (State == GameState.Boot || UI == null) return;
            var input = PlayerInputHub.Instance;
            if (input != null)
            {
                if (input.BackPressed || input.PausePressed) UI.HandleBack();
                else if (input.MapPressed && State == GameState.Playing) UI.ShowMap();
            }

            _regionTimer -= Time.deltaTime;
            if (_regionTimer <= 0 && Player != null && State == GameState.Playing)
            {
                _regionTimer = 0.3f;
                var p = Player.transform.position;
                int region = WorldLayout.RegionAt(p.x, p.z);
                if (region != CurrentRegion)
                {
                    CurrentRegion = region;
                    if (region >= 0) GameEvents.RaiseRegionEntered(region);
                }
            }
        }

        private void RestorePosition()
        {
            var raw = PlayerPrefs.GetString(PositionKey, "");
            var parts = raw.Split(',');
            if (parts.Length != 4) return;
            if (!float.TryParse(parts[0], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out float x) ||
                !float.TryParse(parts[1], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out float y) ||
                !float.TryParse(parts[2], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out float z) ||
                !float.TryParse(parts[3], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out float yaw)) return;
            if (Mathf.Abs(x) > WorldLayout.HalfSize - 10 || Mathf.Abs(z) > WorldLayout.HalfSize - 10) return;
            float ground = World.HeightAt(x, z);
            Player.Teleport(new Vector3(x, Mathf.Max(y, ground) + 0.2f, z), yaw);
        }

        private void StorePosition()
        {
            if (Player == null) return;
            var p = Player.transform.position;
            PlayerPrefs.SetString(PositionKey, string.Format(System.Globalization.CultureInfo.InvariantCulture, "{0},{1},{2},{3}",
                p.x, p.y, p.z, Player.transform.eulerAngles.y));
            PlayerPrefs.Save();
        }

        private void OnApplicationPause(bool paused)
        {
            if (!paused) return;
            StorePosition();
            SaveSystem?.SaveNow();
            if (State == GameState.Playing) Pause();
        }

        private void OnApplicationQuit()
        {
            StorePosition();
            SaveSystem?.SaveNow();
        }
    }
}
