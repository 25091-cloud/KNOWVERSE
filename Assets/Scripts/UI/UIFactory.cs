using System;
using UnityEngine;
using UnityEngine.Events;
using UnityEngine.UI;

namespace Knowverse.UI
{
    public enum ButtonStyle { Primary, Secondary, Ghost, Danger, Success }

    /// <summary>Builds styled uGUI elements from code (no prefabs needed).</summary>
    public static class UIFactory
    {
        // ---------------------------------------------------------------- layout helpers
        public static RectTransform Rect(string name, Transform parent)
        {
            var go = new GameObject(name, typeof(RectTransform));
            go.layer = 5; // UI
            var rt = (RectTransform)go.transform;
            rt.SetParent(parent, false);
            return rt;
        }

        public static RectTransform Stretch(this RectTransform rt, float left = 0, float right = 0, float top = 0, float bottom = 0)
        {
            rt.anchorMin = Vector2.zero; rt.anchorMax = Vector2.one;
            rt.offsetMin = new Vector2(left, bottom); rt.offsetMax = new Vector2(-right, -top);
            return rt;
        }

        /// <summary>Anchors at a normalized point with a fixed size and pixel offset.</summary>
        public static RectTransform Anchor(this RectTransform rt, Vector2 anchor, Vector2 size, Vector2 offset, Vector2? pivot = null)
        {
            rt.anchorMin = rt.anchorMax = anchor;
            rt.pivot = pivot ?? anchor;
            rt.sizeDelta = size;
            rt.anchoredPosition = offset;
            return rt;
        }

        public static RectTransform Size(this RectTransform rt, float w, float h) { rt.sizeDelta = new Vector2(w, h); return rt; }

        public static LayoutElement Layout(this Component c, float minHeight = -1, float preferredHeight = -1, float flexibleWidth = -1, float preferredWidth = -1, float flexibleHeight = -1)
        {
            var le = c.GetComponent<LayoutElement>() ?? c.gameObject.AddComponent<LayoutElement>();
            le.minHeight = minHeight; le.preferredHeight = preferredHeight; le.flexibleWidth = flexibleWidth;
            le.preferredWidth = preferredWidth; le.flexibleHeight = flexibleHeight;
            return le;
        }

        public static VerticalLayoutGroup VStack(Transform parent, float spacing = 16, RectOffset padding = null, TextAnchor align = TextAnchor.UpperCenter, string name = "VStack")
        {
            var rt = Rect(name, parent);
            var v = rt.gameObject.AddComponent<VerticalLayoutGroup>();
            v.spacing = spacing; v.padding = padding ?? new RectOffset(0, 0, 0, 0); v.childAlignment = align;
            v.childControlWidth = true; v.childControlHeight = true; v.childForceExpandWidth = true; v.childForceExpandHeight = false;
            return v;
        }

        public static HorizontalLayoutGroup HStack(Transform parent, float spacing = 16, RectOffset padding = null, TextAnchor align = TextAnchor.MiddleCenter, string name = "HStack")
        {
            var rt = Rect(name, parent);
            var h = rt.gameObject.AddComponent<HorizontalLayoutGroup>();
            h.spacing = spacing; h.padding = padding ?? new RectOffset(0, 0, 0, 0); h.childAlignment = align;
            h.childControlWidth = true; h.childControlHeight = true; h.childForceExpandWidth = false; h.childForceExpandHeight = false;
            return h;
        }

        public static ContentSizeFitter FitHeight(this Component c)
        {
            var f = c.gameObject.GetComponent<ContentSizeFitter>() ?? c.gameObject.AddComponent<ContentSizeFitter>();
            f.verticalFit = ContentSizeFitter.FitMode.PreferredSize;
            return f;
        }

        // ---------------------------------------------------------------- visuals
        public static Image Image(Transform parent, Color color, Sprite sprite = null, string name = "Image", bool raycast = false)
        {
            var rt = Rect(name, parent);
            var img = rt.gameObject.AddComponent<Image>();
            img.sprite = sprite; img.color = color; img.raycastTarget = raycast;
            if (sprite != null && sprite.border.sqrMagnitude > 0) img.type = UnityEngine.UI.Image.Type.Sliced;
            return img;
        }

