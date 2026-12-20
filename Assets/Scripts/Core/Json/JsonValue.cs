using System;
using System.Collections.Generic;
using System.Globalization;

namespace Knowverse.Core.Json
{
    public enum JsonType { Null, Bool, Number, String, Array, Object }

    /// <summary>
    /// Immutable-ish JSON DOM node. Used instead of JsonUtility so that AI output
    /// (which may contain missing fields, wrong types or extra keys) can be inspected
    /// and validated precisely, and so the same code runs in Unity, IL2CPP and plain .NET tests.
    /// </summary>
    public sealed class JsonValue
    {
        public static readonly JsonValue Null = new JsonValue(JsonType.Null);

        public JsonType Type { get; }
        private readonly bool _bool;
        private readonly double _number;
        private readonly string _string;
        private readonly List<JsonValue> _array;
        private readonly List<KeyValuePair<string, JsonValue>> _object;
        private Dictionary<string, JsonValue> _index;

        private JsonValue(JsonType type)
        {
            Type = type;
            if (type == JsonType.Array) _array = new List<JsonValue>();
            if (type == JsonType.Object) _object = new List<KeyValuePair<string, JsonValue>>();
        }

        public static JsonValue From(bool b) => new JsonValue(b);
        public static JsonValue From(double d) => new JsonValue(d);
        public static JsonValue From(long l) => new JsonValue((double)l);
        public static JsonValue From(int i) => new JsonValue((double)i);
        public static JsonValue From(string s) => s == null ? Null : new JsonValue(s);
        public static JsonValue NewArray() => new JsonValue(JsonType.Array);
        public static JsonValue NewObject() => new JsonValue(JsonType.Object);

        private JsonValue(bool b) { Type = JsonType.Bool; _bool = b; }
        private JsonValue(double d) { Type = JsonType.Number; _number = d; }
        private JsonValue(string s) { Type = JsonType.String; _string = s; }

        public bool IsNull => Type == JsonType.Null;
        public bool IsObject => Type == JsonType.Object;
        public bool IsArray => Type == JsonType.Array;
        public bool IsString => Type == JsonType.String;
        public bool IsNumber => Type == JsonType.Number;

        public int Count => Type == JsonType.Array ? _array.Count : Type == JsonType.Object ? _object.Count : 0;

        public IReadOnlyList<JsonValue> Items => _array ?? (IReadOnlyList<JsonValue>)Array.Empty<JsonValue>();
        public IReadOnlyList<KeyValuePair<string, JsonValue>> Properties =>
            _object ?? (IReadOnlyList<KeyValuePair<string, JsonValue>>)Array.Empty<KeyValuePair<string, JsonValue>>();

        public JsonValue this[int index] => Type == JsonType.Array && index >= 0 && index < _array.Count ? _array[index] : Null;

        public JsonValue this[string key]
        {
            get
            {
                if (Type != JsonType.Object || key == null) return Null;
                if (_index == null)
                {
                    _index = new Dictionary<string, JsonValue>(StringComparer.Ordinal);
                    foreach (var kv in _object) _index[kv.Key] = kv.Value;
                }
                return _index.TryGetValue(key, out var v) ? v : Null;
            }
        }

        public bool Has(string key) => Type == JsonType.Object && !this[key].IsNull;

        // ---- Mutation (used by writers/serializers) ----
        public JsonValue Add(JsonValue value)
        {
            if (Type != JsonType.Array) throw new InvalidOperationException("Not an array");
            _array.Add(value ?? Null);
            return this;
        }

        public JsonValue Set(string key, JsonValue value)
        {
            if (Type != JsonType.Object) throw new InvalidOperationException("Not an object");
            value = value ?? Null;
            for (int i = 0; i < _object.Count; i++)
            {
                if (_object[i].Key == key) { _object[i] = new KeyValuePair<string, JsonValue>(key, value); _index = null; return this; }
            }
            _object.Add(new KeyValuePair<string, JsonValue>(key, value));
            _index = null;
            return this;
        }

        public JsonValue Set(string key, string value) => Set(key, From(value));
        public JsonValue Set(string key, int value) => Set(key, From(value));
        public JsonValue Set(string key, long value) => Set(key, From(value));
        public JsonValue Set(string key, double value) => Set(key, From(value));
        public JsonValue Set(string key, bool value) => Set(key, From(value));

        // ---- Lenient readers (AI output often uses "3" for 3 etc.) ----
        public string AsString(string fallback = null)
        {
            switch (Type)
            {
                case JsonType.String: return _string;
                case JsonType.Number: return _number.ToString(CultureInfo.InvariantCulture);
                case JsonType.Bool: return _bool ? "true" : "false";
                default: return fallback;
            }
        }

        public bool TryGetInt(out int value)
        {
            value = 0;
            if (Type == JsonType.Number)
            {
                if (double.IsNaN(_number) || double.IsInfinity(_number)) return false;
                double r = Math.Round(_number);
                if (Math.Abs(r - _number) > 1e-9 || r > int.MaxValue || r < int.MinValue) return false;
                value = (int)r;
                return true;
            }
            if (Type == JsonType.String)
                return int.TryParse(_string.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out value);
            return false;
        }

        public int AsInt(int fallback = 0) => TryGetInt(out var v) ? v : fallback;

        public double AsDouble(double fallback = 0)
        {
            if (Type == JsonType.Number) return _number;
            if (Type == JsonType.String && double.TryParse(_string, NumberStyles.Float, CultureInfo.InvariantCulture, out var d)) return d;
            return fallback;
        }

        public long AsLong(long fallback = 0)
        {
            if (Type == JsonType.Number) return (long)Math.Round(_number);
            if (Type == JsonType.String && long.TryParse(_string, NumberStyles.Integer, CultureInfo.InvariantCulture, out var l)) return l;
            return fallback;
        }

        public bool AsBool(bool fallback = false)
        {
            if (Type == JsonType.Bool) return _bool;
            if (Type == JsonType.String)
            {
                if (string.Equals(_string, "true", StringComparison.OrdinalIgnoreCase)) return true;
                if (string.Equals(_string, "false", StringComparison.OrdinalIgnoreCase)) return false;
            }
            if (Type == JsonType.Number) return Math.Abs(_number) > double.Epsilon;
            return fallback;
        }

        public List<string> AsStringList()
        {
            var list = new List<string>();
            if (Type != JsonType.Array) return list;
            foreach (var item in _array)
            {
                var s = item.AsString();
                if (s != null) list.Add(s);
            }
            return list;
        }

        public override string ToString() => JsonWriter.Write(this, false);
    }
}
