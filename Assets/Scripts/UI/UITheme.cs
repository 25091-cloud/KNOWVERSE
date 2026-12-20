using UnityEngine;

namespace Knowverse.UI
{
    /// <summary>Stylized fantasy palette: deep night-blue glass panels with warm gold accents.</summary>
    public static class UITheme
    {
        public static readonly Color Panel = new Color(0.07f, 0.09f, 0.18f, 0.90f);
        public static readonly Color PanelLight = new Color(0.13f, 0.16f, 0.30f, 0.92f);
        public static readonly Color PanelSoft = new Color(1f, 1f, 1f, 0.06f);
        public static readonly Color Overlay = new Color(0.02f, 0.03f, 0.08f, 0.72f);
        public static readonly Color Gold = new Color(0.99f, 0.78f, 0.30f);
        public static readonly Color GoldDark = new Color(0.78f, 0.52f, 0.12f);
        public static readonly Color Accent = new Color(0.40f, 0.70f, 1.00f);
        public static readonly Color Violet = new Color(0.55f, 0.42f, 0.95f);
        public static readonly Color Success = new Color(0.30f, 0.82f, 0.48f);
        public static readonly Color Danger = new Color(0.94f, 0.36f, 0.38f);
        public static readonly Color Warning = new Color(1.00f, 0.66f, 0.26f);
        public static readonly Color Text = new Color(0.96f, 0.95f, 0.92f);
        public static readonly Color TextDim = new Color(0.72f, 0.75f, 0.85f);
        public static readonly Color TextDark = new Color(0.10f, 0.08f, 0.05f);
        public static readonly Color Xp = new Color(0.45f, 0.85f, 1.00f);
        public static readonly Color Coin = new Color(1.00f, 0.82f, 0.30f);

        public const int TitleSize = 64;
        public const int HeadingSize = 42;
        public const int BodySize = 32;
        public const int SmallSize = 26;
        public const int TinySize = 22;
        public const float ButtonHeight = 104f;

        // OS fonts tried per character, in order: Latin UI fonts first, then fonts with Arabic glyphs
        // (including the Arabic presentation forms that KvText produces). Android ships Roboto and Noto Naskh Arabic.
        private static readonly string[] OsFontCandidates =
        {
            "Roboto", "Noto Sans", "Segoe UI", "Helvetica Neue", "Arial",
            "Noto Naskh Arabic", "Noto Naskh Arabic UI", "Noto Sans Arabic", "Noto Sans Arabic UI", "Droid Arabic Naskh",
            "Geeza Pro", "Tahoma", "Arial Unicode MS",
        };

        private static Font _font;
        public static Font Font
        {
            get
            {
                if (_font) return _font;
                // 1. A font the project ships (optional): Resources/Knowverse/Fonts/KnowverseUI (.ttf/.otf).
                _font = Resources.Load<Font>("Knowverse/Fonts/KnowverseUI");
                // 2. Installed OS fonts, so Arabic adventures render on devices (only names that really exist).
                if (!_font) _font = CreateOsFont();
                // 3. Unity's built-in font (Latin only). Unity 2022.2+ ships LegacyRuntime.ttf; older versions Arial.ttf.
                if (!_font) _font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
                if (!_font) _font = Resources.GetBuiltinResource<Font>("Arial.ttf");
                return _font;
            }
        }

        private static Font CreateOsFont()
        {
            try
            {
                var installed = new System.Collections.Generic.HashSet<string>(Font.GetOSInstalledFontNames(), System.StringComparer.OrdinalIgnoreCase);
                var names = new System.Collections.Generic.List<string>();
                bool hasLatin = false;
                foreach (var n in OsFontCandidates)
                {
                    if (!installed.Contains(n)) continue;
                    names.Add(n);
                    if (n == "Roboto" || n == "Noto Sans" || n == "Segoe UI" || n == "Helvetica Neue" || n == "Arial") hasLatin = true;
                }
                if (!hasLatin || names.Count < 2) return null; // keep the built-in font unless Arabic coverage is gained
                return Font.CreateDynamicFontFromOSFont(names.ToArray(), BodySize);
            }
            catch (System.Exception e)
            {
                Debug.LogWarning("[Knowverse] OS font lookup failed, using the built-in font: " + e.Message);
                return null;
            }
        }
    }
}
