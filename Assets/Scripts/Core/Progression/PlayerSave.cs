using System;
using System.Collections.Generic;
using Knowverse.Core.Json;

namespace Knowverse.Core.Progression
{
    public sealed class MissionRecord
    {
        public int BestCorrect;
        public int Total;
        public bool Passed;
        public int BestXp;
        public int BestCoins;
        public int Attempts;
        public string LastPlayedUtc = "";
    }

    public sealed class PendingSubmission
    {
        public string Id = "";
        public string AdventureId = "";
        public string MissionKey = "";
        public List<int> Answers = new List<int>();
        public string CreatedAtUtc = "";
    }

    public sealed class DailyStats
    {
        public string Day = "";
        public int MissionsCompleted;
        public int CorrectAnswers;
        public int PerfectMissions;
    }

    public sealed class GameSettingsData
    {
        public int Quality = -1;            // -1 = auto detect
        public int TargetFps = 60;
        public bool Shadows = true;
        public float ViewDistance = 1f;     // multiplier 0.5..1.5
        public float MusicVolume = 0.6f;
        public float SfxVolume = 0.9f;
        public float CameraSensitivity = 1f;
        public bool InvertY;
        public bool ShowFps;
        public bool DevMockGenerator;       // developer-only offline generator (never in release builds)
    }

    /// <summary>Everything persisted locally. Cloud sync mirrors the relevant parts into Supabase.</summary>
    public sealed class PlayerSave
    {
        public const int Version = 1;

        public string Username = "";
        public string CharacterId = "";
        public long TotalXp;
        public long Coins;
        public long TotalCorrectAnswers;
        public int AdventuresCreated;
        public int CurrentStreak;
        public int BestStreak;
        public string LastLearningDay = "";
        public int DailyChallengesCompleted;
        public string ActiveAdventureId = "";
        public DailyStats Today = new DailyStats();
        public List<string> ClaimedRewards = new List<string>();
        public List<string> CompletedAdventures = new List<string>();
        public Dictionary<string, string> Achievements = new Dictionary<string, string>();
        public Dictionary<string, Dictionary<string, MissionRecord>> Progress = new Dictionary<string, Dictionary<string, MissionRecord>>();
        public List<PendingSubmission> PendingSubmissions = new List<PendingSubmission>();
        public List<string> PendingRewardClaims = new List<string>();
        public List<string> PendingAchievements = new List<string>();
        public GameSettingsData Settings = new GameSettingsData();

        public int PlayerLevel => ProgressionRules.LevelFromXp(TotalXp);

        public Dictionary<string, MissionRecord> ProgressFor(string adventureId)
        {
            if (!Progress.TryGetValue(adventureId ?? "", out var d))
            {
                d = new Dictionary<string, MissionRecord>();
                Progress[adventureId ?? ""] = d;
            }
            return d;
        }

        public int CompletedMissionCount
        {
            get
            {
                int n = 0;
                foreach (var adv in Progress.Values)
                    foreach (var r in adv.Values) if (r.Passed) n++;
                return n;
            }
        }

        // ---------------- Serialization ----------------
        public string ToJson()
        {
            var o = JsonValue.NewObject()
                .Set("version", Version)
                .Set("username", Username)
                .Set("characterId", CharacterId)
                .Set("totalXp", TotalXp)
                .Set("coins", Coins)
                .Set("totalCorrectAnswers", TotalCorrectAnswers)
                .Set("adventuresCreated", AdventuresCreated)
                .Set("currentStreak", CurrentStreak)
                .Set("bestStreak", BestStreak)
                .Set("lastLearningDay", LastLearningDay)
                .Set("dailyChallengesCompleted", DailyChallengesCompleted)
                .Set("activeAdventureId", ActiveAdventureId)
                .Set("today", JsonValue.NewObject().Set("day", Today.Day).Set("missions", Today.MissionsCompleted)
                    .Set("correct", Today.CorrectAnswers).Set("perfect", Today.PerfectMissions))
                .Set("claimedRewards", Strings(ClaimedRewards))
                .Set("completedAdventures", Strings(CompletedAdventures))
                .Set("pendingRewardClaims", Strings(PendingRewardClaims))
                .Set("pendingAchievements", Strings(PendingAchievements));

            var ach = JsonValue.NewObject();
            foreach (var kv in Achievements) ach.Set(kv.Key, kv.Value);
            o.Set("achievements", ach);

            var prog = JsonValue.NewObject();
            foreach (var adv in Progress)
            {
                var a = JsonValue.NewObject();
                foreach (var kv in adv.Value)
                {
                    var r = kv.Value;
                    a.Set(kv.Key, JsonValue.NewObject().Set("bestCorrect", r.BestCorrect).Set("total", r.Total)
                        .Set("passed", r.Passed).Set("bestXp", r.BestXp).Set("bestCoins", r.BestCoins)
                        .Set("attempts", r.Attempts).Set("last", r.LastPlayedUtc));
                }
                prog.Set(adv.Key, a);
            }
            o.Set("progress", prog);

            var pend = JsonValue.NewArray();
            foreach (var p in PendingSubmissions)
            {
                var answers = JsonValue.NewArray();
                foreach (var x in p.Answers) answers.Add(JsonValue.From(x));
                pend.Add(JsonValue.NewObject().Set("id", p.Id).Set("adventureId", p.AdventureId)
                    .Set("missionKey", p.MissionKey).Set("answers", answers).Set("createdAt", p.CreatedAtUtc));
            }
            o.Set("pendingSubmissions", pend);

            var s = Settings;
            o.Set("settings", JsonValue.NewObject().Set("quality", s.Quality).Set("targetFps", s.TargetFps)
                .Set("shadows", s.Shadows).Set("viewDistance", s.ViewDistance).Set("music", s.MusicVolume)
                .Set("sfx", s.SfxVolume).Set("camSensitivity", s.CameraSensitivity).Set("invertY", s.InvertY)
                .Set("showFps", s.ShowFps).Set("devMock", s.DevMockGenerator));
            return JsonWriter.Write(o, false);
        }