        /// <summary>Rounded glass panel with soft drop shadow.</summary>
        public static Image Panel(Transform parent, Color? color = null, string name = "Panel", bool shadow = true, bool raycast = true)
        {
            var rt = Rect(name, parent);
            if (shadow)
            {
                var sh = Image(rt, new Color(0, 0, 0, 0.5f), UISprites.Shadow, "Shadow");
                sh.rectTransform.Stretch(-18, -18, -12, -26);
                sh.GetComponent<RectTransform>().SetAsFirstSibling();
                var le = sh.gameObject.AddComponent<LayoutElement>(); le.ignoreLayout = true;
            }
            var img = rt.gameObject.AddComponent<Image>();
            img.sprite = UISprites.Rounded; img.type = UnityEngine.UI.Image.Type.Sliced; img.pixelsPerUnitMultiplier = 1.2f;
            img.color = color ?? UITheme.Panel; img.raycastTarget = raycast;
            return img;
        }

        /// <summary>A label. Uses <see cref="KvText"/>, which also displays Arabic (shaping + right-to-left order).
        /// Pass <paramref name="plain"/> for text an InputField edits: caret positions need the raw characters.</summary>
        public static Text Text(Transform parent, string text, int size = UITheme.BodySize, Color? color = null, TextAnchor align = TextAnchor.MiddleLeft,
            FontStyle style = FontStyle.Normal, string name = "Text", bool richText = false, bool plain = false)
        {
            var rt = Rect(name, parent);
            var t = plain ? rt.gameObject.AddComponent<Text>() : rt.gameObject.AddComponent<KvText>();
            // Alignment and rich-text mode before the text: KvText mirrors the alignment for right-to-left text.
            t.font = UITheme.Font; t.alignment = align; t.supportRichText = richText;
            t.fontSize = size; t.color = color ?? UITheme.Text; t.text = text ?? "";
            t.fontStyle = style; t.raycastTarget = false;
            t.horizontalOverflow = HorizontalWrapMode.Wrap; t.verticalOverflow = VerticalWrapMode.Overflow;
            t.lineSpacing = 1.05f;
            return t;
        }

        public static Shadow Outline(this Text t, Color? c = null, float d = 2f)
        {
            var s = t.gameObject.AddComponent<Shadow>();
            s.effectColor = c ?? new Color(0, 0, 0, 0.55f); s.effectDistance = new Vector2(d, -d);
            return s;
        }

        public static Image IconImage(Transform parent, Icon icon, Color color, float size = 48, string name = "Icon")
        {
            var img = Image(parent, color, UISprites.Get(icon), name);
            img.preserveAspect = true;
            img.rectTransform.sizeDelta = new Vector2(size, size);
            return img;
        }

