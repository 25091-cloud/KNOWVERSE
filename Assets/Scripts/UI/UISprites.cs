using System;
using System.Collections.Generic;
using UnityEngine;

namespace Knowverse.UI
{
    public enum Icon
    {
        Star, Coin, Gear, Map, User, Play, Plus, Close, Back, Lock, Check, Bolt, Flame, Trophy, Sparkle, Book, Chest, Jump, Hand, Run, Menu, Refresh, Trash, Globe, Cloud
    }

    /// <summary>
    /// Generates all UI sprites at runtime (rounded panels, circles, icons) with signed-distance antialiasing,
    /// so the UI needs no imported art and stays crisp at any resolution.
    /// </summary>
    public static class UISprites
    {
        private static Sprite _rounded, _roundedSmall, _circle, _ring, _shadow, _pill, _gradient;
        private static readonly Dictionary<Icon, Sprite> Icons = new Dictionary<Icon, Sprite>();

        public static Sprite Rounded => _rounded ? _rounded : (_rounded = RoundedRect(128, 36, 0));
        public static Sprite RoundedSmall => _roundedSmall ? _roundedSmall : (_roundedSmall = RoundedRect(64, 14, 0));
        public static Sprite Pill => _pill ? _pill : (_pill = RoundedRect(128, 63, 0));
        public static Sprite Shadow => _shadow ? _shadow : (_shadow = RoundedRect(128, 40, 18));
        public static Sprite Circle => _circle ? _circle : (_circle = Make(128, (x, y) => Fill(Len(x, y) - 0.5f, 128), Vector4.zero));
        public static Sprite Ring => _ring ? _ring : (_ring = Make(128, (x, y) => Fill(Mathf.Abs(Len(x, y) - 0.44f) - 0.05f, 128), Vector4.zero));
        public static Sprite VerticalGradient => _gradient ? _gradient : (_gradient = Make(64, (x, y) => y + 0.5f, Vector4.zero));

        public static Sprite Get(Icon icon)
        {
            if (Icons.TryGetValue(icon, out var s) && s) return s;
            s = Make(96, IconShape(icon), Vector4.zero);
            Icons[icon] = s;
            return s;
        }

        // --------------------------------------------------------------- generators
        private static Sprite RoundedRect(int size, float radius, float blur)
        {
            float half = size / 2f;
            Func<float, float, float> f = (x, y) =>
            {
                float px = Mathf.Abs(x * size) - (half - radius - blur), py = Mathf.Abs(y * size) - (half - radius - blur);
                float d = Mathf.Sqrt(Mathf.Max(px, 0) * Mathf.Max(px, 0) + Mathf.Max(py, 0) * Mathf.Max(py, 0)) + Mathf.Min(Mathf.Max(px, py), 0) - radius;
                if (blur > 0) return Mathf.Clamp01(1f - (d + blur) / (blur * 2f)) * 0.55f;
                return Mathf.Clamp01(0.5f - d);
            };
            float border = radius + blur + 2;
            return Make(size, f, new Vector4(border, border, border, border));
        }

        private static Sprite Make(int size, Func<float, float, float> coverage, Vector4 border)
        {
            var tex = new Texture2D(size, size, TextureFormat.RGBA32, false) { wrapMode = TextureWrapMode.Clamp, filterMode = FilterMode.Bilinear, name = "KV_UI" };
            var px = new Color32[size * size];
            for (int y = 0; y < size; y++)
                for (int x = 0; x < size; x++)
                {
                    float u = (x + 0.5f) / size - 0.5f, v = (y + 0.5f) / size - 0.5f;
                    byte a = (byte)(Mathf.Clamp01(coverage(u, v)) * 255);
                    px[y * size + x] = new Color32(255, 255, 255, a);
                }
            tex.SetPixels32(px);
            tex.Apply(false, true);
            return Sprite.Create(tex, new Rect(0, 0, size, size), new Vector2(0.5f, 0.5f), 100, 0, SpriteMeshType.FullRect, border);
        }

        private static float Len(float x, float y) => Mathf.Sqrt(x * x + y * y);
        /// <summary>Converts a signed distance (in unit space) to antialiased coverage.</summary>
        private static float Fill(float d, float size) => Mathf.Clamp01(0.5f - d * size);

        private static float Seg(float x, float y, float ax, float ay, float bx, float by)
        {
            float pax = x - ax, pay = y - ay, bax = bx - ax, bay = by - ay;
            float h = Mathf.Clamp01((pax * bax + pay * bay) / (bax * bax + bay * bay));
            return Len(pax - bax * h, pay - bay * h);
        }

        private static float Box(float x, float y, float hx, float hy, float r = 0)
        {
            float qx = Mathf.Abs(x) - hx + r, qy = Mathf.Abs(y) - hy + r;
            return Len(Mathf.Max(qx, 0), Mathf.Max(qy, 0)) + Mathf.Min(Mathf.Max(qx, qy), 0) - r;
        }

