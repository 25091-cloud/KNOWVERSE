using System;
using System.Collections.Generic;
using Knowverse.Core.Json;

namespace Knowverse.Core.Data
{
    /// <summary>What the player asks the AI World Creator for. Validated on the client and again on the server.</summary>
    public sealed class AdventureRequest
    {
        public static readonly string[] KnowledgeLevels = { "Beginner", "Elementary", "Intermediate", "Advanced", "Expert" };
        public static readonly string[] Difficulties = { "Easy", "Medium", "Hard" };
        /// <summary>Display names; the language sent to the AI is the English name in <see cref="LanguageCodes"/>.</summary>
        public static readonly string[] Languages = { "English", "Arabic (العربية)", "French (Français)", "Spanish (Español)", "German (Deutsch)", "Portuguese (Português)", "Turkish (Türkçe)", "Indonesian" };
        public static readonly string[] LanguageCodes = { "English", "Arabic", "French", "Spanish", "German", "Portuguese", "Turkish", "Indonesian" };

        public const int MinLevels = 1, MaxLevels = 8;
        public const int MinMissions = 1, MaxMissions = 3;
        public const int MinQuestions = 3, MaxQuestions = 6;

        public string Subject = "";
        public string CurrentLevel = "Beginner";
        public string TargetLevel = "Intermediate";
        public string Language = "English";
        public string Difficulty = "Medium";
        public int LevelCount = 5;
        public int MissionsPerLevel = 2;
        public int QuestionsPerMission = 4;
        public int FinalQuestions = 5;
        public string Notes = "";

        public List<string> Validate()
        {
            var e = new List<string>();
            string s = (Subject ?? "").Trim();
            if (s.Length < 2) e.Add("Please enter a subject (at least 2 characters).");
            if (s.Length > 120) e.Add("The subject is too long (max 120 characters).");
            if ((Notes ?? "").Length > 300) e.Add("The extra notes are too long (max 300 characters).");
            if (Array.IndexOf(KnowledgeLevels, CurrentLevel) < 0) e.Add("Choose your current level.");
            if (Array.IndexOf(KnowledgeLevels, TargetLevel) < 0) e.Add("Choose a target level.");
            else if (Array.IndexOf(KnowledgeLevels, TargetLevel) < Array.IndexOf(KnowledgeLevels, CurrentLevel))
                e.Add("The target level should be at or above your current level.");
            if (Array.IndexOf(LanguageCodes, Language) < 0) e.Add("Choose a supported language.");
            if (Array.IndexOf(Difficulties, Difficulty) < 0) e.Add("Choose a difficulty.");
            if (LevelCount < MinLevels || LevelCount > MaxLevels) e.Add($"Number of levels must be {MinLevels}-{MaxLevels}.");
            if (MissionsPerLevel < MinMissions || MissionsPerLevel > MaxMissions) e.Add($"Missions per level must be {MinMissions}-{MaxMissions}.");
            if (QuestionsPerMission < MinQuestions || QuestionsPerMission > MaxQuestions) e.Add($"Questions per mission must be {MinQuestions}-{MaxQuestions}.");
            if (FinalQuestions < MinQuestions || FinalQuestions > MaxQuestions + 2) e.Add("Invalid final challenge size.");
            return e;
        }

        public JsonValue ToJsonValue() => JsonValue.NewObject()
            .Set("subject", (Subject ?? "").Trim())
            .Set("currentLevel", CurrentLevel)
            .Set("targetLevel", TargetLevel)
            .Set("language", Language)
            .Set("difficulty", Difficulty)
            .Set("levelCount", LevelCount)
            .Set("missionsPerLevel", MissionsPerLevel)
            .Set("questionsPerMission", QuestionsPerMission)
            .Set("finalQuestions", FinalQuestions)
            .Set("notes", (Notes ?? "").Trim());
    }
}
