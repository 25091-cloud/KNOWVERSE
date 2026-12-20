using System;
using System.Globalization;
using System.Text;

namespace Knowverse.Core.Json
{
    public static class JsonWriter
    {
        public static string Write(JsonValue value, bool pretty = false)
        {
            var sb = new StringBuilder(256);
            WriteValue(sb, value ?? JsonValue.Null, pretty, 0);
            return sb.ToString();
        }

        private static void Indent(StringBuilder sb, int level)
        {
            sb.Append('\n');
            sb.Append(' ', level * 2);
        }

        private static void WriteValue(StringBuilder sb, JsonValue v, bool pretty, int level)
        {
            switch (v.Type)
            {
                case JsonType.Null: sb.Append("null"); break;
                case JsonType.Bool: sb.Append(v.AsBool() ? "true" : "false"); break;
                case JsonType.Number:
                    double d = v.AsDouble();
                    if (double.IsNaN(d) || double.IsInfinity(d)) { sb.Append("0"); break; }
                    if (Math.Abs(d - Math.Round(d)) < 1e-9 && Math.Abs(d) < 9e15)
                        sb.Append(((long)Math.Round(d)).ToString(CultureInfo.InvariantCulture));
                    else
                        sb.Append(d.ToString("R", CultureInfo.InvariantCulture));
                    break;
                case JsonType.String: WriteString(sb, v.AsString()); break;
                case JsonType.Array:
                    sb.Append('[');
                    for (int i = 0; i < v.Count; i++)
                    {
                        if (i > 0) sb.Append(',');
                        if (pretty) Indent(sb, level + 1);
                        WriteValue(sb, v[i], pretty, level + 1);
                    }
                    if (pretty && v.Count > 0) Indent(sb, level);
                    sb.Append(']');
                    break;
                case JsonType.Object:
                    sb.Append('{');
                    int n = 0;
                    foreach (var kv in v.Properties)
                    {
                        if (n++ > 0) sb.Append(',');
                        if (pretty) Indent(sb, level + 1);
                        WriteString(sb, kv.Key);
                        sb.Append(pretty ? ": " : ":");
                        WriteValue(sb, kv.Value, pretty, level + 1);
                    }
                    if (pretty && n > 0) Indent(sb, level);
                    sb.Append('}');
                    break;
            }
        }

        public static void WriteString(StringBuilder sb, string s)
        {
            sb.Append('"');
            if (s != null)
            {
                foreach (char c in s)
                {
                    switch (c)
                    {
                        case '"': sb.Append("\\\""); break;
                        case '\\': sb.Append("\\\\"); break;
                        case '\n': sb.Append("\\n"); break;
                        case '\r': sb.Append("\\r"); break;
                        case '\t': sb.Append("\\t"); break;
                        case '\b': sb.Append("\\b"); break;
                        case '\f': sb.Append("\\f"); break;
                        default:
                            if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                            else sb.Append(c);
                            break;
                    }
                }
            }
            sb.Append('"');
        }

        public static string Escape(string s)
        {
            var sb = new StringBuilder();
            WriteString(sb, s);
            return sb.ToString();
        }
    }
}
