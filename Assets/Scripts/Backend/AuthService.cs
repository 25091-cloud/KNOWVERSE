using System;
using System.Threading;
using System.Threading.Tasks;
using Knowverse.Core.Json;
using UnityEngine;

namespace Knowverse.Backend
{
    public sealed class AuthSession
    {
        public string AccessToken = "", RefreshToken = "", UserId = "", Email = "";
        public long ExpiresAt;
        public bool IsAnonymous;

        public JsonValue ToJson() => JsonValue.NewObject().Set("access_token", AccessToken).Set("refresh_token", RefreshToken)
            .Set("user_id", UserId).Set("email", Email).Set("expires_at", ExpiresAt).Set("is_anonymous", IsAnonymous);

        public static AuthSession FromJson(JsonValue j) => new AuthSession
        {
            AccessToken = j["access_token"].AsString(""), RefreshToken = j["refresh_token"].AsString(""),
            UserId = j["user_id"].AsString(""), Email = j["email"].AsString(""), ExpiresAt = j["expires_at"].AsLong(0),
            IsAnonymous = j["is_anonymous"].AsBool(false),
        };
    }

    public sealed class AuthResult
    {
        public bool Success;
        public bool NeedsEmailConfirmation;
        public string Message;
        public static AuthResult Fail(string msg) => new AuthResult { Message = msg };
    }

    /// <summary>Supabase Auth (GoTrue): guest (anonymous), email sign-up / sign-in, token refresh and sign-out.</summary>
    public sealed class AuthService
    {
        private const string PrefKey = "kv_auth_session";
        private readonly SupabaseClient _client;
        public AuthSession Session { get; private set; }
        public bool SignedIn => Session != null && !string.IsNullOrEmpty(Session.AccessToken);
        public bool IsGuest => SignedIn && Session.IsAnonymous;
        public string UserId => Session?.UserId;

        public AuthService(SupabaseClient client) => _client = client;

        private static long Now => DateTimeOffset.UtcNow.ToUnixTimeSeconds();

        /// <summary>Restores the stored session and refreshes it if it expired. Offline keeps the stored session.</summary>
        public async Task RestoreAsync(CancellationToken ct = default)
        {
            var raw = PlayerPrefs.GetString(PrefKey, "");
            if (string.IsNullOrEmpty(raw) || !JsonParser.TryParse(raw, out var j, out _)) return;
            Session = AuthSession.FromJson(j);
            _client.AccessToken = Session.AccessToken;
            if (Session.ExpiresAt - Now < 120) await RefreshAsync(ct);
            GameEvents.RaiseAuthChanged();
        }

        /// <summary>Call before authenticated requests; refreshes the access token shortly before it expires.</summary>
        public async Task<bool> EnsureValidAsync(CancellationToken ct = default)
        {
            if (!SignedIn) return false;
            if (Session.ExpiresAt - Now > 60) return true;
            return await RefreshAsync(ct);
        }

        private async Task<bool> RefreshAsync(CancellationToken ct)
        {
            if (Session == null || string.IsNullOrEmpty(Session.RefreshToken)) return false;
            var r = await _client.Auth("POST", "token?grant_type=refresh_token", JsonValue.NewObject().Set("refresh_token", Session.RefreshToken), ct);
            if (r.Ok) { Accept(r.Json); return true; }
            if (!r.NetworkError && r.Status >= 400 && r.Status < 500)
            {
                // Refresh token revoked/expired: the player must sign in again.
                Debug.LogWarning("[Knowverse] Session expired: " + r.Describe());
                Clear();
            }
            return false;
        }

        public async Task<AuthResult> SignInAnonymouslyAsync(CancellationToken ct = default)
        {
            var r = await _client.Auth("POST", "signup", JsonValue.NewObject().Set("data", JsonValue.NewObject()), ct);
            if (!r.Ok)
            {
                string msg = r.Describe();
                if (msg.IndexOf("anonymous", StringComparison.OrdinalIgnoreCase) >= 0)
                    msg = "Guest accounts are disabled on this server. Please create an account with email.";
                return AuthResult.Fail(msg);
            }
            Accept(r.Json);
            return new AuthResult { Success = true };
        }

        public async Task<AuthResult> SignUpAsync(string email, string password, string username, CancellationToken ct = default)
        {
            var body = JsonValue.NewObject().Set("email", email.Trim()).Set("password", password)
                .Set("data", JsonValue.NewObject().Set("username", username ?? ""));
            var r = await _client.Auth("POST", "signup", body, ct);
            if (!r.Ok) return AuthResult.Fail(r.Describe());
            if (r.Json["access_token"].IsNull)
                return new AuthResult { NeedsEmailConfirmation = true, Message = "Check your email to confirm your account, then sign in." };
            Accept(r.Json);
            return new AuthResult { Success = true };
        }

        public async Task<AuthResult> SignInAsync(string email, string password, CancellationToken ct = default)
        {
            var r = await _client.Auth("POST", "token?grant_type=password", JsonValue.NewObject().Set("email", email.Trim()).Set("password", password), ct);
            if (!r.Ok) return AuthResult.Fail(r.Status == 400 ? "Wrong email or password (or the email is not confirmed yet)." : r.Describe());
            Accept(r.Json);
            return new AuthResult { Success = true };
        }

        /// <summary>Turns a guest account into an email account, keeping all progress.</summary>
        public async Task<AuthResult> UpgradeGuestAsync(string email, string password, CancellationToken ct = default)
        {
            if (!IsGuest) return AuthResult.Fail("Only guest accounts can be upgraded.");
            await EnsureValidAsync(ct);
            var r = await _client.Auth("PUT", "user", JsonValue.NewObject().Set("email", email.Trim()).Set("password", password), ct, true);
            if (!r.Ok) return AuthResult.Fail(r.Describe());
            return new AuthResult { Success = true, NeedsEmailConfirmation = true, Message = "Check your email to confirm the address. Your progress is kept." };
        }

        public async Task SignOutAsync()
        {
            if (SignedIn)
            {
                try { await _client.Auth("POST", "logout", null, default, true); }
                catch (Exception e) { Debug.LogWarning(e.Message); }
            }
            Clear();
        }

        private void Accept(JsonValue j)
        {
            var user = j["user"];
            Session = new AuthSession
            {
                AccessToken = j["access_token"].AsString(""),
                RefreshToken = j["refresh_token"].AsString(""),
                ExpiresAt = j.Has("expires_at") ? j["expires_at"].AsLong(0) : Now + j["expires_in"].AsLong(3600),
                UserId = user["id"].AsString(""),
                Email = user["email"].AsString(""),
                IsAnonymous = user["is_anonymous"].AsBool(false),
            };
            _client.AccessToken = Session.AccessToken;
            PlayerPrefs.SetString(PrefKey, JsonWriter.Write(Session.ToJson()));
            PlayerPrefs.Save();
            GameEvents.RaiseAuthChanged();
        }

        private void Clear()
        {
            Session = null;
            _client.AccessToken = null;
            PlayerPrefs.DeleteKey(PrefKey);
            PlayerPrefs.Save();
            GameEvents.RaiseAuthChanged();
        }
    }
}
