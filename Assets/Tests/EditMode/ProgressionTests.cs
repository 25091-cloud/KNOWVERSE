using System;
using System.Collections.Generic;
using System.Linq;
using Knowverse.Core.Progression;
using Knowverse.Core.Quests;
using NUnit.Framework;

namespace Knowverse.Tests
{
    public class ProgressionRuleTests
    {
        [Test]
        public void LevelCurve()
        {
            Assert.AreEqual(0, ProgressionRules.CumulativeXpForLevel(1));
            Assert.AreEqual(100, ProgressionRules.CumulativeXpForLevel(2));
            Assert.AreEqual(250, ProgressionRules.CumulativeXpForLevel(3));
            Assert.AreEqual(1, ProgressionRules.LevelFromXp(99));
            Assert.AreEqual(2, ProgressionRules.LevelFromXp(100));
            Assert.AreEqual(3, ProgressionRules.LevelFromXp(250));
            for (int l = 1; l < 60; l++)
                Assert.AreEqual(ProgressionRules.CumulativeXpForLevel(l + 1) - ProgressionRules.CumulativeXpForLevel(l), ProgressionRules.XpToNextLevel(l));
            Assert.AreEqual(ProgressionRules.MaxPlayerLevel, ProgressionRules.LevelFromXp(long.MaxValue / 4));
        }

        [TestCase(3, 5, false, true)]
        [TestCase(2, 5, false, false)]
        [TestCase(3, 5, true, false)]
        [TestCase(4, 5, true, true)]
        [TestCase(7, 10, true, true)]
        [TestCase(0, 0, false, false)]
        public void PassThresholds(int correct, int total, bool final, bool expected)
        {
            Assert.AreEqual(expected, ProgressionRules.IsPassed(correct, total, final));
        }

        [Test]
        public void AttemptRewardAndReplayDelta()
        {
            var xp = new List<int> { 10, 20, 30, 20, 20 };
            var all = new List<bool> { true, true, true, true, true };
            var r = ProgressionRules.AttemptReward(xp, all, false);
            Assert.AreEqual(100 + 20, r.Xp);         // perfect bonus 20%
            Assert.AreEqual(25 + 10 + 15, r.Coins);
            Assert.IsTrue(r.Perfect && r.Passed);

            var some = new List<bool> { true, false, true, true, false };
            var r2 = ProgressionRules.AttemptReward(xp, some, true);
            Assert.AreEqual(90, r2.Xp);              // 60 * 1.5, no perfect bonus
            Assert.IsFalse(r2.Passed);               // 3/5 < 70% for finals

            var delta = ProgressionRules.Delta(r, r.Xp, r.Coins);
            Assert.AreEqual(0, delta.Xp);
            Assert.AreEqual(0, delta.Coins);
        }

        [Test]
        public void DailyChallengeIsDeterministicAndCycles()
        {
            var d = new DateTime(2026, 12, 20, 15, 0, 0, DateTimeKind.Utc);
            var a = LearningRules.ChallengeFor(d);
            Assert.AreEqual("2026-12-20", a.Day);
            Assert.AreEqual("daily:2026-12-20", a.RewardKey);
            var types = Enumerable.Range(0, 3).Select(i => LearningRules.ChallengeFor(d.AddDays(i)).Type).Distinct().Count();
            Assert.AreEqual(3, types);
            Assert.AreEqual(a.Type, LearningRules.ChallengeFor(d.AddDays(3)).Type);
        }

        [Test]
        public void StreakTracking()
        {
            var save = new PlayerSave();
            var day = new DateTime(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc);
            LearningRules.RegisterLearningDay(save, day);
            LearningRules.RegisterLearningDay(save, day.AddHours(5));
            LearningRules.RegisterLearningDay(save, day.AddDays(1));
            LearningRules.RegisterLearningDay(save, day.AddDays(2));
            Assert.AreEqual(3, save.CurrentStreak);
            Assert.AreEqual(3, LearningRules.VisibleStreak(save, day.AddDays(3)));
            Assert.AreEqual(0, LearningRules.VisibleStreak(save, day.AddDays(4)));
            LearningRules.RegisterLearningDay(save, day.AddDays(5));
            Assert.AreEqual(1, save.CurrentStreak);
            Assert.AreEqual(3, save.BestStreak);
        }

