using System;
using Knowverse.Core.Progression;

namespace Knowverse
{
    /// <summary>Global, decoupled notifications between gameplay systems and UI.</summary>
    public static class GameEvents
    {
        /// <summary>XP, coins, level, streak or achievements changed.</summary>
        public static event Action ProfileChanged;
        /// <summary>Mission progress changed (markers, tracker, map, barriers must refresh).</summary>
        public static event Action ProgressChanged;
        public static event Action<int> LevelUp;
        public static event Action<AchievementDef> AchievementUnlocked;
        public static event Action<int> RegionUnlocked;
        public static event Action<int> RegionEntered;
        public static event Action<string, ToastKind> Toast;
        public static event Action AuthChanged;

        public static void RaiseProfileChanged() => ProfileChanged?.Invoke();
        public static void RaiseProgressChanged() => ProgressChanged?.Invoke();
        public static void RaiseLevelUp(int level) => LevelUp?.Invoke(level);
        public static void RaiseAchievement(AchievementDef def) => AchievementUnlocked?.Invoke(def);
        public static void RaiseRegionUnlocked(int region) => RegionUnlocked?.Invoke(region);
        public static void RaiseRegionEntered(int region) => RegionEntered?.Invoke(region);
        public static void RaiseToast(string message, ToastKind kind = ToastKind.Info) => Toast?.Invoke(message, kind);
        public static void RaiseAuthChanged() => AuthChanged?.Invoke();
    }

    public enum ToastKind { Info, Success, Warning, Error, Reward }
}
