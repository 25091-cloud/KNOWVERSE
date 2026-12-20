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

        private static Font _font;
        public static Font Font
        {
            get
            {
                if (_font) return _font;
                // Unity 2022.2+ ships LegacyRuntime.ttf; older versions use Arial.ttf.
                _font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
                if (!_font) _font = Resources.GetBuiltinResource<Font>("Arial.ttf");
                return _font;
            }
        }
    }
}