        [Test]
        public void SaveRoundTrip()
        {
            var save = new PlayerSave { Username = "Ana", CharacterId = "zara", TotalXp = 1234, Coins = 77, CurrentStreak = 2, ActiveAdventureId = "x" };
            save.ProgressFor("x")["L1-M1"] = new MissionRecord { Passed = true, BestXp = 40, BestCorrect = 4, Total = 5, Attempts = 2 };
            save.Achievements["first_steps"] = "2026-12-20T00:00:00Z";
            save.PendingSubmissions.Add(new PendingSubmission { Id = "p1", AdventureId = "x", MissionKey = "L1-M1", Answers = new List<int> { 0, 2, -1 } });
            save.Settings.Quality = 2; save.Settings.InvertY = true;
            var back = PlayerSave.FromJson(save.ToJson());
            Assert.AreEqual("Ana", back.Username);
            Assert.AreEqual(1234, back.TotalXp);
            Assert.IsTrue(back.Progress["x"]["L1-M1"].Passed);
            Assert.AreEqual(new List<int> { 0, 2, -1 }, back.PendingSubmissions[0].Answers);
            Assert.IsTrue(back.Settings.InvertY);
            Assert.AreEqual(2, back.Settings.Quality);
            Assert.IsTrue(back.Achievements.ContainsKey("first_steps"));
        }
    }

    public class QuestSessionTests
    {
        [Test]
        public void ShuffledOptionsMapBackToOriginalAnswer()
        {
            var adv = TestData.Build(1, 1, 5);
            var mission = adv.Levels[0].Missions[0];
            var s = new QuestSession(mission, seed: 42);
            s.Start();
            int correct = 0;
            while (s.State == QuestSessionState.AwaitingAnswer)
            {
                var q = s.CurrentQuestion;
                var opts = s.CurrentOptions();
                Assert.AreEqual(4, opts.Count);
                CollectionAssert.AreEquivalent(q.Options, opts);
                int display = opts.IndexOf(q.Options[q.CorrectAnswerIndex]);
                var fb = s.SubmitAnswer(display);
                Assert.IsTrue(fb.IsCorrect);
                Assert.AreEqual(display, fb.CorrectDisplayIndex);
                Assert.AreEqual(q.Explanation, fb.Explanation);
                correct++;
                s.Next();
            }
            Assert.AreEqual(QuestSessionState.Completed, s.State);
            Assert.AreEqual(5, s.CorrectCount);
            var answers = s.OriginalAnswers();
            for (int i = 0; i < 5; i++) Assert.AreEqual(mission.Questions[i].CorrectAnswerIndex, answers[i]);
            Assert.IsTrue(s.AttemptReward().Perfect);
        }

        [Test]
        public void WrongAnswerGivesNoXpButExplains()
        {
            var adv = TestData.Build(1, 1, 3);
            var s = new QuestSession(adv.Levels[0].Missions[0], 7);
            s.Start();
            var q = s.CurrentQuestion;
            var opts = s.CurrentOptions();
            int wrong = Enumerable.Range(0, 4).First(i => opts[i] != q.Options[q.CorrectAnswerIndex]);
            var fb = s.SubmitAnswer(wrong);
            Assert.IsFalse(fb.IsCorrect);
            Assert.AreEqual(0, fb.XpForQuestion);
            Assert.AreEqual(0, s.RunningXp);
            Assert.IsFalse(string.IsNullOrEmpty(fb.Explanation));
            Assert.Throws<InvalidOperationException>(() => s.SubmitAnswer(0));
        }
    }

    public class AdventureProgressTests
    {
        [TestCase(3, new[] { 0, 1, 2 })]
        [TestCase(5, new[] { 0, 1, 2, 3, 4 })]
        [TestCase(10, new[] { 0, 0, 1, 1, 2, 2, 3, 3, 4, 4 })]
        [TestCase(7, new[] { 0, 0, 1, 2, 2, 3, 4 })]
        public void LevelsSpreadAcrossRegions(int levels, int[] expected)
        {
            for (int i = 0; i < levels; i++) Assert.AreEqual(expected[i], AdventureProgress.RegionOfLevel(i, levels, 5), $"level {i}");
        }

        [Test]
        public void UnlocksRequireCompletionNotVisits()
        {
            var adv = TestData.Build(3, 2, 5);
            var records = new Dictionary<string, MissionRecord>();
            var p = new AdventureProgress(adv, records, 5);
            Assert.IsTrue(p.IsRegionUnlocked(0));
            Assert.IsFalse(p.IsRegionUnlocked(1));
            Assert.AreEqual(MissionStatus.Locked, p.StatusOf(adv.Levels[0].FinalChallenge, 0));
            Assert.AreEqual(MissionStatus.Locked, p.StatusOf(adv.Levels[1].Missions[0], 1));

            records["L1-M1"] = new MissionRecord { Passed = true };
            records["L1-M2"] = new MissionRecord { Passed = false, Attempts = 3 };
            Assert.AreEqual(MissionStatus.Locked, p.StatusOf(adv.Levels[0].FinalChallenge, 0));
            records["L1-M2"].Passed = true;
            Assert.AreEqual(MissionStatus.Available, p.StatusOf(adv.Levels[0].FinalChallenge, 0));
            Assert.IsFalse(p.IsRegionUnlocked(1));
            records["L1-FINAL"] = new MissionRecord { Passed = true };
            Assert.IsTrue(p.IsRegionUnlocked(1));
            Assert.AreEqual(MissionStatus.Available, p.StatusOf(adv.Levels[1].Missions[0], 1));
            Assert.IsFalse(p.IsRegionUnlocked(3)); // regions without levels open only when the adventure is done
            Assert.AreEqual(adv.Levels[1].Missions[0], p.NextObjective());
        }

