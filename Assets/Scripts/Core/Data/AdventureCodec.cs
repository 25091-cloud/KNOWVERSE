using System;
using System.Collections.Generic;
using Knowverse.Core.Json;

namespace Knowverse.Core.Data
{
    /// <summary>
    /// Converts between the AI JSON schema (see Documentation/AI_SCHEMA.md) and the Adventure model.
    /// Parsing is lenient about representation (e.g. numeric strings) but never invents content:
    /// anything missing stays empty and is reported by <see cref="AdventureValidator"/>.
    /// </summary>
    public static class AdventureCodec
    {
        public static Adventure FromJson(string json)
        {
            var root = JsonParser.Parse(json);
            return FromJson(root);
        }

        public static Adventure FromJson(JsonValue root)
        {
            // Accept both {"adventure": {...}} and a bare adventure object.
            var a = root.Has("adventure") ? root["adventure"] : root;
            if (!a.IsObject) throw new FormatException("Adventure JSON must be an object");

            var adv = new Adventure
            {
                Id = Str(a["id"]),
                SchemaVersion = a["schemaVersion"].AsInt(Adventure.CurrentSchemaVersion),
                Title = Str(a["title"]),
                Subject = Str(a["subject"]),
                Difficulty = Str(a["difficulty"], "Beginner"),
                Description = Str(a["description"]),
                Language = Str(a["language"], "English"),
                CurrentKnowledge = Str(a["currentKnowledge"]),
                TargetLevel = Str(a["targetLevel"]),
                Source = Str(a["source"], "ai"),
                CreatedAtUtc = Str(a["createdAt"]),
                LearningObjectives = Strings(a["learningObjectives"]),
            };

            var levels = a["levels"];
            for (int i = 0; i < levels.Count; i++)
            {
                var lj = levels[i];
                var level = new AdventureLevel
                {
                    Id = lj["id"].AsInt(0),
                    Title = Str(lj["title"]),
                    Description = Str(lj["description"]),
                    Topics = Strings(lj["topics"]),
                };
                var missions = lj["missions"];
                for (int m = 0; m < missions.Count; m++)
                    level.Missions.Add(ParseMission(missions[m], level.Id, false));
                if (lj["finalChallenge"].IsObject)
                    level.FinalChallenge = ParseMission(lj["finalChallenge"], level.Id, true);
                adv.Levels.Add(level);
            }
            return adv;
        }

        private static Mission ParseMission(JsonValue mj, int levelId, bool final)
        {
            var mission = new Mission
            {
                Id = final ? 0 : mj["id"].AsInt(0),
                LevelId = levelId,
                IsFinalChallenge = final,
                Title = Str(mj["title"]),
                Description = Str(mj["description"]),
            };
            var npc = mj["npc"];
            if (npc.IsObject)
            {
                mission.Npc = new NpcInfo
                {
                    Name = Str(npc["name"]),
                    Role = Str(npc["role"]),
                    Greeting = Str(npc["greeting"]),
                    Offer = Str(npc["offer"]),
                    Completion = Str(npc["completion"]),
                };
            }
            // Accept the user-facing example schema field "npcDialogue" as a plain string too.
            if (string.IsNullOrEmpty(mission.Npc.Offer) && mj["npcDialogue"].IsString)
                mission.Npc.Offer = Str(mj["npcDialogue"]);

            var qs = mj["questions"];
            for (int q = 0; q < qs.Count; q++)
            {
                var qj = qs[q];
                mission.Questions.Add(new Question
                {
                    Text = Str(qj["question"]),
                    Options = Strings(qj["options"]),
                    CorrectAnswerIndex = qj["correctAnswerIndex"].TryGetInt(out var idx) ? idx : -1,
                    Explanation = Str(qj["explanation"]),
                    Difficulty = Str(qj["difficulty"], "Medium"),
                    XpReward = qj["xpReward"].AsInt(0),
                });
            }
            return mission;
        }

        public static JsonValue ToJsonValue(Adventure adv)
        {
            var a = JsonValue.NewObject()
                .Set("id", adv.Id)
                .Set("schemaVersion", adv.SchemaVersion)
                .Set("title", adv.Title)
                .Set("subject", adv.Subject)
                .Set("difficulty", adv.Difficulty)
                .Set("description", adv.Description)
                .Set("language", adv.Language)
                .Set("currentKnowledge", adv.CurrentKnowledge)
                .Set("targetLevel", adv.TargetLevel)
                .Set("source", adv.Source)
                .Set("createdAt", adv.CreatedAtUtc)
                .Set("learningObjectives", StringArray(adv.LearningObjectives));
            var levels = JsonValue.NewArray();
            foreach (var l in adv.Levels)
            {
                var lj = JsonValue.NewObject()
                    .Set("id", l.Id)
                    .Set("title", l.Title)
                    .Set("description", l.Description)
                    .Set("topics", StringArray(l.Topics));
                var ms = JsonValue.NewArray();
                foreach (var m in l.Missions) ms.Add(MissionToJson(m));
                lj.Set("missions", ms);
                if (l.FinalChallenge != null) lj.Set("finalChallenge", MissionToJson(l.FinalChallenge));
                levels.Add(lj);
            }
            a.Set("levels", levels);
            return JsonValue.NewObject().Set("adventure", a);
        }

        public static string ToJson(Adventure adv, bool pretty = false) => JsonWriter.Write(ToJsonValue(adv), pretty);

        private static JsonValue MissionToJson(Mission m)
        {
            var mj = JsonValue.NewObject();
            if (!m.IsFinalChallenge) mj.Set("id", m.Id);
            mj.Set("title", m.Title).Set("description", m.Description);
            mj.Set("npc", JsonValue.NewObject()
                .Set("name", m.Npc.Name).Set("role", m.Npc.Role).Set("greeting", m.Npc.Greeting)
                .Set("offer", m.Npc.Offer).Set("completion", m.Npc.Completion));
            var qs = JsonValue.NewArray();
            foreach (var q in m.Questions)
            {
                qs.Add(JsonValue.NewObject()
                    .Set("question", q.Text)
                    .Set("options", StringArray(q.Options))
                    .Set("correctAnswerIndex", q.CorrectAnswerIndex)
                    .Set("explanation", q.Explanation)
                    .Set("difficulty", q.Difficulty)
                    .Set("xpReward", q.XpReward));
            }
            mj.Set("questions", qs);
            return mj;
        }

        private static string Str(JsonValue v, string fallback = "")
        {
            var s = v.AsString();
            return s == null ? fallback : TextSanitizer.Clean(s);
        }

        private static List<string> Strings(JsonValue v)
        {
            var list = new List<string>();
            if (!v.IsArray) return list;
            foreach (var item in v.Items)
            {
                var s = item.AsString();
                list.Add(s == null ? "" : TextSanitizer.Clean(s));
            }
            return list;
        }

        private static JsonValue StringArray(IEnumerable<string> items)
        {
            var arr = JsonValue.NewArray();
            foreach (var s in items) arr.Add(JsonValue.From(s ?? ""));
            return arr;
        }
    }

    public static class TextSanitizer
    {
        /// <summary>Trims, normalises newlines and strips control characters (keeps \n and \t).</summary>
        public static string Clean(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            var chars = new System.Text.StringBuilder(s.Length);
            foreach (var c in s.Replace("\r\n", "\n").Replace('\r', '\n'))
            {
                if (c == '\n' || c == '\t' || !char.IsControl(c)) chars.Append(c);
            }
            return chars.ToString().Trim();
        }
    }
}
