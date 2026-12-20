using System.Collections.Generic;

namespace Knowverse.Core.Data
{
    /// <summary>A complete learning adventure (AI-generated or the built-in starter adventure).</summary>
    public sealed class Adventure
    {
        public const int CurrentSchemaVersion = 1;

        public string Id = "";
        public int SchemaVersion = CurrentSchemaVersion;
        public string Title = "";
        public string Subject = "";
        public string Difficulty = "Beginner";
        public string Description = "";
        public string Language = "English";
        public string CurrentKnowledge = "";
        public string TargetLevel = "";
        public string Source = "ai"; // ai | starter | mock
        public string CreatedAtUtc = "";
        public List<string> LearningObjectives = new List<string>();
        public List<AdventureLevel> Levels = new List<AdventureLevel>();

        public int TotalQuestions
        {
            get
            {
                int n = 0;
                foreach (var l in Levels)
                {
                    foreach (var m in l.Missions) n += m.Questions.Count;
                    if (l.FinalChallenge != null) n += l.FinalChallenge.Questions.Count;
                }
                return n;
            }
        }

        public int TotalMissions
        {
            get
            {
                int n = 0;
                foreach (var l in Levels) n += l.Missions.Count + (l.FinalChallenge != null ? 1 : 0);
                return n;
            }
        }

        public int MaxXp
        {
            get
            {
                int n = 0;
                foreach (var l in Levels)
                    foreach (var m in l.AllMissions())
                        foreach (var q in m.Questions) n += q.XpReward;
                return n;
            }
        }

        public AdventureLevel FindLevel(int levelId)
        {
            foreach (var l in Levels) if (l.Id == levelId) return l;
            return null;
        }

        public Mission FindMission(string missionKey)
        {
            foreach (var l in Levels)
                foreach (var m in l.AllMissions())
                    if (m.Key == missionKey) return m;
            return null;
        }
    }

    public sealed class AdventureLevel
    {
        public int Id;
        public string Title = "";
        public string Description = "";
        public List<string> Topics = new List<string>();
        public List<Mission> Missions = new List<Mission>();
        public Mission FinalChallenge;

        public IEnumerable<Mission> AllMissions()
        {
            foreach (var m in Missions) yield return m;
            if (FinalChallenge != null) yield return FinalChallenge;
        }
    }

    public sealed class NpcInfo
    {
        public string Name = "";
        public string Role = "";
        public string Greeting = "";
        public string Offer = "";
        public string Completion = "";
    }

    public sealed class Mission
    {
        public int Id;
        public int LevelId;
        public bool IsFinalChallenge;
        public string Title = "";
        public string Description = "";
        public NpcInfo Npc = new NpcInfo();
        public List<Question> Questions = new List<Question>();

        /// <summary>Stable key used for progress records, database rows and NPC assignment.</summary>
        public string Key => IsFinalChallenge ? MakeFinalKey(LevelId) : MakeKey(LevelId, Id);

        public static string MakeKey(int levelId, int missionId) => "L" + levelId + "-M" + missionId;
        public static string MakeFinalKey(int levelId) => "L" + levelId + "-FINAL";
    }

    public sealed class Question
    {
        public string Text = "";
        public List<string> Options = new List<string>();
        public int CorrectAnswerIndex;
        public string Explanation = "";
        public string Difficulty = "Medium";
        public int XpReward = 20;
    }
}