        private static float Polygon(float x, float y, Vector2[] pts)
        {
            float d = float.MaxValue; bool inside = false;
            for (int i = 0, j = pts.Length - 1; i < pts.Length; j = i++)
            {
                d = Mathf.Min(d, Seg(x, y, pts[i].x, pts[i].y, pts[j].x, pts[j].y));
                if ((pts[i].y > y) != (pts[j].y > y) && x < (pts[j].x - pts[i].x) * (y - pts[i].y) / (pts[j].y - pts[i].y) + pts[i].x) inside = !inside;
            }
            return inside ? -d : d;
        }

        private static Vector2[] StarPoints(float outer, float inner, int n, float rot = 90)
        {
            var pts = new Vector2[n * 2];
            for (int i = 0; i < n * 2; i++)
            {
                float a = (rot + i * 180f / n) * Mathf.Deg2Rad;
                float r = i % 2 == 0 ? outer : inner;
                pts[i] = new Vector2(Mathf.Cos(a) * r, Mathf.Sin(a) * r);
            }
            return pts;
        }

        private static readonly Vector2[] Star5 = StarPoints(0.44f, 0.19f, 5);
        private static readonly Vector2[] Star4 = StarPoints(0.44f, 0.13f, 4);
        private static readonly Vector2[] Tri = { new Vector2(-0.2f, -0.32f), new Vector2(-0.2f, 0.32f), new Vector2(0.32f, 0f) };
        private static readonly Vector2[] BoltPts = { new Vector2(0.06f, 0.44f), new Vector2(-0.22f, -0.02f), new Vector2(-0.01f, -0.02f), new Vector2(-0.08f, -0.44f), new Vector2(0.24f, 0.06f), new Vector2(0.03f, 0.06f) };
        private static readonly Vector2[] FlamePts = { new Vector2(0f, 0.44f), new Vector2(0.24f, 0.08f), new Vector2(0.26f, -0.18f), new Vector2(0.12f, -0.38f), new Vector2(-0.12f, -0.38f), new Vector2(-0.26f, -0.18f), new Vector2(-0.2f, 0.06f), new Vector2(-0.06f, 0.0f) };
        private static readonly Vector2[] UpArrow = { new Vector2(0, 0.4f), new Vector2(0.3f, 0.06f), new Vector2(0.11f, 0.06f), new Vector2(0.11f, -0.38f), new Vector2(-0.11f, -0.38f), new Vector2(-0.11f, 0.06f), new Vector2(-0.3f, 0.06f) };

