using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using Knowverse.Backend;
using Knowverse.Core.Data;
using Knowverse.Core.Json;
using UnityEngine;

namespace Knowverse.AI
{
    public sealed class GenerationProgress
    {
        public float Ratio;
        public string Stage;
        public string Detail;
    }

    public sealed class GenerationException : Exception
    {
        public bool Retryable { get; }
        public string Code { get; }
        public GenerationException(string message, bool retryable, string code = null) : base(message) { Retryable = retryable; Code = code; }
    }

    /// <summary>
    /// AI World Creator client. The game NEVER talks to Claude directly and holds no AI key: it calls the
    /// `generate-adventure` Supabase Edge Function, which authenticates the player, calls Claude with a strict JSON
    /// schema, validates the result and stores it. The adventure is built in steps (outline → one call per level →
    /// finalize) so no single request runs into Edge Function time limits. The returned JSON is data only - it is
    /// validated again here and nothing from it is ever executed.
    /// </summary>
    public sealed class AdventureGenerator
    {
        private readonly SupabaseClient _client;
        private readonly AuthService _auth;
        private readonly string _function;
        private readonly int _concurrency;

        public AdventureGenerator(SupabaseClient client, AuthService auth, string functionName, int concurrency)
        {
            _client = client; _auth = auth; _function = functionName; _concurrency = Mathf.Clamp(concurrency, 1, 4);
        }

        public async Task<Adventure> GenerateAsync(AdventureRequest request, IProgress<GenerationProgress> progress, CancellationToken ct)
        {
            var errors = request.Validate();
            if (errors.Count > 0) throw new GenerationException(string.Join("\n", errors), false, "invalid_request");
            if (!_client.Configured) throw new GenerationException("Online features are not configured in this build (see Documentation/SETUP.md).", false, "not_configured");
            if (!_auth.SignedIn) throw new GenerationException("Please sign in (or play as guest) to create adventures.", false, "not_signed_in");

            Report(progress, 0.03f, "Designing your adventure", "Planning levels and learning objectives…");
            var start = await Call(JsonValue.NewObject().Set("action", "start").Set("request", request.ToJsonValue()), ct);
            string generationId = start["generationId"].AsString();
            var outline = start["outline"];
            int levelCount = outline["levels"].Count;
            if (string.IsNullOrEmpty(generationId) || levelCount == 0)
                throw new GenerationException("The server returned an incomplete outline. Please try again.", true, "bad_outline");
            Report(progress, 0.15f, "Outline ready: " + outline["title"].AsString("Your adventure"), $"Writing {levelCount} levels…");

            // Levels in parallel (bounded), each with its own retries. Everything runs on Unity's main-thread
            // synchronization context (UnityWebRequest requirement); "parallel" here means overlapping requests.
            int done = 0;
            using (var gate = new SemaphoreSlim(_concurrency))
            {
                var tasks = new List<Task>();
                for (int i = 0; i < levelCount; i++)
                {
                    int index = i;
                    tasks.Add(GenerateLevel(gate, generationId, index, ct, () =>
                    {
                        done++;
                        Report(progress, 0.15f + 0.7f * done / levelCount, "Writing levels", $"{done} of {levelCount} levels written…");
                    }));
                }
                await Task.WhenAll(tasks);
            }

            Report(progress, 0.9f, "Checking every question", "Validating answers and explanations…");
            var fin = await Call(JsonValue.NewObject().Set("action", "finalize").Set("generationId", generationId), ct);
            string adventureId = fin["adventureId"].AsString();
            Adventure adv;
            try { adv = AdventureCodec.FromJson(fin["adventure"]); }
            catch (Exception e) { throw new GenerationException("The adventure data could not be read: " + e.Message, true, "malformed"); }
            if (!string.IsNullOrEmpty(adventureId)) adv.Id = adventureId;
            if (string.IsNullOrEmpty(adv.Id)) adv.Id = Guid.NewGuid().ToString();
            adv.Source = "ai";
            var v = AdventureValidator.Validate(adv);
            if (!v.IsValid)
            {
                Debug.LogWarning("[Knowverse] Generated adventure rejected:\n" + v.Summary());
                throw new GenerationException("The generated adventure did not pass validation. Please try again.", true, "validation_failed");
            }
            Report(progress, 1f, "Adventure ready!", adv.Title);
            return adv;
        }

        private async Task GenerateLevel(SemaphoreSlim gate, string generationId, int index, CancellationToken ct, Action onDone)
        {
            await gate.WaitAsync(ct);
            try
            {
                await Call(JsonValue.NewObject().Set("action", "level").Set("generationId", generationId).Set("levelIndex", index), ct);
            }
            finally { gate.Release(); }
            onDone();
        }

        /// <summary>One Edge Function call with retries for transient failures (network, 429, 5xx).</summary>
        private async Task<JsonValue> Call(JsonValue body, CancellationToken ct)
        {
            GenerationException last = null;
            for (int attempt = 0; attempt < 3; attempt++)
            {
                ct.ThrowIfCancellationRequested();
                if (attempt > 0) await Task.Delay(attempt == 1 ? 2000 : 6000, ct);
                await _auth.EnsureValidAsync(ct);
                var r = await _client.Function(_function, body, ct);
                if (r.Cancelled) throw new OperationCanceledException(ct);
                if (r.Ok)
                {
                    var j = r.Json;
                    if (j.IsObject && !j.Has("error")) return j;
                    last = new GenerationException("The server sent an unreadable response.", true, "malformed");
                    continue;
                }
                var err = r.Json["error"];
                bool retryable = r.NetworkError || r.Status == 429 || r.Status >= 500 || err["retryable"].AsBool(false);
                last = new GenerationException(Friendly(r, err), retryable, err["code"].AsString(r.NetworkError ? "network" : r.Status.ToString()));
                if (!retryable) throw last;
            }
            throw last ?? new GenerationException("Generation failed.", true);
        }

        private static string Friendly(HttpResult r, JsonValue err)
        {
            string code = err["code"].AsString("");
            switch (code)
            {
                case "rate_limited": return "You've reached today's adventure creation limit. Try again tomorrow, or play one of your saved adventures.";
                case "unauthorized": return "Your session expired. Please sign in again.";
                case "ai_refused": return "The AI could not create an adventure for this subject. Try rephrasing it.";
                case "ai_unavailable": return "The AI service is busy right now. Please try again in a minute.";
                case "not_configured": return "The server's AI key is not configured yet (see Documentation/SETUP.md).";
            }
            if (r.Status == 401) return "Your session expired. Please sign in again.";
            return r.Describe();
        }

        private static void Report(IProgress<GenerationProgress> p, float ratio, string stage, string detail) =>
            p?.Report(new GenerationProgress { Ratio = ratio, Stage = stage, Detail = detail });
    }
}
