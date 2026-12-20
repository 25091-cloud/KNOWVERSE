using System;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Knowverse.Core.Json;
using Knowverse.Data;
using UnityEngine;
using UnityEngine.Networking;

namespace Knowverse.Backend
{
    public sealed class HttpResult
    {
        public long Status;
        public string Text = "";
        public bool NetworkError;
        public bool Cancelled;
        public string ErrorMessage;
        public bool Ok => !NetworkError && !Cancelled && Status >= 200 && Status < 300;

        public JsonValue Json
        {
            get
            {
                if (_json != null) return _json;
                if (string.IsNullOrEmpty(Text) || !JsonParser.TryParse(Text, out _json, out _)) _json = JsonValue.Null;
                return _json;
            }
        }
        private JsonValue _json;

        /// <summary>Best human-readable error from GoTrue / PostgREST / our Edge Function error envelopes.</summary>
        public string Describe()
        {
            if (Cancelled) return "Cancelled.";
            if (NetworkError) return "No connection to the server. Check your internet connection and try again.";
            var j = Json;
            string msg = j["error"]["message"].AsString() ?? j["error_description"].AsString() ?? j["msg"].AsString()
                         ?? j["message"].AsString() ?? (j["error"].IsString ? j["error"].AsString() : null);
            if (!string.IsNullOrEmpty(msg)) return msg;
            if (Status == 429) return "Too many requests - please wait a moment and try again.";
            if (Status >= 500) return "The server had a problem. Please try again.";
            return ErrorMessage ?? $"Request failed ({Status}).";
        }
    }

    /// <summary>
    /// Minimal async Supabase REST client on UnityWebRequest (Auth, PostgREST, RPC, Edge Functions).
    /// Only the public anon key is used here; privileged work happens server-side.
    /// </summary>
    public sealed class SupabaseClient
    {
        private readonly KnowverseConfig _config;
        public string AccessToken { get; set; }
        public bool Configured => _config.BackendConfigured;
        public string Url => _config.SupabaseUrl;

        public SupabaseClient(KnowverseConfig config) => _config = config;

        public Task<HttpResult> Auth(string method, string path, JsonValue body, CancellationToken ct = default, bool withUserToken = false) =>
            Send(method, "/auth/v1/" + path, body, withUserToken, ct, 20);

        public Task<HttpResult> Rest(string method, string pathAndQuery, JsonValue body = null, CancellationToken ct = default, string prefer = null) =>
            Send(method, "/rest/v1/" + pathAndQuery, body, true, ct, 25, prefer);

        public Task<HttpResult> Rpc(string function, JsonValue args, CancellationToken ct = default) =>
            Send("POST", "/rest/v1/rpc/" + function, args ?? JsonValue.NewObject(), true, ct, 25);

        /// <summary>Edge Functions can take a while (AI generation), hence the long timeout.</summary>
        public Task<HttpResult> Function(string name, JsonValue body, CancellationToken ct = default, int timeoutSeconds = 150) =>
            Send("POST", "/functions/v1/" + name, body, true, ct, timeoutSeconds);

        public async Task<HttpResult> Send(string method, string path, JsonValue body, bool withUserToken, CancellationToken ct, int timeoutSeconds, string prefer = null)
        {
            var result = new HttpResult();
            if (!Configured) { result.NetworkError = true; result.ErrorMessage = "Online features are not configured."; return result; }
            using (var req = new UnityWebRequest(_config.SupabaseUrl + path, method))
            {
                if (body != null) req.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(JsonWriter.Write(body)));
                req.downloadHandler = new DownloadHandlerBuffer();
                req.timeout = timeoutSeconds;
                req.SetRequestHeader("Content-Type", "application/json");
                req.SetRequestHeader("Accept", "application/json");
                req.SetRequestHeader("apikey", _config.SupabaseAnonKey);
                // The user's access token goes in Authorization. Without one, only a legacy (JWT) anon key may be
                // sent there too: the newer sb_publishable_ keys are not JWTs and are rejected in that header.
                string bearer = withUserToken && !string.IsNullOrEmpty(AccessToken) ? AccessToken
                    : _config.SupabaseAnonKey.StartsWith("eyJ") ? _config.SupabaseAnonKey : null;
                if (bearer != null) req.SetRequestHeader("Authorization", "Bearer " + bearer);
                if (prefer != null) req.SetRequestHeader("Prefer", prefer);

                var tcs = new TaskCompletionSource<bool>();
                var op = req.SendWebRequest();
                op.completed += _ => tcs.TrySetResult(true);
                using (ct.Register(() => { try { req.Abort(); } catch { /* already finished */ } tcs.TrySetResult(true); }))
                    await tcs.Task;

                if (ct.IsCancellationRequested) { result.Cancelled = true; return result; }
                result.Status = req.responseCode;
                result.Text = req.downloadHandler?.text ?? "";
                if (req.result == UnityWebRequest.Result.ConnectionError || req.result == UnityWebRequest.Result.DataProcessingError || req.responseCode == 0)
                {
                    result.NetworkError = true;
                    result.ErrorMessage = req.error;
                }
                if (!result.Ok && Debug.isDebugBuild)
                    Debug.LogWarning($"[Knowverse] {method} {path} -> {result.Status} {req.error} {Truncate(result.Text, 400)}");
                return result;
            }
        }

        private static string Truncate(string s, int n) => s == null || s.Length <= n ? s : s.Substring(0, n) + "…";
    }
}