        private static Func<float, float, float> IconShape(Icon icon)
        {
            const float S = 96f;
            switch (icon)
            {
                case Icon.Star: return (x, y) => Fill(Polygon(x, y, Star5), S);
                case Icon.Sparkle: return (x, y) => Fill(Polygon(x, y, Star4), S);
                case Icon.Coin: return (x, y) => Fill(Len(x, y) - 0.42f, S) - Fill(Mathf.Abs(Len(x, y) - 0.3f) - 0.025f, S) * 0.6f;
                case Icon.Play: return (x, y) => Fill(Polygon(x, y, Tri), S);
                case Icon.Plus: return (x, y) => Fill(Mathf.Min(Box(x, y, 0.38f, 0.07f, 0.06f), Box(x, y, 0.07f, 0.38f, 0.06f)), S);
                case Icon.Close: return (x, y) => Fill(Mathf.Min(Seg(x, y, -0.3f, -0.3f, 0.3f, 0.3f), Seg(x, y, -0.3f, 0.3f, 0.3f, -0.3f)) - 0.065f, S);
                case Icon.Back: return (x, y) => Fill(Mathf.Min(Seg(x, y, -0.28f, 0, 0.32f, 0), Mathf.Min(Seg(x, y, -0.28f, 0, -0.04f, 0.26f), Seg(x, y, -0.28f, 0, -0.04f, -0.26f))) - 0.065f, S);
                case Icon.Check: return (x, y) => Fill(Mathf.Min(Seg(x, y, -0.32f, 0.02f, -0.1f, -0.24f), Seg(x, y, -0.1f, -0.24f, 0.34f, 0.28f)) - 0.07f, S);
                case Icon.Lock:
                    return (x, y) => Mathf.Max(Fill(Box(x, y + 0.12f, 0.3f, 0.24f, 0.06f), S), Fill(Mathf.Max(Mathf.Abs(Len(x, y - 0.12f) - 0.17f) - 0.055f, -(y - 0.1f)), S)) - Fill(Len(x, y + 0.1f) - 0.06f, S);
                case Icon.Bolt: return (x, y) => Fill(Polygon(x, y, BoltPts), S);
                case Icon.Flame: return (x, y) => Fill(Polygon(x, y, FlamePts) - 0.02f, S);
                case Icon.Jump: return (x, y) => Fill(Polygon(x, y, UpArrow), S);
                case Icon.User: return (x, y) => Mathf.Max(Fill(Len(x, y - 0.17f) - 0.17f, S), Fill(Mathf.Max(Len(x, y + 0.38f) - 0.34f, -(y + 0.42f) + 0.0f), S) * (y < 0.0f ? 1 : 0));
                case Icon.Gear:
                    return (x, y) =>
                    {
                        float a = Mathf.Atan2(y, x), r = Len(x, y);
                        float teeth = 0.34f + 0.07f * Mathf.Clamp(Mathf.Cos(a * 8) * 3f, -1f, 1f);
                        return Fill(r - teeth, S) - Fill(r - 0.13f, S);
                    };
                case Icon.Map:
                    return (x, y) => Fill(Box(x, y, 0.36f, 0.3f, 0.04f), S) - Fill(Mathf.Min(Mathf.Abs(x + 0.12f), Mathf.Abs(x - 0.12f)) - 0.025f, S) * 0.7f;
                case Icon.Trophy:
                    return (x, y) => Mathf.Max(Mathf.Max(Fill(Mathf.Max(Len(x, y - 0.12f) - 0.28f, y - 0.36f), S), Fill(Box(x, y + 0.3f, 0.2f, 0.06f), S)),
                        Mathf.Max(Fill(Box(x, y + 0.14f, 0.05f, 0.14f), S), Fill(Mathf.Abs(Len(x, y - 0.18f) - 0.34f) - 0.04f, S) * (y > 0.04f && y < 0.3f ? 1 : 0)));
                case Icon.Book:
                    return (x, y) => Fill(Box(x - 0.18f, y, 0.16f, 0.32f, 0.03f), S) + Fill(Box(x + 0.18f, y, 0.16f, 0.32f, 0.03f), S);
                case Icon.Chest:
                    return (x, y) => Mathf.Max(Fill(Box(x, y + 0.1f, 0.36f, 0.22f, 0.04f), S), Fill(Box(x, y - 0.2f, 0.36f, 0.1f, 0.1f), S)) - Fill(Box(x, y + 0.02f, 0.06f, 0.07f), S);
                case Icon.Hand:
                    return (x, y) => Mathf.Max(Fill(Box(x, y + 0.12f, 0.24f, 0.22f, 0.1f), S),
                        Mathf.Max(Fill(Box(x - 0.15f, y - 0.16f, 0.06f, 0.2f, 0.06f), S), Mathf.Max(Fill(Box(x, y - 0.2f, 0.06f, 0.24f, 0.06f), S), Fill(Box(x + 0.15f, y - 0.15f, 0.06f, 0.2f, 0.06f), S))));
                case Icon.Run:
                    return (x, y) => Mathf.Max(Fill(Len(x - 0.1f, y - 0.3f) - 0.09f, S), Fill(Mathf.Min(Seg(x, y, 0.05f, 0.15f, -0.05f, -0.1f), Mathf.Min(Seg(x, y, -0.05f, -0.1f, 0.15f, -0.38f), Mathf.Min(Seg(x, y, -0.05f, -0.1f, -0.25f, -0.3f), Seg(x, y, 0.05f, 0.1f, -0.22f, 0.05f)))) - 0.055f, S));
                case Icon.Menu:
                    return (x, y) => Fill(Mathf.Min(Box(x, y - 0.22f, 0.34f, 0.05f, 0.05f), Mathf.Min(Box(x, y, 0.34f, 0.05f, 0.05f), Box(x, y + 0.22f, 0.34f, 0.05f, 0.05f))), S);
                case Icon.Refresh:
                    return (x, y) => Mathf.Max(Fill(Mathf.Abs(Len(x, y) - 0.28f) - 0.055f, S) * (Mathf.Atan2(y, x) > -1.2f || x < 0 ? 1 : 0),
                        Fill(Polygon(x, y, new[] { new Vector2(0.18f, -0.08f), new Vector2(0.42f, -0.08f), new Vector2(0.3f, -0.32f) }), S));
                case Icon.Trash:
                    return (x, y) => Mathf.Max(Fill(Box(x, y + 0.08f, 0.24f, 0.3f, 0.04f), S), Fill(Box(x, y - 0.3f, 0.34f, 0.04f), S));
                case Icon.Globe:
                    return (x, y) => Fill(Abs(Len(x, y) - 0.38f) - 0.045f, S) + Fill(Mathf.Abs(Len(x * 2.2f, y) - 0.38f) - 0.05f, S) * 0.8f + Fill(Mathf.Abs(y) - 0.03f, S) * (Len(x, y) < 0.38f ? 0.9f : 0);
                case Icon.Cloud:
                    return (x, y) => Fill(Mathf.Min(Mathf.Min(Len(x + 0.15f, y + 0.05f) - 0.18f, Len(x - 0.08f, y - 0.06f) - 0.24f), Box(x, y + 0.14f, 0.36f, 0.1f, 0.1f)), S);
                default: return (x, y) => Fill(Len(x, y) - 0.4f, S);
            }
        }

        private static float Abs(float v) => Mathf.Abs(v);
    }
}