        public static PlayerSave FromJson(string json)
        {
            var o = JsonParser.Parse(json);
            var save = new PlayerSave
            {
                Username = o["username"].AsString(""),
                CharacterId = o["characterId"].AsString(""),
                TotalXp = Math.Max(0, o["totalXp"].AsLong()),
                Coins = Math.Max(0, o["coins"].AsLong()),
                TotalCorrectAnswers = o["totalCorrectAnswers"].AsLong(),
                AdventuresCreated = o["adventuresCreated"].AsInt(),
                CurrentStreak = o["currentStreak"].AsInt(),
                BestStreak = o["bestStreak"].AsInt(),
                LastLearningDay = o["lastLearningDay"].AsString(""),
                DailyChallengesCompleted = o["dailyChallengesCompleted"].AsInt(),
                ActiveAdventureId = o["activeAdventureId"].AsString(""),
                ClaimedRewards = o["claimedRewards"].AsStringList(),
                CompletedAdventures = o["completedAdventures"].AsStringList(),
                PendingRewardClaims = o["pendingRewardClaims"].AsStringList(),
                PendingAchievements = o["pendingAchievements"].AsStringList(),
            };
            var t = o["today"];
            save.Today = new DailyStats { Day = t["day"].AsString(""), MissionsCompleted = t["missions"].AsInt(), CorrectAnswers = t["correct"].AsInt(), PerfectMissions = t["perfect"].AsInt() };
            foreach (var kv in o["achievements"].Properties) save.Achievements[kv.Key] = kv.Value.AsString("");
            foreach (var adv in o["progress"].Properties)
            {
                var d = new Dictionary<string, MissionRecord>();
                foreach (var kv in adv.Value.Properties)
                {
                    var r = kv.Value;
                    d[kv.Key] = new MissionRecord
                    {
                        BestCorrect = r["bestCorrect"].AsInt(), Total = r["total"].AsInt(), Passed = r["passed"].AsBool(),
                        BestXp = r["bestXp"].AsInt(), BestCoins = r["bestCoins"].AsInt(), Attempts = r["attempts"].AsInt(),
                        LastPlayedUtc = r["last"].AsString(""),
                    };
                }
                save.Progress[adv.Key] = d;
            }
            foreach (var p in o["pendingSubmissions"].Items)
            {
                var sub = new PendingSubmission { Id = p["id"].AsString(""), AdventureId = p["adventureId"].AsString(""), MissionKey = p["missionKey"].AsString(""), CreatedAtUtc = p["createdAt"].AsString("") };
                foreach (var a in p["answers"].Items) sub.Answers.Add(a.AsInt(-1));
                save.PendingSubmissions.Add(sub);
            }
            var s = o["settings"];
            if (s.IsObject)
            {
                save.Settings = new GameSettingsData
                {
                    Quality = s["quality"].AsInt(-1), TargetFps = s["targetFps"].AsInt(60), Shadows = s["shadows"].AsBool(true),
                    ViewDistance = (float)s["viewDistance"].AsDouble(1), MusicVolume = (float)s["music"].AsDouble(0.6),
                    SfxVolume = (float)s["sfx"].AsDouble(0.9), CameraSensitivity = (float)s["camSensitivity"].AsDouble(1),
                    InvertY = s["invertY"].AsBool(), ShowFps = s["showFps"].AsBool(), DevMockGenerator = s["devMock"].AsBool(),
                };
            }
            return save;
        }

        private static JsonValue Strings(List<string> list)
        {
            var a = JsonValue.NewArray();
            foreach (var s in list) a.Add(JsonValue.From(s));
            return a;
        }
    }
}
