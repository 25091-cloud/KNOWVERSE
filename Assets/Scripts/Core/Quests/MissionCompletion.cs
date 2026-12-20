using System;
using System.Collections.Generic;
using System.Globalization;
using Knowverse.Core.Data;
using Knowverse.Core.Progression;

namespace Knowverse.Core.Quests
{
    public sealed class MissionOutcome
    {
        public MissionReward Attempt;       // what this attempt scored
        public MissionReward Awarded;       // what was actually added (improvement only)
        public bool FirstPass;
        public int LevelBefore;
        public int LevelAfter;
        public bool LevelCompleted;
        public bool AdventureCompleted;
        public List<int> RegionsUnlocked = new List<int>();
        public List<AchievementDef> NewAchievements = new List<AchievementDef>();
        public bool DailyChallengeNowComplete;
        public bool LeveledUp => LevelAfter > LevelBefore;
    }

    /// <summary>Applies a finished QuestSession to the save: rewards, records, streaks, unlocks and achievements.</summary>
    public static class MissionCompletion
    {
        public static MissionOutcome Apply(PlayerSave save, Adventure adventure, QuestSession session, int regionCount, DateTime nowUtc)
        {
            if (session.State != QuestSessionState.Completed) throw new InvalidOperationException("Session not finished");
            var mission = session.Mission;
            var records = save.ProgressFor(adventure.Id);
            var before = new AdventureProgress(adventure, CopyRecords(records), regionCount);
            int levelIndex = before.LevelIndexOf(mission);
            bool levelWasComplete = levelIndex >= 0 && before.IsLevelComplete(adventure.Levels[levelIndex]);
            var regionsBefore = new bool[regionCount];
            for (int r = 0; r < regionCount; r++) regionsBefore[r] = before.IsRegionUnlocked(r);

            records.TryGetValue(mission.Key, out var rec);
            if (rec == null) { rec = new MissionRecord(); records[mission.Key] = rec; }

            var outcome = new MissionOutcome { LevelBefore = save.PlayerLevel };
            outcome.Attempt = session.AttemptReward();
            outcome.Awarded = ProgressionRules.Delta(outcome.Attempt, rec.BestXp, rec.BestCoins);
            outcome.FirstPass = outcome.Attempt.Passed && !rec.Passed;

            rec.Attempts++;
            rec.Total = outcome.Attempt.Total;
            rec.BestCorrect = Math.Max(rec.BestCorrect, outcome.Attempt.Correct);
            rec.BestXp = Math.Max(rec.BestXp, outcome.Attempt.Xp);
            rec.BestCoins = Math.Max(rec.BestCoins, outcome.Attempt.Coins);
            rec.Passed |= outcome.Attempt.Passed;
            rec.LastPlayedUtc = nowUtc.ToString("o", CultureInfo.InvariantCulture);

            save.TotalXp += outcome.Awarded.Xp;
            save.Coins += outcome.Awarded.Coins;
            save.TotalCorrectAnswers += outcome.Attempt.Correct;

            LearningRules.EnsureToday(save, nowUtc);
            save.Today.CorrectAnswers += outcome.Attempt.Correct;
            if (outcome.Attempt.Passed)
            {
                save.Today.MissionsCompleted++;
                LearningRules.RegisterLearningDay(save, nowUtc);
            }
            if (outcome.Attempt.Perfect) save.Today.PerfectMissions++;

            var after = new AdventureProgress(adventure, records, regionCount);
            outcome.LevelCompleted = !levelWasComplete && levelIndex >= 0 && after.IsLevelComplete(adventure.Levels[levelIndex]);
            for (int r = 0; r < regionCount; r++)
                if (!regionsBefore[r] && after.IsRegionUnlocked(r)) outcome.RegionsUnlocked.Add(r);
            if (after.IsAdventureComplete && !save.CompletedAdventures.Contains(adventure.Id))
            {
                save.CompletedAdventures.Add(adventure.Id);
                outcome.AdventureCompleted = true;
            }

            var daily = LearningRules.ChallengeFor(nowUtc);
            outcome.DailyChallengeNowComplete = daily.CurrentValue(save.Today) >= daily.Target && !save.ClaimedRewards.Contains(daily.RewardKey);

            save.PendingSubmissions.Add(new PendingSubmission
            {
                Id = Guid.NewGuid().ToString("N"),
                AdventureId = adventure.Id,
                MissionKey = mission.Key,
                Answers = session.OriginalAnswers(),
                CreatedAtUtc = nowUtc.ToString("o", CultureInfo.InvariantCulture),
            });

            outcome.LevelAfter = save.PlayerLevel;
            outcome.NewAchievements = AchievementCatalog.Evaluate(new AchievementContext
            {
                Save = save,
                RegionsUnlocked = after.UnlockedRegionCount,
                TotalRegions = regionCount,
                LastMissionPerfect = outcome.Attempt.Perfect,
                LastMissionWasFinal = mission.IsFinalChallenge && outcome.Attempt.Passed,
            }, nowUtc);
            return outcome;
        }

        /// <summary>Claims today's daily challenge reward locally (the server re-verifies it on sync).</summary>
        public static bool TryClaimDaily(PlayerSave save, DateTime nowUtc, out DailyChallenge challenge)
        {
            challenge = LearningRules.ChallengeFor(nowUtc);
            LearningRules.EnsureToday(save, nowUtc);
            if (save.ClaimedRewards.Contains(challenge.RewardKey)) return false;
            if (challenge.CurrentValue(save.Today) < challenge.Target) return false;
            save.ClaimedRewards.Add(challenge.RewardKey);
            save.PendingRewardClaims.Add(challenge.RewardKey);
            save.TotalXp += challenge.RewardXp;
            save.Coins += challenge.RewardCoins;
            save.DailyChallengesCompleted++;
            return true;
        }

        public const int ChestCoins = 20;

        public static bool TryOpenChest(PlayerSave save, string chestId)
        {
            string key = "chest:" + chestId;
            if (save.ClaimedRewards.Contains(key)) return false;
            save.ClaimedRewards.Add(key);
            save.PendingRewardClaims.Add(key);
            save.Coins += ChestCoins;
            return true;
        }

        private static Dictionary<string, MissionRecord> CopyRecords(Dictionary<string, MissionRecord> src)
        {
            var d = new Dictionary<string, MissionRecord>();
            foreach (var kv in src)
                d[kv.Key] = new MissionRecord { Passed = kv.Value.Passed, BestCorrect = kv.Value.BestCorrect, Total = kv.Value.Total, BestXp = kv.Value.BestXp, BestCoins = kv.Value.BestCoins, Attempts = kv.Value.Attempts };
            return d;
        }
    }
}
