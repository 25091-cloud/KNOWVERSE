using Knowverse.Core.Json;
using UnityEngine;

namespace Knowverse.Data
{
    /// <summary>
    /// Public client configuration loaded from Resources/Knowverse/KnowverseConfig.json.
    /// Only PUBLIC values belong here (project URL + publishable/anon key). The Claude API key lives
    /// exclusively in the Supabase Edge Function secrets and is never shipped in the game.
    /// </summary>
    public sealed class KnowverseConfig
    {
        public string SupabaseUrl = "";
        public string SupabaseAnonKey = "";
        public string GenerateFunction = "generate-adventure";
        public bool AllowAnonymousAuth = true;
        public int GenerationConcurrency = 3;

        public bool BackendConfigured =>
            !string.IsNullOrWhiteSpace(SupabaseUrl) && SupabaseUrl.StartsWith("https://") && !string.IsNullOrWhiteSpace(SupabaseAnonKey);

        public static KnowverseConfig Load()
        {
            var cfg = new KnowverseConfig();
            var asset = Resources.Load<TextAsset>("Knowverse/KnowverseConfig");
            if (asset == null)
            {
                Debug.LogWarning("[Knowverse] Resources/Knowverse/KnowverseConfig.json not found - running offline.");
                return cfg;
            }
            if (!JsonParser.TryParse(asset.text, out var json, out var error))
            {
                Debug.LogError("[Knowverse] KnowverseConfig.json is invalid: " + error);
                return cfg;
            }
            cfg.SupabaseUrl = (json["supabaseUrl"].AsString("") ?? "").Trim().TrimEnd('/');
            cfg.SupabaseAnonKey = (json["supabaseAnonKey"].AsString("") ?? "").Trim();
            cfg.GenerateFunction = json["generateFunction"].AsString("generate-adventure");
            cfg.AllowAnonymousAuth = json["allowAnonymousAuth"].AsBool(true);
            cfg.GenerationConcurrency = Mathf.Clamp(json["generationConcurrency"].AsInt(3), 1, 4);
            if (!cfg.BackendConfigured) Debug.Log("[Knowverse] Supabase not configured - offline mode (starter adventure only).");
            return cfg;
        }
    }
}
