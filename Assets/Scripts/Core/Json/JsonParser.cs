using System;
using System.Globalization;
using System.Text;

namespace Knowverse.Core.Json
{
    public sealed class JsonParseException : Exception
    {
        public int Position { get; }
        public JsonParseException(string message, int position) : base($"{message} (at character {position})") { Position = position; }
    }

    /// <summary>
    /// Strict RFC 8259 JSON parser with defensive limits (depth, size) so malformed or hostile
    /// AI/network payloads fail cleanly instead of crashing the game.
    /// </summary>
    public static class JsonParser
    {
        public const int MaxDepth = 64;
        public const int MaxLength = 4 * 1024 * 1024;

        public static JsonValue Parse(string text)
        {
            if (text == null) throw new JsonParseException("Input is null", 0);
            if (text.Length > MaxLength) throw new JsonParseException("Input exceeds maximum size", 0);
            int pos = 0;
            SkipWhitespace(text, ref pos);
            if (pos < text.Length && text[pos] == '\uFEFF') { pos++; SkipWhitespace(text, ref pos); }
            var value = ParseValue(text, ref pos, 0);
            SkipWhitespace(text, ref pos);
            if (pos != text.Length) throw new JsonParseException("Unexpected trailing characters", pos);
            return value;
        }

        public static bool TryParse(string text, out JsonValue value, out string error)
        {
            try
            {
                value = Parse(text);
                error = null;
                return true;
            }
            catch (JsonParseException e)
            {
                value = JsonValue.Null;
                error = e.Message;
                return false;
            }
        }

        /// <summary>
        /// Extracts the outermost JSON object from text that may be wrapped in markdown fences or prose.
        /// Returns null when no object-like span is present.
        /// </summary>
        public static string ExtractObject(string text)
        {
            if (string.IsNullOrEmpty(text)) return null;
            int start = text.IndexOf('{');
            int end = text.LastIndexOf('}');
            if (start < 0 || end <= start) return null;
            return text.Substring(start, end - start + 1);
        }

        private static void SkipWhitespace(string s, ref int pos)
        {
            while (pos < s.Length)
            {
                char c = s[pos];
                if (c == ' ' || c == '\t' || c == '\n' || c == '\r') pos++;
                else break;
            }
        }

        private static JsonValue ParseValue(string s, ref int pos, int depth)
        {
            if (depth > MaxDepth) throw new JsonParseException("Maximum nesting depth exceeded", pos);
            SkipWhitespace(s, ref pos);
            if (pos >= s.Length) throw new JsonParseException("Unexpected end of input", pos);
            char c = s[pos];
            switch (c)
            {
                case '{': return ParseObject(s, ref pos, depth);
                case '[': return ParseArray(s, ref pos, depth);
                case '"': return JsonValue.From(ParseString(s, ref pos));
                case 't': ExpectLiteral(s, ref pos, "true"); return JsonValue.From(true);
                case 'f': ExpectLiteral(s, ref pos, "false"); return JsonValue.From(false);
                case 'n': ExpectLiteral(s, ref pos, "null"); return JsonValue.Null;
                default:
                    if (c == '-' || (c >= '0' && c <= '9')) return ParseNumber(s, ref pos);
                    throw new JsonParseException($"Unexpected character '{c}'", pos);
            }
        }

        private static void ExpectLiteral(string s, ref int pos, string literal)
        {
            if (string.CompareOrdinal(s, pos, literal, 0, literal.Length) != 0)
                throw new JsonParseException($"Expected '{literal}'", pos);
            pos += literal.Length;
        }