        // ---------------------------------------------------------------- controls
        public static Button Button(Transform parent, string label, UnityAction onClick, ButtonStyle style = ButtonStyle.Primary, Icon? icon = null,
            int fontSize = UITheme.BodySize, string name = null)
        {
            var rt = Rect(name ?? "Button_" + label, parent);
            var img = rt.gameObject.AddComponent<Image>();
            img.sprite = UISprites.Rounded; img.type = UnityEngine.UI.Image.Type.Sliced; img.pixelsPerUnitMultiplier = 1.4f;
            Color bg, fg;
            switch (style)
            {
                case ButtonStyle.Primary: bg = UITheme.Gold; fg = UITheme.TextDark; break;
                case ButtonStyle.Danger: bg = UITheme.Danger; fg = Color.white; break;
                case ButtonStyle.Success: bg = UITheme.Success; fg = UITheme.TextDark; break;
                case ButtonStyle.Ghost: bg = new Color(1, 1, 1, 0.08f); fg = UITheme.Text; break;
                default: bg = UITheme.PanelLight; fg = UITheme.Text; break;
            }
            img.color = bg;
            var btn = rt.gameObject.AddComponent<Button>();
            var colors = btn.colors;
            colors.normalColor = Color.white; colors.highlightedColor = new Color(1.06f, 1.06f, 1.06f); colors.pressedColor = new Color(0.82f, 0.82f, 0.82f);
            colors.disabledColor = new Color(0.55f, 0.55f, 0.55f, 0.6f); colors.fadeDuration = 0.08f;
            btn.colors = colors;
            btn.targetGraphic = img;
            if (onClick != null) btn.onClick.AddListener(onClick);
            btn.onClick.AddListener(() => Audio.AudioManager.Instance?.PlayUi(Audio.Sfx.Click));
            rt.gameObject.AddComponent<PressScale>();

            var row = HStack(rt, 14, new RectOffset(28, 28, 8, 8));
            row.GetComponent<RectTransform>().Stretch();
            if (icon.HasValue) IconImage(row.transform, icon.Value, fg, fontSize * 1.25f).Layout(preferredHeight: fontSize * 1.25f, preferredWidth: fontSize * 1.25f);
            if (!string.IsNullOrEmpty(label))
            {
                var t = Text(row.transform, label, fontSize, fg, TextAnchor.MiddleCenter, FontStyle.Bold, "Label");
                t.horizontalOverflow = HorizontalWrapMode.Wrap;
            }
            btn.Layout(minHeight: UITheme.ButtonHeight, preferredHeight: UITheme.ButtonHeight);
            return btn;
        }

        public static Button IconButton(Transform parent, Icon icon, UnityAction onClick, float size = 96, Color? bg = null, Color? fg = null, string name = null)
        {
            var rt = Rect(name ?? "IconButton_" + icon, parent);
            rt.sizeDelta = new Vector2(size, size);
            var img = rt.gameObject.AddComponent<Image>();
            img.sprite = UISprites.Circle; img.color = bg ?? UITheme.Panel;
            var btn = rt.gameObject.AddComponent<Button>();
            btn.targetGraphic = img;
            if (onClick != null) btn.onClick.AddListener(onClick);
            btn.onClick.AddListener(() => Audio.AudioManager.Instance?.PlayUi(Audio.Sfx.Click));
            rt.gameObject.AddComponent<PressScale>();
            var ic = IconImage(rt, icon, fg ?? UITheme.Gold, size * 0.52f);
            ic.rectTransform.Anchor(new Vector2(0.5f, 0.5f), new Vector2(size * 0.52f, size * 0.52f), Vector2.zero);
            return btn;
        }

        public static void SetLabel(this Button b, string label)
        {
            var t = b.GetComponentInChildren<Text>();
            if (t) t.text = label;
        }

        public static ProgressBar ProgressBar(Transform parent, Color fill, float height = 22, string name = "Progress")
        {
            var rt = Rect(name, parent);
            rt.sizeDelta = new Vector2(200, height);
            var bg = rt.gameObject.AddComponent<Image>();
            bg.sprite = UISprites.Pill; bg.type = UnityEngine.UI.Image.Type.Sliced; bg.pixelsPerUnitMultiplier = 128f / height; bg.color = new Color(0, 0, 0, 0.45f);
            bg.raycastTarget = false;
            var fillImg = Image(rt, fill, UISprites.Pill, "Fill");
            fillImg.pixelsPerUnitMultiplier = 128f / height;
            var bar = rt.gameObject.AddComponent<ProgressBar>();
            bar.Init(fillImg.rectTransform);
            return bar;
        }

        public static InputField Input(Transform parent, string placeholder, bool multiline = false, int fontSize = UITheme.BodySize, string name = "Input")
        {
            var rt = Rect(name, parent);
            var img = rt.gameObject.AddComponent<Image>();
            img.sprite = UISprites.RoundedSmall; img.type = UnityEngine.UI.Image.Type.Sliced; img.color = new Color(1, 1, 1, 0.1f);
            var field = rt.gameObject.AddComponent<InputField>();
            var text = Text(rt, "", fontSize, UITheme.Text, multiline ? TextAnchor.UpperLeft : TextAnchor.MiddleLeft, FontStyle.Normal, "Text", plain: true);
            text.rectTransform.Stretch(24, 24, 14, 14);
            text.supportRichText = false;
            var ph = Text(rt, placeholder, fontSize, new Color(1, 1, 1, 0.35f), multiline ? TextAnchor.UpperLeft : TextAnchor.MiddleLeft, FontStyle.Italic, "Placeholder");
            ph.rectTransform.Stretch(24, 24, 14, 14);
            field.textComponent = text; field.placeholder = ph; field.targetGraphic = img;
            field.lineType = multiline ? InputField.LineType.MultiLineNewline : InputField.LineType.SingleLine;
            field.Layout(minHeight: multiline ? 180 : 92, preferredHeight: multiline ? 180 : 92);
            return field;
        }

