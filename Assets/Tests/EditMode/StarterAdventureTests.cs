using System;
using System.Collections.Generic;
using System.IO;
using Knowverse.Core.Data;
using Knowverse.Core.Progression;
using Knowverse.Core.Quests;
using Knowverse.Core.World;
using NUnit.Framework;

namespace Knowverse.Tests
{
    public class StarterAdventureTests
    {
        private const string RelativePath = "Assets/Resources/Knowverse/StarterAdventure.json";

        /// <summary>Finds the project root from the Unity working directory or from a dotnet test output folder.</summary>
        internal static string LoadStarterJson()
        {
            foreach (var start in new[] { Directory.GetCurrentDirectory(), AppContext.BaseDirectory })
            {
                var dir = new DirectoryInfo(start);
                while (dir != null)
                {
                    var candidate = Path.Combine(dir.FullName, RelativePath);
                    if (File.Exists(candidate)) return File.ReadAllText(candidate);
                    dir = dir.Parent;
                }
            }
            Assert.Fail("Could not find " + RelativePath);
            return null;
        }

        [Test]
        public void StarterAdventureIsValidWithoutWarnings()
        {
            var adv = AdventureCodec.FromJson(LoadStarterJson());
            var result = AdventureValidator.Validate(adv);
            Assert.IsTrue(result.IsValid, result.Summary(20));
            Assert.IsEmpty(result.Warnings, string.Join("\n", result.Warnings));
            Assert.AreEqual("starter", adv.Source);
            Assert.AreEqual(WorldLayout.RegionCount, adv.Levels.Count, "one level per world region");
            Assert.AreEqual(65, adv.TotalQuestions);
        }

        [Test]
        public void EveryMissionHasDialogueAndEachLevelHasAFinal()
        {
            var adv = AdventureCodec.FromJson(LoadStarterJson());
            AdventureValidator.Validate(adv);
            var keys = new HashSet<string>();
            foreach (var level in adv.Levels)
            {
                Assert.IsNotNull(level.FinalChallenge, level.Title);
                var all = new List<Mission>(level.Missions) { level.FinalChallenge };
                foreach (var m in all)
                {
                    Assert.IsTrue(keys.Add(m.Key), "duplicate mission key " + m.Key);
                    Assert.IsNotEmpty(m.Npc.Name, m.Title);
                    Assert.IsNotEmpty(m.Npc.Greeting, m.Title);
                    Assert.IsNotEmpty(m.Npc.Offer, m.Title);
                    Assert.IsNotEmpty(m.Npc.Completion, m.Title);
                }
            }
        }

        [Test]
        public void CorrectAnswersAreSpreadAcrossPositions()
        {
            var adv = AdventureCodec.FromJson(LoadStarterJson());
            var counts = new int[4];
            foreach (var level in adv.Levels)
            {
                foreach (var m in level.Missions)
                    foreach (var q in m.Questions) counts[q.CorrectAnswerIndex]++;
                foreach (var q in level.FinalChallenge.Questions) counts[q.CorrectAnswerIndex]++;
            }
            foreach (var c in counts) Assert.GreaterOrEqual(c, 10);
        }

        [Test]
        public void StarterUnlocksRegionsInOrder()
        {
            var adv = AdventureCodec.FromJson(LoadStarterJson());
            AdventureValidator.Validate(adv);
            var records = new Dictionary<string, MissionRecord>();
            var progress = new AdventureProgress(adv, records, WorldLayout.RegionCount);
            Assert.AreEqual(1, progress.UnlockedRegionCount);

            // Passing level 1's regular missions alone must not unlock the forest: the final is required.
            foreach (var m in adv.Levels[0].Missions) records[m.Key] = new MissionRecord { Passed = true, BestCorrect = 4, Total = 4 };
            progress = new AdventureProgress(adv, records, WorldLayout.RegionCount);
            Assert.AreEqual(1, progress.UnlockedRegionCount);

            records[adv.Levels[0].FinalChallenge.Key] = new MissionRecord { Passed = true, BestCorrect = 5, Total = 5 };
            progress = new AdventureProgress(adv, records, WorldLayout.RegionCount);
            Assert.AreEqual(2, progress.UnlockedRegionCount);
        }
    }

    public class AdventureRequestTests
    {
        [Test]
        public void DefaultRequestNeedsOnlyASubject()
        {
            var r = new AdventureRequest();
            Assert.IsNotEmpty(r.Validate());
            r.Subject = "Photosynthesis";
            Assert.IsEmpty(r.Validate(), string.Join("; ", r.Validate()));
        }

        [Test]
        public void RejectsTargetBelowCurrentAndOutOfRangeCounts()
        {
            var r = new AdventureRequest { Subject = "Chemistry", CurrentLevel = "Advanced", TargetLevel = "Beginner" };
            Assert.IsNotEmpty(r.Validate());
            r = new AdventureRequest { Subject = "Chemistry", LevelCount = 99 };
            Assert.IsNotEmpty(r.Validate());
            r = new AdventureRequest { Subject = "Chemistry", QuestionsPerMission = 1 };
            Assert.IsNotEmpty(r.Validate());
        }

        [Test]
        public void SerializesTheBackendRequestShape()
        {
            var r = new AdventureRequest { Subject = "Algebra", Language = "Arabic" };
            var json = r.ToJsonValue();
            Assert.AreEqual("Algebra", json["subject"].AsString());
            Assert.AreEqual("Arabic", json["language"].AsString());
            Assert.AreEqual(5, json["levelCount"].AsInt());
            Assert.IsTrue(json.Has("missionsPerLevel"));
            Assert.IsTrue(json.Has("questionsPerMission"));
            Assert.IsTrue(json.Has("finalQuestions"));
        }
    }
}
