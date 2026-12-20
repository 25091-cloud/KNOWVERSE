using System.Text;
using Knowverse.Core.Typography;
using UnityEngine;
using UnityEngine.UI;

namespace Knowverse.UI
{
    /// <summary>
    /// uGUI Text that can display Arabic (and other right-to-left scripts). uGUI draws characters one by one, left to
    /// right, with no shaping, so Arabic would appear as disconnected letters in reverse order. When the text contains
    /// right-to-left characters this component:
    ///   1. shapes it into contextual presentation forms (logical order is kept, so layout measures the real glyphs),
    ///   2. at mesh generation, finds the line breaks for the current width on the shaped text,
    ///   3. reorders every line visually (right-to-left runs reversed, numbers and Latin words kept left to right),
    ///   4. mirrors left/right alignment for right-to-left paragraphs.
    /// Text without right-to-left characters behaves exactly like a normal Text. Rich-text tags are removed from
    /// right-to-left strings (their colour comes from the component colour instead).
    /// </summary>
    public sealed class KvText : Text
    {
        private bool _rtl;
        private bool _mirrored;
        private TextGenerator _breaker;

        public override string text
        {
            set
            {
                string v = value ?? "";
                bool rtl = RtlText.ContainsRtl(v);
                if (rtl)
                {
                    if (supportRichText) v = RtlText.StripTags(v);
                    v = RtlText.Shape(v);
                }
                bool paragraphRtl = rtl && (RtlText.FirstStrongIsRtl(v) ?? false);
                if (paragraphRtl != _mirrored)
                {
                    alignment = MirrorAlignment(alignment);
                    _mirrored = paragraphRtl;
                }
                if (_rtl != rtl) { _rtl = rtl; SetVerticesDirty(); }
                base.text = v;
            }
        }

        private static TextAnchor MirrorAlignment(TextAnchor a)
        {
            switch (a)
            {
                case TextAnchor.UpperLeft: return TextAnchor.UpperRight;
                case TextAnchor.UpperRight: return TextAnchor.UpperLeft;
                case TextAnchor.MiddleLeft: return TextAnchor.MiddleRight;
                case TextAnchor.MiddleRight: return TextAnchor.MiddleLeft;
                case TextAnchor.LowerLeft: return TextAnchor.LowerRight;
                case TextAnchor.LowerRight: return TextAnchor.LowerLeft;
                default: return a;
            }
        }

        protected override void OnPopulateMesh(VertexHelper toFill)
        {
            if (!_rtl || font == null)
            {
                base.OnPopulateMesh(toFill);
                return;
            }
            string logical = m_Text;
            m_Text = ToVisual(logical);
            try { base.OnPopulateMesh(toFill); }
            finally { m_Text = logical; }
        }

        /// <summary>Line-breaks the shaped logical text for the current rect, then reorders each line.</summary>
        private string ToVisual(string logical)
        {
            bool wrap = horizontalOverflow == HorizontalWrapMode.Wrap;
            var extents = rectTransform.rect.size;
            var settings = GetGenerationSettings(extents);
            if (_breaker == null) _breaker = new TextGenerator();

            var sb = new StringBuilder(logical.Length + 8);
            var paragraphs = logical.Split('\n');
            bool previousDir = false;
            for (int p = 0; p < paragraphs.Length; p++)
            {
                string para = paragraphs[p];
                bool dir = RtlText.FirstStrongIsRtl(para) ?? previousDir;
                previousDir = dir;
                if (p > 0) sb.Append('\n');

                if (!wrap || extents.x <= 0f || para.Length == 0)
                {
                    sb.Append(RtlText.ReorderLine(para, dir));
                    continue;
                }
                // Glyph widths do not depend on order, so breaks found on the logical text fit the visual lines.
                _breaker.Populate(para, settings);
                var lines = _breaker.lines;
                for (int i = 0; i < lines.Count; i++)
                {
                    int start = Mathf.Clamp(lines[i].startCharIdx, 0, para.Length);
                    int end = i + 1 < lines.Count ? Mathf.Clamp(lines[i + 1].startCharIdx, start, para.Length) : para.Length;
                    string line = para.Substring(start, end - start).TrimEnd(' ', '\n', '\r');
                    if (i > 0) sb.Append('\n');
                    sb.Append(RtlText.ReorderLine(line, dir));
                }
            }
            return sb.ToString();
        }
    }
}
