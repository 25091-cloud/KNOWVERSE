using System.Collections.Generic;
using System.Text;

namespace Knowverse.Core.Typography
{
    /// <summary>
    /// Arabic shaping and right-to-left ordering for renderers that draw characters left to right one by one
    /// (Unity's uGUI Text does no shaping and no bidi).
    ///
    /// <see cref="Shape"/> replaces Arabic letters with their contextual presentation forms (isolated, initial,
    /// medial, final) and lam-alef ligatures, in logical order. <see cref="ReorderLine"/> then turns one already
    /// wrapped line into visual order: right-to-left runs are reversed (brackets mirrored) and placed according to
    /// the paragraph direction, while left-to-right runs (Latin words, numbers) keep their order. This is a compact
    /// subset of the Unicode bidi algorithm that covers ordinary sentences mixing Arabic, numbers and Latin words.
    /// </summary>
    public static class RtlText
    {
        // Presentation forms: isolated, final, initial, medial (0 = the form does not exist).
        private struct Forms
        {
            public char Iso, Fin, Ini, Med;
            public bool Dual => Ini != 0;
        }

        private static readonly Dictionary<char, Forms> Table = BuildTable();

        private static Dictionary<char, Forms> BuildTable()
        {
            var t = new Dictionary<char, Forms>();
            void R(char c, int iso) => t[c] = new Forms { Iso = (char)iso, Fin = (char)(iso + 1) };
            void D(char c, int iso) => t[c] = new Forms { Iso = (char)iso, Fin = (char)(iso + 1), Ini = (char)(iso + 2), Med = (char)(iso + 3) };

            t['\u0621'] = new Forms { Iso = '\uFE80' }; // hamza: never joins
            R('\u0622', 0xFE81); R('\u0623', 0xFE83); R('\u0624', 0xFE85); R('\u0625', 0xFE87);
            D('\u0626', 0xFE89); R('\u0627', 0xFE8D); D('\u0628', 0xFE8F); R('\u0629', 0xFE93);
            D('\u062A', 0xFE95); D('\u062B', 0xFE99); D('\u062C', 0xFE9D); D('\u062D', 0xFEA1);
            D('\u062E', 0xFEA5); R('\u062F', 0xFEA9); R('\u0630', 0xFEAB); R('\u0631', 0xFEAD);
            R('\u0632', 0xFEAF); D('\u0633', 0xFEB1); D('\u0634', 0xFEB5); D('\u0635', 0xFEB9);
            D('\u0636', 0xFEBD); D('\u0637', 0xFEC1); D('\u0638', 0xFEC5); D('\u0639', 0xFEC9);
            D('\u063A', 0xFECD); D('\u0641', 0xFED1); D('\u0642', 0xFED5); D('\u0643', 0xFED9);
            D('\u0644', 0xFEDD); D('\u0645', 0xFEE1); D('\u0646', 0xFEE5); D('\u0647', 0xFEE9);
            R('\u0648', 0xFEED); R('\u0649', 0xFEEF); D('\u064A', 0xFEF1);
            // Tatweel joins on both sides and keeps its shape.
            t['\u0640'] = new Forms { Iso = '\u0640', Fin = '\u0640', Ini = '\u0640', Med = '\u0640' };
            // Letters used in Persian, Urdu and Maghrebi names (Presentation Forms-A).
            R('\u0671', 0xFB50); D('\u067E', 0xFB56); D('\u0686', 0xFB7A); R('\u0698', 0xFB8A);
            D('\u06A9', 0xFB8E); D('\u06AF', 0xFB92); D('\u06CC', 0xFBFC);
            return t;
        }

        private static char LamAlef(char alef, bool final)
        {
            int baseCode;
            switch (alef)
            {
                case '\u0622': baseCode = 0xFEF5; break; // lam + alef with madda
                case '\u0623': baseCode = 0xFEF7; break; // lam + alef with hamza above
                case '\u0625': baseCode = 0xFEF9; break; // lam + alef with hamza below
                case '\u0627': baseCode = 0xFEFB; break; // lam + alef
                default: return '\0';
            }
            return (char)(baseCode + (final ? 1 : 0));
        }

