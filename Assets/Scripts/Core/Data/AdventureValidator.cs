using System;
using System.Collections.Generic;

namespace Knowverse.Core.Data
{
    public sealed class ValidationResult
    {
        public readonly List<string> Errors = new List<string>();
        public readonly List<string> Warnings = new List<string>();
        public bool IsValid => Errors.Count == 0;
        public void Error(string path, string message) => Errors.Add(path + ": " + message);
        public void Warn(string path, string message) => Warnings.Add(path + ": " + message);

        public string Summary(int max = 5)
        {
            if (IsValid) return "Valid";
            var shown = Errors.GetRange(0, Math.Min(max, Errors.Count));
            var more = Errors.Count > max ? $" (+{Errors.Count - max} more)" : "";
            return string.Join("\n", shown) + more;
        }
    }

    /// <summary>
    /// Validates adventures before they are saved or played. Mirrors Backend/supabase/functions/generate-adventure/validate.ts.
    /// Hard errors reject the adventure; recoverable issues are normalised (clamped) and reported as warnings.
    /// </summary>
    public static class AdventureValidator
    {
        public const int MaxLevels = 20;
        public const int MaxMissionsPerLevel = 8;
        public const int MaxQuestionsPerMission = 15;
        public const int MaxTotalQuestions = 600;
        public const int MinXp = 5;
        public const int MaxXp = 50;

        public static readonly string[] Difficulties = { "Easy", "Medium", "Hard" };

        public static ValidationResult Validate(Adventure adv, bool requireFinalChallenge = true)
        {
            var r = new ValidationResult();
            if (adv == null) { r.Error("adventure", "missing"); return r; }

            Text(r, "title", adv.Title, 3, 80);
            Text(r, "subject", adv.Subject, 2, 120);
            Text(r, "description", adv.Description, 0, 800);
            if (adv.LearningObjectives.Count > 12) r.Warn("learningObjectives", "more than 12 objectives");

            if (adv.Levels.Count == 0) r.Error("levels", "at least one level is required");
            if (adv.Levels.Count > MaxLevels) r.Error("levels", $"at most {MaxLevels} levels are allowed");

            var levelIds = new HashSet<int>();
            for (int li = 0; li < adv.Levels.Count; li++)
            {
                var level = adv.Levels[li];
                string lp = $"levels[{li}]";
                if (level == null) { r.Error(lp, "missing"); continue; }
                if (level.Id <= 0) r.Error(lp + ".id", "must be a positive integer");
                else if (!levelIds.Add(level.Id)) r.Error(lp + ".id", $"duplicate level id {level.Id}");
                Text(r, lp + ".title", level.Title, 2, 80);
                Text(r, lp + ".description", level.Description, 0, 800);

                if (level.Missions.Count == 0) r.Error(lp + ".missions", "at least one mission is required");
                if (level.Missions.Count > MaxMissionsPerLevel) r.Error(lp + ".missions", $"at most {MaxMissionsPerLevel} missions");

                var missionIds = new HashSet<int>();
                for (int mi = 0; mi < level.Missions.Count; mi++)
                {
                    var m = level.Missions[mi];
                    string mp = $"{lp}.missions[{mi}]";
                    if (m.Id <= 0) r.Error(mp + ".id", "must be a positive integer");
                    else if (!missionIds.Add(m.Id)) r.Error(mp + ".id", $"duplicate mission id {m.Id}");
                    m.LevelId = level.Id;
                    ValidateMission(r, m, mp);
                }

                if (level.FinalChallenge == null)
                {
                    if (requireFinalChallenge) r.Error(lp + ".finalChallenge", "every level needs a final challenge");
                }
                else
                {
                    level.FinalChallenge.IsFinalChallenge = true;
                    level.FinalChallenge.LevelId = level.Id;
                    ValidateMission(r, level.FinalChallenge, lp + ".finalChallenge");
                }
            }

            if (adv.TotalQuestions > MaxTotalQuestions) r.Error("adventure", $"too many questions ({adv.TotalQuestions} > {MaxTotalQuestions})");
            if (r.IsValid) adv.Levels.Sort((a, b) => a.Id.CompareTo(b.Id));
            return r;
        }

