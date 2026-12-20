using System;
using System.Collections.Generic;
using System.Globalization;

namespace Knowverse.Core.Progression
{
    public enum DailyChallengeType { CompleteMissions = 0, CorrectAnswers = 1, PerfectMission = 2 }

    public struct DailyChallenge
    {
        public string Day;
        public DailyChallengeType Type;
        public int Target;
        public int RewardXp;
        public int RewardCoins;
        public string RewardKey => "daily:" + Day;

        public string Title
        {
            get
            {
                switch (Type)
                {
                    case DailyChallengeType.CompleteMissions: return $"Complete {Target} missions today";
                    case DailyChallengeType.CorrectAnswers: return $"Answer {Target} questions correctly today";
                    default: return "Score a perfect mission today";
                }
            }
        }

        public int CurrentValue(DailyStats stats)
        {
            if (stats == null || stats.Day != Day) return 0;
            switch (Type)
            {
                case DailyChallengeType.CompleteMissions: return stats.MissionsCompleted;
                case DailyChallengeType.CorrectAnswers: return stats.CorrectAnswers;
                default: return stats.PerfectMissions;
            }
        }
    }

    /// <summary>Daily challenges and learning streaks. Days are UTC so client and server always agree.</summary>
    public static class LearningRules
    {
        public static readonly DateTime Epoch = new DateTime(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc);

        public static string DayKey(DateTime utc) => utc.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

        /// <summary>Same formula as SQL kv_daily_challenge(day).</summary>
        public static DailyChallenge ChallengeFor(DateTime utcDate)
        {
            int dayNumber = (int)(utcDate.Date - Epoch).TotalDays;
            var type = (DailyChallengeType)(((dayNumber % 3) + 3) % 3);
            int target = type == DailyChallengeType.CompleteMissions ? 2 : type == DailyChallengeType.CorrectAnswers ? 12 : 1;
            return new DailyChallenge { Day = DayKey(utcDate), Type = type, Target = target, RewardXp = 30, RewardCoins = 50 };
        }

        /// <summary>Updates streak counters for a learning activity (a completed mission) on <paramref name="todayUtc"/>.</summary>
        public static void RegisterLearningDay(PlayerSave save, DateTime todayUtc)
        {
            string today = DayKey(todayUtc);
            if (save.LastLearningDay == today) return;
            string yesterday = DayKey(todayUtc.Date.AddDays(-1));
            save.CurrentStreak = save.LastLearningDay == yesterday ? save.CurrentStreak + 1 : 1;
            save.BestStreak = Math.Max(save.BestStreak, save.CurrentStreak);
            save.LastLearningDay = today;
        }

        /// <summary>Streak shown to the player: drops to 0 once a full day was missed.</summary>
        public static int VisibleStreak(PlayerSave save, DateTime todayUtc)
        {
            if (string.IsNullOrEmpty(save.LastLearningDay)) return 0;
            string today = DayKey(todayUtc), yesterday = DayKey(todayUtc.Date.AddDays(-1));
            return save.LastLearningDay == today || save.LastLearningDay == yesterday ? save.CurrentStreak : 0;
        }

        public static void EnsureToday(PlayerSave save, DateTime todayUtc)
        {
            string today = DayKey(todayUtc);
            if (save.Today == null || save.Today.Day != today) save.Today = new DailyStats { Day = today };
        }
    }

    public sealed class AchievementDef
    {
        public string Id;
        public string Title;
        public string Description;
        public Func<AchievementContext, bool> Condition;
    }

    public sealed class AchievementContext
    {
        public PlayerSave Save;
        public int RegionsUnlocked;
        public int TotalRegions;
        public bool LastMissionPerfect;
        public bool LastMissionWasFinal;
    }

    public static class AchievementCatalog
    {
        public static readonly List<AchievementDef> All = new List<AchievementDef>
        {
            Def("first_steps", "First Steps", "Complete your first mission.", c => c.Save.CompletedMissionCount >= 1),
            Def("perfect_score", "Flawless Mind", "Answer every question of a mission correctly.", c => c.LastMissionPerfect),
            Def("challenge_champion", "Guardian's Respect", "Pass a level's final challenge.", c => c.LastMissionWasFinal),
            Def("scholar_10", "Dedicated Scholar", "Complete 10 missions.", c => c.Save.CompletedMissionCount >= 10),
            Def("scholar_50", "Grand Scholar", "Complete 50 missions.", c => c.Save.CompletedMissionCount >= 50),
            Def("quiz_master_100", "Quiz Master", "Answer 100 questions correctly.", c => c.Save.TotalCorrectAnswers >= 100),
            Def("level_5", "Rising Star", "Reach player level 5.", c => c.Save.PlayerLevel >= 5),
            Def("level_10", "Seasoned Hero", "Reach player level 10.", c => c.Save.PlayerLevel >= 10),
            Def("adventurer", "Adventure Complete", "Finish an entire adventure.", c => c.Save.CompletedAdventures.Count >= 1),
            Def("creator", "World Creator", "Create your first AI adventure.", c => c.Save.AdventuresCreated >= 1),
            Def("streak_3", "On Fire", "Learn 3 days in a row.", c => c.Save.BestStreak >= 3),
            Def("streak_7", "Unstoppable", "Learn 7 days in a row.", c => c.Save.BestStreak >= 7),
            Def("explorer", "Realm Explorer", "Unlock every region of the world.", c => c.TotalRegions > 0 && c.RegionsUnlocked >= c.TotalRegions),
            Def("coin_collector", "Treasure Keeper", "Hold 500 coins.", c => c.Save.Coins >= 500),
            Def("daily_devotee", "Daily Devotee", "Complete 5 daily challenges.", c => c.Save.DailyChallengesCompleted >= 5),
        };

        private static AchievementDef Def(string id, string title, string desc, Func<AchievementContext, bool> cond) =>
            new AchievementDef { Id = id, Title = title, Description = desc, Condition = cond };

        public static AchievementDef Find(string id) => All.Find(a => a.Id == id);

        /// <summary>Unlocks newly satisfied achievements and returns them.</summary>
        public static List<AchievementDef> Evaluate(AchievementContext ctx, DateTime nowUtc)
        {
            var unlocked = new List<AchievementDef>();
            foreach (var def in All)
            {
                if (ctx.Save.Achievements.ContainsKey(def.Id)) continue;
                if (!def.Condition(ctx)) continue;
                ctx.Save.Achievements[def.Id] = nowUtc.ToString("o", CultureInfo.InvariantCulture);
                ctx.Save.PendingAchievements.Add(def.Id);
                unlocked.Add(def);
            }
            return unlocked;
        }
    }
}