        /// <summary>Optional diacritics (harakat, Quranic marks). Dropped by <see cref="Shape"/>: a renderer without
        /// mark positioning would draw them beside, not above, their letter.</summary>
        public static bool IsMark(char c) =>
            (c >= '\u064B' && c <= '\u065F') || c == '\u0670' || (c >= '\u06D6' && c <= '\u06ED') || (c >= '\u0610' && c <= '\u061A');

        /// <summary>Characters written right to left (Arabic and Hebrew blocks, including presentation forms).</summary>
        public static bool IsRtl(char c) =>
            (c >= '\u0590' && c <= '\u08FF' && !IsArabicDigit(c)) || (c >= '\uFB1D' && c <= '\uFDFF') || (c >= '\uFE70' && c <= '\uFEFF');

        private static bool IsArabicDigit(char c) => (c >= '\u0660' && c <= '\u0669') || (c >= '\u06F0' && c <= '\u06F9');
        private static bool IsDigit(char c) => (c >= '0' && c <= '9') || IsArabicDigit(c);
        private static bool IsLtrStrong(char c) => !IsRtl(c) && char.IsLetter(c);

        public static bool ContainsRtl(string s)
        {
            if (string.IsNullOrEmpty(s)) return false;
            foreach (char c in s) if (IsRtl(c)) return true;
            return false;
        }

        /// <summary>Paragraph direction from its first strong character (Unicode rules P2/P3). Null when it has none.</summary>
        public static bool? FirstStrongIsRtl(string paragraph)
        {
            if (paragraph == null) return null;
            foreach (char c in paragraph)
            {
                if (IsRtl(c)) return true;
                if (IsLtrStrong(c)) return false;
            }
            return null;
        }

        /// <summary>Contextual shaping in logical order. Text without Arabic letters is returned unchanged.</summary>
        public static string Shape(string s)
        {
            if (!ContainsRtl(s)) return s ?? "";
            var src = new List<char>(s.Length);
            foreach (char c in s) if (!IsMark(c)) src.Add(c);

            var sb = new StringBuilder(src.Count);
            for (int i = 0; i < src.Count; i++)
            {
                char c = src[i];
                if (!Table.TryGetValue(c, out var f)) { sb.Append(c); continue; }

                bool joinsPrev = i > 0 && Table.TryGetValue(src[i - 1], out var pf) && pf.Dual && f.Fin != 0;
                // Lam followed by an alef becomes one ligature glyph.
                if (c == '\u0644' && i + 1 < src.Count)
                {
                    char lig = LamAlef(src[i + 1], joinsPrev);
                    if (lig != '\0') { sb.Append(lig); i++; continue; }
                }
                bool joinsNext = f.Dual && i + 1 < src.Count && Table.TryGetValue(src[i + 1], out var nf) && nf.Fin != 0;
                char shaped = joinsPrev && joinsNext ? f.Med : joinsPrev ? f.Fin : joinsNext ? f.Ini : f.Iso;
                sb.Append(shaped != 0 ? shaped : c);
            }
            return sb.ToString();
        }

        private static char Mirror(char c)
        {
            switch (c)
            {
                case '(': return ')';
                case ')': return '(';
                case '[': return ']';
                case ']': return '[';
                case '{': return '}';
                case '}': return '{';
                case '<': return '>';
                case '>': return '<';
                case '\u00AB': return '\u00BB';
                case '\u00BB': return '\u00AB';
                default: return c;
            }
        }