        public static Slider Slider(Transform parent, float min, float max, float value, UnityAction<float> onChange, string name = "Slider")
        {
            var rt = Rect(name, parent);
            rt.sizeDelta = new Vector2(400, 56);
            var bg = Image(rt, new Color(0, 0, 0, 0.45f), UISprites.Pill, "Track");
            bg.rectTransform.Anchor(new Vector2(0.5f, 0.5f), Vector2.zero, Vector2.zero);
            bg.rectTransform.anchorMin = new Vector2(0, 0.5f); bg.rectTransform.anchorMax = new Vector2(1, 0.5f); bg.rectTransform.sizeDelta = new Vector2(0, 16);
            bg.pixelsPerUnitMultiplier = 8;
            var fillArea = Rect("FillArea", rt); fillArea.anchorMin = new Vector2(0, 0.5f); fillArea.anchorMax = new Vector2(1, 0.5f); fillArea.sizeDelta = new Vector2(0, 16);
            var fill = Image(fillArea, UITheme.Gold, UISprites.Pill, "Fill"); fill.pixelsPerUnitMultiplier = 8;
            fill.rectTransform.sizeDelta = Vector2.zero;
            var handleArea = Rect("HandleArea", rt); handleArea.Stretch(20, 20);
            var handle = Image(handleArea, Color.white, UISprites.Circle, "Handle", true);
            handle.rectTransform.sizeDelta = new Vector2(48, 48);
            var s = rt.gameObject.AddComponent<Slider>();
            s.fillRect = fill.rectTransform; s.handleRect = handle.rectTransform; s.targetGraphic = handle;
            s.minValue = min; s.maxValue = max; s.value = value;
            if (onChange != null) s.onValueChanged.AddListener(onChange);
            s.Layout(minHeight: 56, preferredHeight: 56, flexibleWidth: 1);
            return s;
        }

        /// <summary>Vertical scroll view; returns the content transform to add rows to.</summary>
        public static RectTransform ScrollList(Transform parent, out ScrollRect scroll, float spacing = 14, string name = "Scroll")
        {
            var rt = Rect(name, parent);
            scroll = rt.gameObject.AddComponent<ScrollRect>();
            var viewport = Rect("Viewport", rt); viewport.Stretch();
            var vpImg = viewport.gameObject.AddComponent<Image>(); vpImg.color = new Color(1, 1, 1, 0.003f);
            viewport.gameObject.AddComponent<RectMask2D>();
            var content = VStack(viewport, spacing, new RectOffset(4, 4, 4, 24), TextAnchor.UpperCenter, "Content");
            var crt = content.GetComponent<RectTransform>();
            crt.anchorMin = new Vector2(0, 1); crt.anchorMax = new Vector2(1, 1); crt.pivot = new Vector2(0.5f, 1); crt.sizeDelta = Vector2.zero;
            content.FitHeight();
            scroll.viewport = viewport; scroll.content = crt; scroll.horizontal = false; scroll.vertical = true;
            scroll.movementType = ScrollRect.MovementType.Elastic; scroll.scrollSensitivity = 30; scroll.inertia = true;
            return crt;
        }

