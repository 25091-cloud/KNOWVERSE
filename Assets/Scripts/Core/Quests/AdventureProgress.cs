using System;
using System.Collections.Generic;
using Knowverse.Core.Data;
using Knowverse.Core.Progression;

namespace Knowverse.Core.Quests
{
    public enum MissionStatus { Locked, Available, Passed }

    /// <summary>
    /// Pure unlock logic. Nothing unlocks by visiting a place: a level opens only when the previous level's
    /// missions AND final challenge are passed, and a world region opens only when every level hosted by the
    /// regions before it is complete.
    /// </summary>
    public sealed class AdventureProgress
    {
        public Adventure Adventure { get; }
        public int RegionCount { get; }
        private readonly Dictionary<string, MissionRecord> _records;

        public AdventureProgress(Adventure adventure, Dictionary<string, MissionRecord> records, int regionCount)
        {
            Adventure = adventure ?? throw new ArgumentNullException(nameof(adventure));
            _records = records ?? new Dictionary<string, MissionRecord>();
            RegionCount = Math.Max(1, regionCount);
        }

        public bool IsPassed(Mission m) => m != null && _records.TryGetValue(m.Key, out var r) && r.Passed;

        public MissionRecord RecordFor(Mission m) => m != null && _records.TryGetValue(m.Key, out var r) ? r : null;

        public bool AllMissionsPassed(AdventureLevel level)
        {
            foreach (var m in level.Missions) if (!IsPassed(m)) return false;
            return true;
        }

        public bool IsLevelComplete(AdventureLevel level) =>
            AllMissionsPassed(level) && (level.FinalChallenge == null || IsPassed(level.FinalChallenge));

        public bool IsLevelUnlocked(int levelIndex)
        {
            if (levelIndex <= 0) return true;
            if (levelIndex >= Adventure.Levels.Count) return false;
            return IsLevelComplete(Adventure.Levels[levelIndex - 1]);
        }

        public MissionStatus StatusOf(Mission m, int levelIndex)
        {
            if (IsPassed(m)) return MissionStatus.Passed;
            if (!IsLevelUnlocked(levelIndex)) return MissionStatus.Locked;
            if (!IsRegionUnlocked(RegionOfLevel(levelIndex))) return MissionStatus.Locked;
            if (m.IsFinalChallenge && !AllMissionsPassed(Adventure.Levels[levelIndex])) return MissionStatus.Locked;
            return MissionStatus.Available;
        }

        /// <summary>Index of the first level that is not complete; Levels.Count when the adventure is finished.</summary>
        public int CurrentLevelIndex
        {
            get
            {
                for (int i = 0; i < Adventure.Levels.Count; i++)
                    if (!IsLevelComplete(Adventure.Levels[i])) return i;
                return Adventure.Levels.Count;
            }
        }

        public bool IsAdventureComplete => CurrentLevelIndex >= Adventure.Levels.Count;

        /// <summary>0..1 share of missions (including final challenges) passed.</summary>
        public float CompletionRatio
        {
            get
            {
                int total = 0, done = 0;
                foreach (var l in Adventure.Levels)
                    foreach (var m in l.AllMissions()) { total++; if (IsPassed(m)) done++; }
                return total == 0 ? 0 : (float)done / total;
            }
        }

        // ---------------- Region mapping ----------------

        /// <summary>
        /// Levels are spread over regions in order. With fewer levels than regions each level gets its own region
        /// and the leftover regions open when the adventure is complete; with more, regions host consecutive groups.
        /// </summary>
        public int RegionOfLevel(int levelIndex) => RegionOfLevel(levelIndex, Adventure.Levels.Count, RegionCount);

        public static int RegionOfLevel(int levelIndex, int levelCount, int regionCount)
        {
            if (levelCount <= 0) return 0;
            if (levelCount <= regionCount) return Math.Min(levelIndex, regionCount - 1);
            return Math.Min(regionCount - 1, levelIndex * regionCount / levelCount);
        }

        public List<int> LevelsInRegion(int region)
        {
            var list = new List<int>();
            for (int i = 0; i < Adventure.Levels.Count; i++) if (RegionOfLevel(i) == region) list.Add(i);
            return list;
        }

        public bool IsRegionUnlocked(int region)
        {
            if (region <= 0) return true;
            for (int i = 0; i < Adventure.Levels.Count; i++)
            {
                if (RegionOfLevel(i) < region && !IsLevelComplete(Adventure.Levels[i])) return false;
            }
            // Regions that host no level open as a reward once the whole adventure is done.
            if (LevelsInRegion(region).Count == 0) return IsAdventureComplete;
            return true;
        }

        public int UnlockedRegionCount
        {
            get
            {
                int n = 0;
                for (int r = 0; r < RegionCount; r++) if (IsRegionUnlocked(r)) n++;
                return n;
            }
        }

        /// <summary>Which level the region's barrier is waiting on (for "complete X to unlock" hints).</summary>
        public AdventureLevel BlockingLevelForRegion(int region)
        {
            for (int i = 0; i < Adventure.Levels.Count; i++)
                if (RegionOfLevel(i) < region && !IsLevelComplete(Adventure.Levels[i])) return Adventure.Levels[i];
            return null;
        }

        /// <summary>
        /// Assigns every regular mission of the region's levels to one of <paramref name="npcSlots"/> NPCs
        /// (round-robin, keeping a level's missions on distinct NPCs when possible). Final challenges always go to the
        /// region guardian, so they are not part of this map.
        /// </summary>
        public Dictionary<int, List<Mission>> AssignMissionsToNpcs(int region, int npcSlots)
        {
            var map = new Dictionary<int, List<Mission>>();
            if (npcSlots <= 0) return map;
            int slot = 0;
            foreach (var li in LevelsInRegion(region))
            {
                foreach (var m in Adventure.Levels[li].Missions)
                {
                    if (!map.TryGetValue(slot, out var list)) map[slot] = list = new List<Mission>();
                    list.Add(m);
                    slot = (slot + 1) % npcSlots;
                }
            }
            return map;
        }

        public List<Mission> FinalChallengesInRegion(int region)
        {
            var list = new List<Mission>();
            foreach (var li in LevelsInRegion(region))
                if (Adventure.Levels[li].FinalChallenge != null) list.Add(Adventure.Levels[li].FinalChallenge);
            return list;
        }

        public int LevelIndexOf(Mission m)
        {
            for (int i = 0; i < Adventure.Levels.Count; i++) if (Adventure.Levels[i].Id == m.LevelId) return i;
            return -1;
        }

        /// <summary>The next thing the player should do, for the HUD quest tracker.</summary>
        public Mission NextObjective()
        {
            int li = CurrentLevelIndex;
            if (li >= Adventure.Levels.Count) return null;
            var level = Adventure.Levels[li];
            foreach (var m in level.Missions) if (!IsPassed(m)) return m;
            return level.FinalChallenge;
        }
    }
}