        /// <summary>
        /// Visual order of one line (no line breaks inside) for a paragraph of the given direction.
        /// Numbers and Latin words stay left to right; neutrals (spaces, punctuation) take the direction of the
        /// strong characters around them, or the paragraph direction when those differ.
        /// </summary>
        public static string ReorderLine(string line, bool paragraphRtl)
        {
            if (string.IsNullOrEmpty(line)) return line ?? "";
            if (!ContainsRtl(line) && !paragraphRtl) return line;
            int n = line.Length;
            var rtl = new bool[n];
            var known = new bool[n];
            for (int i = 0; i < n; i++)
            {
                char c = line[i];
                if (IsRtl(c)) { rtl[i] = true; known[i] = true; }
                else if (IsLtrStrong(c) || IsDigit(c)) { rtl[i] = false; known[i] = true; }
            }
            // Digits glued to a number (1,000 or 3.5 or 12:30) stay inside the number.
            for (int i = 1; i < n - 1; i++)
            {
                if (!known[i] && (line[i] == '.' || line[i] == ',' || line[i] == ':') && IsDigit(line[i - 1]) && IsDigit(line[i + 1]))
                { rtl[i] = false; known[i] = true; }
            }
            // Resolve neutrals: same strong direction on both sides -> that direction, otherwise the paragraph's.
            // Numbers count as right-to-left for this purpose inside right-to-left paragraphs (rule N1).
            for (int i = 0; i < n; i++)
            {
                if (known[i]) continue;
                int j = i;
                while (j < n && !known[j]) j++;
                bool? before = i > 0 ? StrongDir(line, rtl, i - 1, paragraphRtl) : (bool?)null;
                bool? after = j < n ? StrongDir(line, rtl, j, paragraphRtl) : (bool?)null;
                bool dir = before.HasValue && after.HasValue && before.Value == after.Value ? before.Value : paragraphRtl;
                for (int k = i; k < j; k++) { rtl[k] = dir; known[k] = true; }
                i = j - 1;
            }

            // Split into runs and lay them out.
            var runs = new List<(int start, int length, bool rtl)>();
            for (int i = 0; i < n;)
            {
                int j = i + 1;
                while (j < n && rtl[j] == rtl[i]) j++;
                runs.Add((i, j - i, rtl[i]));
                i = j;
            }
            if (paragraphRtl) runs.Reverse();
            var sb = new StringBuilder(n);
            foreach (var r in runs)
            {
                if (!r.rtl) { sb.Append(line, r.start, r.length); continue; }
                for (int k = r.start + r.length - 1; k >= r.start; k--) sb.Append(Mirror(line[k]));
            }
            return sb.ToString();
        }

        private static bool StrongDir(string line, bool[] rtl, int index, bool paragraphRtl)
        {
            if (paragraphRtl && IsDigit(line[index])) return true;
            return rtl[index];
        }

        /// <summary>Removes uGUI rich-text tags (b, i, size, color, material, quad).</summary>
        public static string StripTags(string s)
        {
            if (string.IsNullOrEmpty(s) || s.IndexOf('<') < 0) return s ?? "";
            var sb = new StringBuilder(s.Length);
            for (int i = 0; i < s.Length; i++)
            {
                if (s[i] == '<')
                {
                    int close = s.IndexOf('>', i + 1);
                    if (close > i)
                    {
                        string tag = s.Substring(i + 1, close - i - 1).TrimStart('/').ToLowerInvariant();
                        if (tag == "b" || tag == "i" || tag.StartsWith("size") || tag.StartsWith("color") ||
                            tag.StartsWith("material") || tag.StartsWith("quad"))
                        {
                            i = close;
                            continue;
                        }
                    }
                }
                sb.Append(s[i]);
            }
            return sb.ToString();
        }

        /// <summary>
        /// Shapes and orders text that will be displayed without wrapping (every '\n' is a hard line break).
        /// For wrapped text, shape first, find the line breaks on the shaped logical text, then reorder each line.
        /// </summary>
        public static string ToVisual(string logical)
        {
            if (!ContainsRtl(logical)) return logical ?? "";
            var lines = Shape(logical).Split('\n');
            bool previous = false;
            for (int i = 0; i < lines.Length; i++)
            {
                bool dir = FirstStrongIsRtl(lines[i]) ?? previous;
                previous = dir;
                lines[i] = ReorderLine(lines[i], dir);
            }
            return string.Join("\n", lines);
        }
    }
}
