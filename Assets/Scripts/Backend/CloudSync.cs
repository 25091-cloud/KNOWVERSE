using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using Knowverse.Core.Data;
using Knowverse.Core.Json;
using Knowverse.Core.Progression;
using Knowverse.Data;
using UnityEngine;

namespace Knowverse.Backend
{
    /// <summary>
    /// Offline-first sync. The game always plays from the local save; when online, queued mission answers and
    /// reward claims are sent to server RPCs that RE-GRADE them (the server never trusts client XP), then the
    /// server state is merged back so progress follows the account across devices.
    /// </summary>
    public sealed class CloudSync
    {
        private readonly SupabaseClient _client;
        private readonly AuthService _auth;
        private readonly Func<PlayerSave> _save;
        private readonly AdventureLibrary _library;
        private readonly Action _onChanged;
        private bool _busy, _again, _profileDirty = true;

        public string LastError { get; private set; }
        public DateTime LastSyncUtc { get; private set; }
        public bool IsOnline => _client.Configured && _auth.SignedIn;

        public CloudSync(SupabaseClient client, AuthService auth, Func<PlayerSave> save, AdventureLibrary library, Action onChanged)
        {
            _client = client; _auth = auth; _save = save; _library = library; _onChanged = onChanged;
        }

        public void MarkProfileDirty() => _profileDirty = true;

        /// <summary>Fire-and-forget sync; overlapping requests are coalesced.</summary>
        public void Request()
        {
            if (!IsOnline) return;
            if (_busy) { _again = true; return; }
            _ = Run();
        }

        private async Task Run()
        {
            _busy = true;
            try
            {
                do
                {
                    _again = false;
                    await SyncAsync(CancellationToken.None);
                } while (_again);
            }
            catch (Exception e)
            {
                LastError = e.Message;
                Debug.LogWarning("[Knowverse] Sync failed: " + e);
            }
            finally { _busy = false; }
        }

        public async Task SyncAsync(CancellationToken ct)
        {
            if (!await _auth.EnsureValidAsync(ct)) return;
            var save = _save();
            bool changed = false;

            // 1. Mission results (server re-grades from the raw answers).
            while (save.PendingSubmissions.Count > 0)
            {
                var p = save.PendingSubmissions[0];
                var answers = JsonValue.NewArray();
                foreach (var a in p.Answers) answers.Add(JsonValue.From(a));
                var body = JsonValue.NewObject()
                    .Set("p_attempt_id", p.Id).Set("p_adventure_id", p.AdventureId)
                    .Set("p_mission_key", p.MissionKey).Set("p_answers", answers);
                // When the mission was actually played (offline play syncs later); the server clamps it to the last 7 days.
                if (!string.IsNullOrEmpty(p.CreatedAtUtc)) body.Set("p_played_at", p.CreatedAtUtc);
                var r = await _client.Rpc("submit_mission_result", body, ct);
                if (r.Ok || IsPermanent(r))
                {
                    if (!r.Ok) Debug.LogWarning($"[Knowverse] Server rejected result {p.MissionKey}: {r.Describe()}");
                    save.PendingSubmissions.RemoveAt(0);
                    changed = true;
                }
                else { LastError = r.Describe(); break; }
            }

            // 2. Reward claims (daily challenge, chests).
            while (save.PendingRewardClaims.Count > 0)
            {
                var r = await _client.Rpc("claim_reward", JsonValue.NewObject().Set("p_reward_key", save.PendingRewardClaims[0]), ct);
                if (r.Ok || IsPermanent(r)) { save.PendingRewardClaims.RemoveAt(0); changed = true; }
                else { LastError = r.Describe(); break; }
            }

            // 3. Achievements (the server checks its own records before granting).
            while (save.PendingAchievements.Count > 0)
            {
                var r = await _client.Rpc("unlock_achievement", JsonValue.NewObject().Set("p_type", save.PendingAchievements[0]), ct);
                if (r.Ok || IsPermanent(r)) { save.PendingAchievements.RemoveAt(0); changed = true; }
                else { LastError = r.Describe(); break; }
            }

            // 4. Profile (username / chosen hero).
            if (_profileDirty)
            {
                var r = await _client.Rest("PATCH", "profiles?id=eq." + Uri.EscapeDataString(_auth.UserId),
                    JsonValue.NewObject().Set("username", Clip(save.Username, 24)).Set("avatar", save.CharacterId), ct, "return=minimal");
                if (r.Ok) _profileDirty = false;
            }

            // 5. Pull the authoritative state and merge.
            var state = await _client.Rpc("get_my_state", null, ct);
            if (state.Ok) changed |= Merge(save, state.Json);
            else LastError = state.Describe();

            // 6. Adventures deleted on this device: delete the cloud copy (RLS lets owners delete their own).
            foreach (var id in new List<string>(_library.PendingDeletes))
            {
                var r = await _client.Rest("DELETE", "adventures?id=eq." + Uri.EscapeDataString(id), null, ct, "return=minimal");
                if (r.Ok || IsPermanent(r)) _library.ConfirmDeleted(id);
                else break;
            }

            // 7. Make sure every adventure the account owns is cached locally (for offline play).
            changed |= await DownloadAdventures(ct);

            LastSyncUtc = DateTime.UtcNow;
            if (state.Ok) LastError = null;
            if (changed) _onChanged?.Invoke();
        }