        private static JsonValue ParseObject(string s, ref int pos, int depth)
        {
            var obj = JsonValue.NewObject();
            pos++; // {
            SkipWhitespace(s, ref pos);
            if (pos < s.Length && s[pos] == '}') { pos++; return obj; }
            while (true)
            {
                SkipWhitespace(s, ref pos);
                if (pos >= s.Length || s[pos] != '"') throw new JsonParseException("Expected property name", pos);
                string key = ParseString(s, ref pos);
                SkipWhitespace(s, ref pos);
                if (pos >= s.Length || s[pos] != ':') throw new JsonParseException("Expected ':'", pos);
                pos++;
                var value = ParseValue(s, ref pos, depth + 1);
                obj.Set(key, value);
                SkipWhitespace(s, ref pos);
                if (pos >= s.Length) throw new JsonParseException("Unterminated object", pos);
                if (s[pos] == ',') { pos++; continue; }
                if (s[pos] == '}') { pos++; return obj; }
                throw new JsonParseException("Expected ',' or '}'", pos);
            }
        }

        private static JsonValue ParseArray(string s, ref int pos, int depth)
        {
            var arr = JsonValue.NewArray();
            pos++; // [
            SkipWhitespace(s, ref pos);
            if (pos < s.Length && s[pos] == ']') { pos++; return arr; }
            while (true)
            {
                arr.Add(ParseValue(s, ref pos, depth + 1));
                SkipWhitespace(s, ref pos);
                if (pos >= s.Length) throw new JsonParseException("Unterminated array", pos);
                if (s[pos] == ',') { pos++; continue; }
                if (s[pos] == ']') { pos++; return arr; }
                throw new JsonParseException("Expected ',' or ']'", pos);
            }
        }

        private static string ParseString(string s, ref int pos)
        {
            pos++; // opening quote
            var sb = new StringBuilder();
            while (true)
            {
                if (pos >= s.Length) throw new JsonParseException("Unterminated string", pos);
                char c = s[pos++];
                if (c == '"') return sb.ToString();
                if (c == '\\')
                {
                    if (pos >= s.Length) throw new JsonParseException("Unterminated escape", pos);
                    char e = s[pos++];
                    switch (e)
                    {
                        case '"': sb.Append('"'); break;
                        case '\\': sb.Append('\\'); break;
                        case '/': sb.Append('/'); break;
                        case 'b': sb.Append('\b'); break;
                        case 'f': sb.Append('\f'); break;
                        case 'n': sb.Append('\n'); break;
                        case 'r': sb.Append('\r'); break;
                        case 't': sb.Append('\t'); break;
                        case 'u':
                            if (pos + 4 > s.Length) throw new JsonParseException("Invalid unicode escape", pos);
                            if (!int.TryParse(s.Substring(pos, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out int code))
                                throw new JsonParseException("Invalid unicode escape", pos);
                            sb.Append((char)code);
                            pos += 4;
                            break;
                        default: throw new JsonParseException($"Invalid escape '\\{e}'", pos - 1);
                    }
                }
                else
                {
                    if (c < 0x20) throw new JsonParseException("Control character in string", pos - 1);
                    sb.Append(c);
                }
            }
        }

        private static JsonValue ParseNumber(string s, ref int pos)
        {
            int start = pos;
            if (s[pos] == '-') pos++;
            if (pos >= s.Length) throw new JsonParseException("Invalid number", start);
            if (s[pos] == '0') pos++;
            else if (s[pos] >= '1' && s[pos] <= '9') { while (pos < s.Length && char.IsDigit(s[pos])) pos++; }
            else throw new JsonParseException("Invalid number", start);
            if (pos < s.Length && s[pos] == '.')
            {
                pos++;
                if (pos >= s.Length || !char.IsDigit(s[pos])) throw new JsonParseException("Invalid fraction", pos);
                while (pos < s.Length && char.IsDigit(s[pos])) pos++;
            }
            if (pos < s.Length && (s[pos] == 'e' || s[pos] == 'E'))
            {
                pos++;
                if (pos < s.Length && (s[pos] == '+' || s[pos] == '-')) pos++;
                if (pos >= s.Length || !char.IsDigit(s[pos])) throw new JsonParseException("Invalid exponent", pos);
                while (pos < s.Length && char.IsDigit(s[pos])) pos++;
            }
            var text = s.Substring(start, pos - start);
            if (!double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out double d))
                throw new JsonParseException("Invalid number", start);
            return JsonValue.From(d);
        }
    }
}
