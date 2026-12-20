using Knowverse.Core.Data;

namespace Knowverse.Tests
{
    internal static class TestData
    {
        public const string MinimalJson = @"{
  ""adventure"": {
    ""title"": ""Java Kingdom"",
    ""subject"": ""Java Programming"",
    ""difficulty"": ""Beginner"",
    ""description"": ""Learn Java through exploration."",
    ""levels"": [
      {
        ""id"": 1,
        ""title"": ""Java Basics"",
        ""missions"": [
          {
            ""id"": 1,
            ""title"": ""The First Challenge"",
            ""description"": ""Learn about Java."",
            ""questions"": [
              {
                ""question"": ""What is Java?"",
                ""options"": [""A programming language"", ""An operating system"", ""A database"", ""A web browser""],
                ""correctAnswerIndex"": 0,
                ""explanation"": ""Java is a programming language."",
                ""difficulty"": ""Easy"",
                ""xpReward"": 20
              }
            ]
          }
        ]
      }
    ]
  }
}";

        public static Question Q(string text, int correct = 0, int xp = 20) => new Question
        {
            Text = text,
            Options = new System.Collections.Generic.List<string> { "Option A", "Option B", "Option C", "Option D" },
            CorrectAnswerIndex = correct,
            Explanation = "Because it is so.",
            Difficulty = "Medium",
            XpReward = xp,
        };

        /// <summary>Adventure with <paramref name="levels"/> levels, each with <paramref name="missions"/> missions + final.</summary>
        public static Adventure Build(int levels, int missions = 2, int questions = 5)
        {
            var adv = new Adventure { Id = "test-adv", Title = "Test Adventure", Subject = "Testing", Description = "A test." };
            for (int l = 1; l <= levels; l++)
            {
                var level = new AdventureLevel { Id = l, Title = "Level " + l, Description = "Level description" };
                for (int m = 1; m <= missions; m++)
                {
                    var mission = new Mission { Id = m, LevelId = l, Title = "Mission " + m, Description = "Do it" };
                    for (int q = 0; q < questions; q++) mission.Questions.Add(Q($"Question {l}.{m}.{q}?", q % 4));
                    level.Missions.Add(mission);
                }
                var final = new Mission { LevelId = l, IsFinalChallenge = true, Title = "Final " + l, Description = "Boss" };
                for (int q = 0; q < questions; q++) final.Questions.Add(Q($"Final {l}.{q}?", (q + 1) % 4));
                level.FinalChallenge = final;
                adv.Levels.Add(level);
            }
            return adv;
        }
    }
}
