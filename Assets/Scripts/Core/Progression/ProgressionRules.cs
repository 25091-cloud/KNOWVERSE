using System;
using System.Collections.Generic;

namespace Knowverse.Core.Progression
{
    /// <summary>
    /// All reward math in one place. Backend/supabase/migrations/*_game_functions.sql implements the
    /// exact same formulas server-side (kv_level_from_xp, kv_mission_reward) so client and server agree.
    /// </summary>
    public static class ProgressionRules
    {
        public const int MaxPlayerLevel = 100;
        public const int CoinsPerCorrect = 5;
        public const int CompletionBonusCoins = 10;
        public const int PerfectBonusCoins = 15;
        public const double PerfectXpBonus = 0.2;
        public const double FinalChallengeXpMultiplier = 1.5;
        public const double MissionPassRatio = 0.6;
        public const double FinalPassRatio = 0.7;

        /// <summary>XP needed to go from <paramref name="level"/> to level+1.</summary>
        public static int XpToNextLevel(int level) => 100 + 50 * (Math.Max(1, level) - 1);

        /// <summary>Total XP required to reach <paramref name="level"/> (level 1 = 0 XP).</summary>
        public static long CumulativeXpForLevel(int level)
        {
            long l = Math.Max(1, level);
            return 100 * (l - 1) + 25 * (l - 1) * (l - 2);
        }

        public static int LevelFromXp(long totalXp)
        {
            int level = 1;
            while (level < MaxPlayerLevel && totalXp >= CumulativeXpForLevel(level + 1)) level++;
            return level;
        }

        /// <summary>0..1 progress inside the current level.</summary>
        public static float LevelProgress(long totalXp)
        {
            int level = LevelFromXp(totalXp);
            if (level >= MaxPlayerLevel) return 1f;
            long start = CumulativeXpForLevel(level);
            return (float)(totalXp - start) / XpToNextLevel(level);
        }

        public static bool IsPassed(int correct, int total, bool finalChallenge)
        {
            if (total <= 0) return false;
            double ratio = finalChallenge ? FinalPassRatio : MissionPassRatio;
            // Integer form avoids float rounding differences with SQL: correct*10 >= total*ratio*10
            return correct * 10 >= (int)Math.Ceiling(total * ratio * 10 - 1e-9);
        }

        /// <summary>Gross reward for one attempt, before subtracting what was already earned on this mission.</summary>
        public static MissionReward AttemptReward(IReadOnlyList<int> xpPerQuestion, IReadOnlyList<bool> correct, bool finalChallenge)
        {
            int xp = 0, n = 0;
            for (int i = 0; i < xpPerQuestion.Count && i < correct.Count; i++)
            {
                if (!correct[i]) continue;
                n++;
                xp += Clamp(xpPerQuestion[i], 5, 50);
            }
            int total = xpPerQuestion.Count;
            if (finalChallenge) xp = (int)Math.Round(xp * FinalChallengeXpMultiplier, MidpointRounding.AwayFromZero);
            bool passed = IsPassed(n, total, finalChallenge);
            bool perfect = total > 0 && n == total;
            if (perfect) xp += (int)Math.Round(xp * PerfectXpBonus, MidpointRounding.AwayFromZero);
            int coins = n * CoinsPerCorrect + (passed ? CompletionBonusCoins : 0) + (perfect ? PerfectBonusCoins : 0);
            return new MissionReward { Correct = n, Total = total, Xp = xp, Coins = coins, Passed = passed, Perfect = perfect };
        }

        /// <summary>Replays only pay out improvements, so XP cannot be farmed by repeating one mission.</summary>
        public static MissionReward Delta(MissionReward attempt, int previousBestXp, int previousBestCoins)
        {
            var d = attempt;
            d.Xp = Math.Max(0, attempt.Xp - previousBestXp);
            d.Coins = Math.Max(0, attempt.Coins - previousBestCoins);
            return d;
        }

        public static int StarsFor(int correct, int total)
        {
            if (total <= 0) return 0;
            double r = (double)correct / total;
            if (r >= 1.0) return 3;
            if (r >= 0.8) return 2;
            if (r >= MissionPassRatio) return 1;
            return 0;
        }

        private static int Clamp(int v, int min, int max) => v < min ? min : v > max ? max : v;
    }

    public struct MissionReward
    {
        public int Correct;
        public int Total;
        public int Xp;
        public int Coins;
        public bool Passed;
        public bool Perfect;
    }
}