        private static void ValidateMission(ValidationResult r, Mission m, string mp)
        {
            Text(r, mp + ".title", m.Title, 2, 100);
            Text(r, mp + ".description", m.Description, 0, 800);
            if (m.Npc == null) m.Npc = new NpcInfo();
            if (m.Npc.Name.Length > 40) r.Error(mp + ".npc.name", "too long");
            foreach (var line in new[] { m.Npc.Greeting, m.Npc.Offer, m.Npc.Completion })
                if (line.Length > 600) r.Error(mp + ".npc", "dialogue line too long");

            if (m.Questions.Count == 0) r.Error(mp + ".questions", "at least one question is required");
            if (m.Questions.Count > MaxQuestionsPerMission) r.Error(mp + ".questions", $"at most {MaxQuestionsPerMission} questions");
            for (int qi = 0; qi < m.Questions.Count; qi++)
                ValidateQuestion(r, m.Questions[qi], $"{mp}.questions[{qi}]");
        }

        public static void ValidateQuestion(ValidationResult r, Question q, string qp)
        {
            if (q == null) { r.Error(qp, "missing"); return; }
            Text(r, qp + ".question", q.Text, 5, 500);
            Text(r, qp + ".explanation", q.Explanation, 5, 800);

            if (q.Options == null || q.Options.Count != 4)
            {
                r.Error(qp + ".options", $"exactly 4 options required (got {q.Options?.Count ?? 0})");
            }
            else
            {
                var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                for (int i = 0; i < 4; i++)
                {
                    var o = q.Options[i] ?? "";
                    if (o.Trim().Length == 0) r.Error($"{qp}.options[{i}]", "empty option");
                    else if (o.Length > 200) r.Error($"{qp}.options[{i}]", "option too long");
                    else if (!seen.Add(o.Trim())) r.Error($"{qp}.options[{i}]", "duplicate option");
                }
            }
            if (q.CorrectAnswerIndex < 0 || q.CorrectAnswerIndex > 3)
                r.Error(qp + ".correctAnswerIndex", $"must be between 0 and 3 (got {q.CorrectAnswerIndex})");

            var normalized = NormalizeDifficulty(q.Difficulty);
            if (normalized == null) { r.Warn(qp + ".difficulty", $"unknown '{q.Difficulty}', using Medium"); normalized = "Medium"; }
            q.Difficulty = normalized;

            if (q.XpReward < MinXp || q.XpReward > MaxXp)
            {
                int fixedXp = q.XpReward <= 0 ? DefaultXp(q.Difficulty) : Math.Max(MinXp, Math.Min(MaxXp, q.XpReward));
                r.Warn(qp + ".xpReward", $"{q.XpReward} outside {MinXp}-{MaxXp}, using {fixedXp}");
                q.XpReward = fixedXp;
            }
        }

        public static int DefaultXp(string difficulty) =>
            difficulty == "Easy" ? 10 : difficulty == "Hard" ? 30 : 20;

        public static string NormalizeDifficulty(string d)
        {
            if (string.IsNullOrWhiteSpace(d)) return "Medium";
            foreach (var x in Difficulties)
                if (string.Equals(x, d.Trim(), StringComparison.OrdinalIgnoreCase)) return x;
            return null;
        }

        private static void Text(ValidationResult r, string path, string value, int min, int max)
        {
            int len = value?.Trim().Length ?? 0;
            if (len < min) r.Error(path, min <= 1 ? "must not be empty" : $"too short (min {min} characters)");
            else if (len > max) r.Error(path, $"too long ({len} > {max} characters)");
        }
    }
}