        /// <summary>Segmented selector: tap to cycle through options with arrows.</summary>
        public static Stepper Stepper(Transform parent, string label, string[] options, int index, Action<int> onChange)
        {
            var row = HStack(parent, 12, new RectOffset(24, 12, 6, 6), TextAnchor.MiddleLeft, "Stepper_" + label);
            var bg = row.gameObject.AddComponent<Image>(); bg.sprite = UISprites.RoundedSmall; bg.type = UnityEngine.UI.Image.Type.Sliced; bg.color = UITheme.PanelSoft;
            row.childForceExpandWidth = false;
            var l = Text(row.transform, label, UITheme.SmallSize, UITheme.TextDim, TextAnchor.MiddleLeft, FontStyle.Normal, "Label");
            l.Layout(preferredWidth: 300, flexibleWidth: 0);
            var stepper = row.gameObject.AddComponent<Stepper>();
            var prev = IconButton(row.transform, Icon.Back, () => stepper.Step(-1), 72, new Color(1, 1, 1, 0.08f), UITheme.Gold);
            prev.Layout(preferredWidth: 72, preferredHeight: 72);
            var value = Text(row.transform, "", UITheme.BodySize, UITheme.Text, TextAnchor.MiddleCenter, FontStyle.Bold, "Value");
            value.Layout(flexibleWidth: 1, preferredHeight: 72);
            var next = IconButton(row.transform, Icon.Play, () => stepper.Step(1), 72, new Color(1, 1, 1, 0.08f), UITheme.Gold);
            next.Layout(preferredWidth: 72, preferredHeight: 72);
            row.Layout(minHeight: 88, preferredHeight: 88);
            stepper.Init(options, index, value, onChange);
            return stepper;
        }
    }

    /// <summary>Button press feedback (scale bounce).</summary>
    public sealed class PressScale : MonoBehaviour, UnityEngine.EventSystems.IPointerDownHandler, UnityEngine.EventSystems.IPointerUpHandler
    {
        private float _target = 1f;
        public void OnPointerDown(UnityEngine.EventSystems.PointerEventData e) => _target = 0.94f;
        public void OnPointerUp(UnityEngine.EventSystems.PointerEventData e) => _target = 1f;
        private void OnDisable() { _target = 1f; transform.localScale = Vector3.one; }
        private void Update()
        {
            float s = Mathf.Lerp(transform.localScale.x, _target, 1f - Mathf.Exp(-Time.unscaledDeltaTime * 25f));
            transform.localScale = new Vector3(s, s, 1);
        }
    }

    public sealed class ProgressBar : MonoBehaviour
    {
        private RectTransform _fill;
        private float _value, _shown;
        public bool Animate = true;

        public void Init(RectTransform fill)
        {
            _fill = fill;
            _fill.anchorMin = Vector2.zero; _fill.anchorMax = new Vector2(0, 1);
            _fill.offsetMin = Vector2.zero; _fill.offsetMax = Vector2.zero;
            Apply(0);
        }

        public float Value
        {
            get => _value;
            set { _value = Mathf.Clamp01(value); if (!Animate || !isActiveAndEnabled) { _shown = _value; Apply(_shown); } }
        }

        public void SetInstant(float v) { _value = _shown = Mathf.Clamp01(v); Apply(_shown); }

        private void Update()
        {
            if (Mathf.Abs(_shown - _value) < 0.0005f) return;
            _shown = Mathf.Lerp(_shown, _value, 1f - Mathf.Exp(-Time.unscaledDeltaTime * 8f));
            Apply(_shown);
        }

        private void Apply(float v)
        {
            if (!_fill) return;
            _fill.anchorMax = new Vector2(Mathf.Max(0.0001f, v), 1);
            _fill.gameObject.SetActive(v > 0.001f);
        }
    }

    public sealed class Stepper : MonoBehaviour
    {
        private string[] _options;
        private Text _value;
        private Action<int> _onChange;
        public int Index { get; private set; }

        public void Init(string[] options, int index, Text value, Action<int> onChange)
        {
            _options = options; _value = value; _onChange = onChange;
            Index = Mathf.Clamp(index, 0, options.Length - 1);
            _value.text = _options[Index];
        }

        public void Step(int d)
        {
            Index = (Index + d + _options.Length) % _options.Length;
            _value.text = _options[Index];
            _onChange?.Invoke(Index);
        }

        public void Set(int index) { Index = Mathf.Clamp(index, 0, _options.Length - 1); _value.text = _options[Index]; }
    }
}