        private static bool IsPermanent(HttpResult r) =>
            !r.NetworkError && !r.Cancelled && r.Status >= 400 && r.Status < 500 && r.Status != 401 && r.Status != 408 && r.Status != 429;

        private static string Clip(string s, int n) => string.IsNullOrEmpty(s) ? "" : s.Length <= n ? s : s.Substring(0, n);

        private static bool Merge(PlayerSave save, JsonValue j)
        {
            bool changed = false;
            var profile = j["profile"];
            if (profile.IsObject)
            {
                long xp = profile["total_xp"].AsLong(0), coins = profile["coins"].AsLong(0);
                if (xp > save.TotalXp) { save.TotalXp = xp; changed = true; }
                if (coins > save.Coins) { save.Coins = coins; changed = true; }
                if (string.IsNullOrEmpty(save.Username) && !string.IsNullOrEmpty(profile["username"].AsString()))
                { save.Username = profile["username"].AsString(); changed = true; }
                if (string.IsNullOrEmpty(save.CharacterId) && !string.IsNullOrEmpty(profile["avatar"].AsString()))
                { save.CharacterId = profile["avatar"].AsString(); changed = true; }
            }
            foreach (var row in j["progress"].Items)
            {
                string adv = row["adventure_id"].AsString(), key = row["mission_key"].AsString();
                if (string.IsNullOrEmpty(adv) || string.IsNullOrEmpty(key)) continue;
                var records = save.ProgressFor(adv);
                if (!records.TryGetValue(key, out var rec)) { records[key] = rec = new MissionRecord(); changed = true; }
                bool passed = row["completed"].AsBool(false);
                int score = row["score"].AsInt(0), total = row["total"].AsInt(0), xp = row["xp_earned"].AsInt(0), coins = row["coins_earned"].AsInt(0);
                if (passed && !rec.Passed) { rec.Passed = true; changed = true; }
                if (score > rec.BestCorrect) { rec.BestCorrect = score; changed = true; }
                if (rec.Total == 0 && total > 0) rec.Total = total;
                if (xp > rec.BestXp) rec.BestXp = xp;
                if (coins > rec.BestCoins) rec.BestCoins = coins;
            }
            foreach (var a in j["achievements"].Items)
            {
                string type = a["achievement_type"].AsString();
                if (!string.IsNullOrEmpty(type) && !save.Achievements.ContainsKey(type))
                { save.Achievements[type] = a["unlocked_at"].AsString(""); changed = true; }
            }
            foreach (var c in j["claims"].Items)
            {
                string key = c.AsString();
                if (!string.IsNullOrEmpty(key) && !save.ClaimedRewards.Contains(key)) { save.ClaimedRewards.Add(key); changed = true; }
            }
            return changed;
        }

        private async Task<bool> DownloadAdventures(CancellationToken ct)
        {
            var list = await _client.Rest("GET", "adventures?select=id&user_id=eq." + Uri.EscapeDataString(_auth.UserId) + "&order=created_at.desc&limit=50", null, ct);
            if (!list.Ok) return false;
            bool changed = false;
            foreach (var row in list.Json.Items)
            {
                string id = row["id"].AsString();
                if (string.IsNullOrEmpty(id) || _library.Contains(id) || _library.IsDeleted(id)) continue;
                var adv = await FetchAdventure(id, ct);
                if (adv != null) { _library.Store(adv); changed = true; }
            }
            return changed;
        }

        public async Task<Adventure> FetchAdventure(string id, CancellationToken ct)
        {
            var r = await _client.Rest("GET", "adventures?select=id,adventure_data&id=eq." + Uri.EscapeDataString(id), null, ct);
            if (!r.Ok || r.Json.Count == 0) return null;
            try
            {
                var adv = AdventureCodec.FromJson(r.Json[0]["adventure_data"]);
                adv.Id = id;
                var v = AdventureValidator.Validate(adv);
                if (!v.IsValid) { Debug.LogWarning($"[Knowverse] Server adventure {id} failed validation: {v.Summary()}"); return null; }
                return adv;
            }
            catch (Exception e)
            {
                Debug.LogWarning($"[Knowverse] Server adventure {id} unreadable: {e.Message}");
                return null;
            }
        }
    }
}