        [Test]
        public void NpcAssignmentCoversEveryMission()
        {
            var adv = TestData.Build(10, 3, 3);
            var p = new AdventureProgress(adv, new Dictionary<string, MissionRecord>(), 5);
            int total = 0;
            for (int r = 0; r < 5; r++)
            {
                var map = p.AssignMissionsToNpcs(r, 4);
                total += map.Values.Sum(l => l.Count);
                Assert.AreEqual(2, p.FinalChallengesInRegion(r).Count);
            }
            Assert.AreEqual(30, total);
        }
    }

    public class MissionCompletionTests
    {
        private static QuestSession Play(Knowverse.Core.Data.Mission m, int correctCount)
        {
            var s = new QuestSession(m, 1);
            s.Start();
            int i = 0;
            while (s.State == QuestSessionState.AwaitingAnswer)
            {
                var q = s.CurrentQuestion; var opts = s.CurrentOptions();
                int right = opts.IndexOf(q.Options[q.CorrectAnswerIndex]);
                s.SubmitAnswer(i < correctCount ? right : (right + 1) % 4);
                s.Next(); i++;
            }
            return s;
        }

        [Test]
        public void AppliesRewardsOnceAndQueuesServerSubmission()
        {
            var adv = TestData.Build(2, 1, 5);
            var save = new PlayerSave();
            var now = new DateTime(2026, 12, 20, 10, 0, 0, DateTimeKind.Utc);
            var o = MissionCompletion.Apply(save, adv, Play(adv.Levels[0].Missions[0], 5), 5, now);
            Assert.IsTrue(o.FirstPass);
            Assert.AreEqual(120, o.Awarded.Xp);
            Assert.AreEqual(120, save.TotalXp);
            Assert.AreEqual(2, o.LevelAfter);
            Assert.IsTrue(o.LeveledUp);
            Assert.AreEqual(1, save.PendingSubmissions.Count);
            Assert.AreEqual(1, save.CurrentStreak);
            Assert.IsTrue(o.NewAchievements.Any(a => a.Id == "first_steps"));
            Assert.IsTrue(o.NewAchievements.Any(a => a.Id == "perfect_score"));

            var replay = MissionCompletion.Apply(save, adv, Play(adv.Levels[0].Missions[0], 5), 5, now.AddMinutes(5));
            Assert.AreEqual(0, replay.Awarded.Xp);
            Assert.AreEqual(120, save.TotalXp);
            Assert.AreEqual(2, save.PendingSubmissions.Count);
        }

        [Test]
        public void FinalChallengeCompletesLevelAndUnlocksRegion()
        {
            var adv = TestData.Build(2, 1, 5);
            var save = new PlayerSave();
            var now = DateTime.UtcNow;
            MissionCompletion.Apply(save, adv, Play(adv.Levels[0].Missions[0], 4), 5, now);
            var fail = MissionCompletion.Apply(save, adv, Play(adv.Levels[0].FinalChallenge, 3), 5, now);
            Assert.IsFalse(fail.LevelCompleted);
            Assert.IsEmpty(fail.RegionsUnlocked);
            var pass = MissionCompletion.Apply(save, adv, Play(adv.Levels[0].FinalChallenge, 4), 5, now);
            Assert.IsTrue(pass.LevelCompleted);
            CollectionAssert.AreEqual(new[] { 1 }, pass.RegionsUnlocked);
            Assert.IsTrue(pass.NewAchievements.Any(a => a.Id == "challenge_champion"));
            Assert.Greater(pass.Awarded.Xp, 0); // improvement over the failed attempt is still rewarded
        }

        [Test]
        public void DailyChallengeClaimRequiresProgress()
        {
            var save = new PlayerSave();
            var day = new DateTime(2026, 12, 21, 9, 0, 0, DateTimeKind.Utc);
            var challenge = LearningRules.ChallengeFor(day);
            Assert.IsFalse(MissionCompletion.TryClaimDaily(save, day, out _));
            LearningRules.EnsureToday(save, day);
            save.Today.MissionsCompleted = 5; save.Today.CorrectAnswers = 50; save.Today.PerfectMissions = 2;
            Assert.IsTrue(MissionCompletion.TryClaimDaily(save, day, out var c));
            Assert.AreEqual(challenge.RewardKey, c.RewardKey);
            Assert.AreEqual(c.RewardCoins, save.Coins);
            Assert.IsFalse(MissionCompletion.TryClaimDaily(save, day, out _));
            Assert.IsTrue(MissionCompletion.TryOpenChest(save, "forest"));
            Assert.IsFalse(MissionCompletion.TryOpenChest(save, "forest"));
        }
    }
}
