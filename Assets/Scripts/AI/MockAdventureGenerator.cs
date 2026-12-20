using System;
using System.Threading;
using System.Threading.Tasks;
using Knowverse.Core.Data;

namespace Knowverse.AI
{
    /// <summary>
    /// DEVELOPER-ONLY offline stand-in for the AI generator, so the creator → preview → play pipeline can be tested
    /// without a backend. It produces clearly labelled "[DEV MOCK]" arithmetic questions, NOT real learning content.
    /// It is only reachable in the Editor / development builds when enabled in Settings.
    /// </summary>
    public static class MockAdventureGenerator
    {
        public static bool Available => UnityEngine.Application.isEditor || UnityEngine.Debug.isDebugBuild;

        public static async Task<Adventure> GenerateAsync(AdventureRequest req, IProgress<GenerationProgress> progress, CancellationToken ct)
        {
            var errors = req.Validate();
            if (errors.Count > 0) throw new GenerationException(string.Join("\n", errors), false, "invalid_request");
            var rng = new Random((req.Subject ?? "").GetHashCode());
            var adv = new Adventure
            {
                Id = Guid.NewGuid().ToString(), Title = "[DEV MOCK] " + req.Subject.Trim(), Subject = req.Subject.Trim(),
                Difficulty = req.Difficulty, Language = req.Language, CurrentKnowledge = req.CurrentLevel, TargetLevel = req.TargetLevel,
                Description = "Developer test adventure generated offline. Questions are placeholder arithmetic.",
                Source = "mock", CreatedAtUtc = DateTime.UtcNow.ToString("o"),
            };
            adv.LearningObjectives.Add("Exercise the full adventure pipeline offline");
            for (int l = 1; l <= req.LevelCount; l++)
            {
                ct.ThrowIfCancellationRequested();
                progress?.Report(new GenerationProgress { Ratio = (float)l / (req.LevelCount + 1), Stage = "Mock generation", Detail = $"Level {l}" });
                await Task.Delay(150, ct);
                var level = new AdventureLevel { Id = l, Title = $"Mock Level {l}", Description = "Placeholder level." };
                level.Topics.Add("Placeholder topic");
                for (int m = 1; m <= req.MissionsPerLevel; m++)
                    level.Missions.Add(MakeMission(rng, l, m, false, req.QuestionsPerMission));
                level.FinalChallenge = MakeMission(rng, l, 0, true, req.FinalQuestions);
                adv.Levels.Add(level);
            }
            progress?.Report(new GenerationProgress { Ratio = 1f, Stage = "Mock adventure ready", Detail = adv.Title });
            return adv;
        }

        private static Mission MakeMission(Random rng, int level, int id, bool final, int count)
        {
            var mission = new Mission
            {
                Id = final ? 0 : id, LevelId = level, IsFinalChallenge = final,
                Title = final ? $"Mock Final Challenge {level}" : $"Mock Mission {level}.{id}",
                Description = "Placeholder mission for pipeline testing.",
                Npc = new NpcInfo { Name = final ? "Mock Guardian" : $"Mock Villager {id}", Role = "Test NPC",
                    Greeting = "[DEV MOCK] Hello! This is placeholder dialogue.", Offer = "Solve a few sums?", Completion = "Pipeline works!" },
            };
            for (int q = 0; q < count; q++)
            {
                int a = rng.Next(2, 20), b = rng.Next(2, 20), sum = a + b;
                int correct = rng.Next(4);
                var question = new Question
                {
                    Text = $"[DEV MOCK] What is {a} + {b}?", CorrectAnswerIndex = correct,
                    Explanation = $"{a} + {b} = {sum}.", Difficulty = "Easy", XpReward = 10,
                };
                int offset = 1;
                for (int o = 0; o < 4; o++)
                    question.Options.Add(o == correct ? sum.ToString() : (sum + (offset++) * (rng.Next(2) == 0 ? 1 : -1) * 2 - 1).ToString());
                // Guarantee distinct options.
                for (int o = 0; o < 4; o++)
                    for (int p = 0; p < o; p++)
                        if (question.Options[o] == question.Options[p] && o != correct) question.Options[o] = (sum + 100 + o).ToString();
                mission.Questions.Add(question);
            }
            return mission;
        }
    }
}
