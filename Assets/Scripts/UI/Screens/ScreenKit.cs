using System;
using Knowverse.Core.Progression;
using UnityEngine;
using UnityEngine.Events;
using UnityEngine.UI;

namespace Knowverse.UI
{
    /// <summary>Shared building blocks for full-screen menus.</summary>
    public static class ScreenKit
    {
        public static Image Backdrop(RectTransform root, float alpha = 0.78f)
        {
            var bg = UIFactory.Image(root, new Color(0.03f, 0.04f, 0.10f, alpha), null, "Backdrop", true);
            bg.rectTransform.Stretch();
            var glow = UIFactory.Image(root, new Color(0.35f, 0.25f, 0.75f, 0.18f), UISprites.VerticalGradient, "Glow");
            glow.rectTransform.Stretch();
            return bg;
        }

        /// <summary>Title bar with an optional back button; returns the header rect.</summary>
        public static RectTransform Header(RectTransform root, string title, UnityAction onBack, string subtitle = null)
        {
            var header = UIFactory.Rect("Header", root);
            header.anchorMin = new Vector2(0, 1); header.anchorMax = new Vector2(1, 1); header.pivot = new Vector2(0.5f, 1);
            header.sizeDelta = new Vector2(0, 150); header.anchoredPosition = Vector2.zero;
            float x = 48;
            if (onBack != null)
            {
                var back = UIFactory.IconButton(header, Icon.Back, onBack, 100, UITheme.PanelLight, UITheme.Gold, "Back");
                back.GetComponent<RectTransform>().Anchor(new Vector2(0, 0.5f), new Vector2(100, 100), new Vector2(48, -6), new Vector2(0, 0.5f));
                x = 176;
            }
            var t = UIFactory.Text(header, title, UITheme.TitleSize - 8, UITheme.Gold, TextAnchor.MiddleLeft, FontStyle.Bold, "Title");
            t.rectTransform.Stretch(x, 40, subtitle != null ? 18 : 30, subtitle != null ? 58 : 30);
            t.Outline();
            if (subtitle != null)
            {
                var s = UIFactory.Text(header, subtitle, UITheme.SmallSize, UITheme.TextDim, TextAnchor.MiddleLeft, FontStyle.Normal, "Subtitle");
                s.rectTransform.Stretch(x, 40, 92, 14);
            }
            return header;
        }

        /// <summary>Scrollable content area under the header.</summary>
        public static RectTransform Body(RectTransform root, out ScrollRect scroll, float maxWidth = 1500, float top = 160, float bottom = 40)
        {
            var area = UIFactory.Rect("BodyArea", root);
            area.Stretch(60, 60, top, bottom);
            var holder = UIFactory.Rect("Holder", area);
            holder.anchorMin = new Vector2(0.5f, 0); holder.anchorMax = new Vector2(0.5f, 1);
            holder.sizeDelta = new Vector2(maxWidth, 0); holder.anchoredPosition = Vector2.zero;
            var content = UIFactory.ScrollList(holder, out scroll, 22);
            ((RectTransform)scroll.transform).Stretch();
            return content;
        }

        public static Image Card(Transform parent, Color? color = null, int padding = 32, float spacing = 14, string name = "Card")
        {
            var card = UIFactory.Panel(parent, color ?? UITheme.Panel, name, false, false);
            var v = card.gameObject.AddComponent<VerticalLayoutGroup>();
            v.padding = new RectOffset(padding, padding, padding - 6, padding - 6); v.spacing = spacing;
            v.childControlWidth = true; v.childControlHeight = true; v.childForceExpandHeight = false; v.childForceExpandWidth = true;
            return card;
        }

        public static Text Label(Transform parent, string text, int size = UITheme.BodySize, Color? color = null, FontStyle style = FontStyle.Normal, TextAnchor align = TextAnchor.UpperLeft)
        {
            var t = UIFactory.Text(parent, text, size, color ?? UITheme.Text, align, style, "Label", true);
            return t;
        }

        /// <summary>Icon + value pill (coins, XP, streak...).</summary>
        public static Text Stat(Transform parent, Icon icon, Color color, string value, float height = 72)
        {
            var row = UIFactory.HStack(parent, 10, new RectOffset(18, 24, 6, 6), TextAnchor.MiddleLeft, "Stat");
            var bg = row.gameObject.AddComponent<Image>();
            bg.sprite = UISprites.Pill; bg.type = Image.Type.Sliced; bg.color = new Color(0, 0, 0, 0.35f); bg.pixelsPerUnitMultiplier = 128f / height;
            UIFactory.IconImage(row.transform, icon, color, height * 0.6f).Layout(preferredWidth: height * 0.6f, preferredHeight: height * 0.6f);
            var t = UIFactory.Text(row.transform, value, UITheme.BodySize, UITheme.Text, TextAnchor.MiddleLeft, FontStyle.Bold, "Value");
            t.horizontalOverflow = HorizontalWrapMode.Overflow;
            row.Layout(minHeight: height, preferredHeight: height);
            return t;
        }

        public static string Percent(float r) => Mathf.RoundToInt(Mathf.Clamp01(r) * 100f) + "%";

        public static string XpLine(PlayerSave s)
        {
            int level = s.PlayerLevel;
            long into = s.TotalXp - ProgressionRules.CumulativeXpForLevel(level);
            return level >= ProgressionRules.MaxPlayerLevel ? "MAX LEVEL" : $"{into} / {ProgressionRules.XpToNextLevel(level)} XP";
        }

        public static void SetInteractable(Button b, bool on)
        {
            if (b) b.interactable = on;
        }

        public static void Clear(Transform t)
        {
            for (int i = t.childCount - 1; i >= 0; i--) UnityEngine.Object.Destroy(t.GetChild(i).gameObject);
        }

        /// <summary>A bordered chip (status labels like "Completed", "Locked").</summary>
        public static Text Chip(Transform parent, string text, Color color)
        {
            var row = UIFactory.HStack(parent, 6, new RectOffset(18, 18, 4, 4), TextAnchor.MiddleCenter, "Chip");
            var bg = row.gameObject.AddComponent<Image>();
            bg.sprite = UISprites.Pill; bg.type = Image.Type.Sliced; bg.color = new Color(color.r, color.g, color.b, 0.22f); bg.pixelsPerUnitMultiplier = 2.5f;
            var t = UIFactory.Text(row.transform, text, UITheme.TinySize, color, TextAnchor.MiddleCenter, FontStyle.Bold);
            t.horizontalOverflow = HorizontalWrapMode.Overflow;
            row.Layout(minHeight: 46, preferredHeight: 46);
            return t;
        }

        public static void Run(Action a)
        {
            try { a(); }
            catch (Exception e) { Debug.LogException(e); GameEvents.RaiseToast("Something went wrong: " + e.Message, ToastKind.Error); }
        }
    }
}
