using System;
using System.Collections.Generic;
using System.IO;
using Knowverse.Core.Data;
using UnityEngine;

namespace Knowverse.Data
{
    public sealed class AdventureSummary
    {
        public string Id, Title, Subject, Difficulty, Source;
        public int Levels, Questions;
    }

    /// <summary>
    /// Local cache of adventures: the built-in starter adventure plus every generated adventure the player
    /// has received (also cached so they stay playable offline). Every adventure is validated on load.
    /// </summary>
    public sealed class AdventureLibrary
    {
        public const string StarterId = "00000000-0000-4000-8000-000000000001";
        private readonly string _dir;
        private readonly Dictionary<string, Adventure> _cache = new Dictionary<string, Adventure>();

        public AdventureLibrary()
        {
            _dir = Path.Combine(Application.persistentDataPath, "adventures");
            Directory.CreateDirectory(_dir);
        }

        public Adventure Starter
        {
            get
            {
                if (_cache.TryGetValue(StarterId, out var a)) return a;
                var asset = Resources.Load<TextAsset>("Knowverse/StarterAdventure");
                if (asset == null) throw new InvalidOperationException("Starter adventure resource missing");
                a = AdventureCodec.FromJson(asset.text);
                a.Id = StarterId;
                a.Source = "starter";
                var r = AdventureValidator.Validate(a);
                if (!r.IsValid) Debug.LogError("[Knowverse] Starter adventure invalid:\n" + r.Summary());
                _cache[StarterId] = a;
                return a;
            }
        }

        public Adventure Get(string id)
        {
            if (string.IsNullOrEmpty(id)) return null;
            if (id == StarterId) return Starter;
            if (_cache.TryGetValue(id, out var cached)) return cached;
            string path = PathFor(id);
            if (!File.Exists(path)) return null;
            try
            {
                var adv = AdventureCodec.FromJson(File.ReadAllText(path));
                adv.Id = id;
                var r = AdventureValidator.Validate(adv);
                if (!r.IsValid) { Debug.LogWarning($"[Knowverse] Cached adventure {id} invalid: {r.Summary()}"); return null; }
                _cache[id] = adv;
                return adv;
            }
            catch (Exception e)
            {
                Debug.LogWarning($"[Knowverse] Could not load adventure {id}: {e.Message}");
                return null;
            }
        }

        public void Store(Adventure adv)
        {
            if (adv == null || string.IsNullOrEmpty(adv.Id)) throw new ArgumentException("Adventure needs an id");
            if (adv.Id == StarterId) return;
            File.WriteAllText(PathFor(adv.Id), AdventureCodec.ToJson(adv));
            _cache[adv.Id] = adv;
        }

        public void Delete(string id)
        {
            if (id == StarterId) return;
            _cache.Remove(id);
            try { File.Delete(PathFor(id)); } catch (Exception e) { Debug.LogWarning(e.Message); }
        }

        public bool Contains(string id) => id == StarterId || _cache.ContainsKey(id) || File.Exists(PathFor(id));

        public List<AdventureSummary> List()
        {
            var list = new List<AdventureSummary> { Summarize(Starter) };
            foreach (var file in Directory.GetFiles(_dir, "*.json"))
            {
                var id = Path.GetFileNameWithoutExtension(file);
                var adv = Get(id);
                if (adv != null) list.Add(Summarize(adv));
            }
            list.Sort((a, b) => a.Source == "starter" ? -1 : b.Source == "starter" ? 1 : string.Compare(a.Title, b.Title, StringComparison.OrdinalIgnoreCase));
            return list;
        }

        private static AdventureSummary Summarize(Adventure a) => new AdventureSummary
        {
            Id = a.Id, Title = a.Title, Subject = a.Subject, Difficulty = a.Difficulty, Source = a.Source,
            Levels = a.Levels.Count, Questions = a.TotalQuestions,
        };

        private string PathFor(string id)
        {
            foreach (char c in Path.GetInvalidFileNameChars()) id = id.Replace(c, '_');
            return Path.Combine(_dir, id + ".json");
        }
    }
}
