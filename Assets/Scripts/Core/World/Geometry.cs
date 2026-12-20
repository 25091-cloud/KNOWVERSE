using System;
using System.Collections.Generic;

namespace Knowverse.Core.World
{
    /// <summary>Minimal vector type so world generation runs without UnityEngine (tests, exporters, background threads).</summary>
    public struct V3
    {
        public float X, Y, Z;
        public V3(float x, float y, float z) { X = x; Y = y; Z = z; }
        public static readonly V3 Zero = new V3(0, 0, 0);
        public static readonly V3 One = new V3(1, 1, 1);
        public static readonly V3 Up = new V3(0, 1, 0);
        public static V3 operator +(V3 a, V3 b) => new V3(a.X + b.X, a.Y + b.Y, a.Z + b.Z);
        public static V3 operator -(V3 a, V3 b) => new V3(a.X - b.X, a.Y - b.Y, a.Z - b.Z);
        public static V3 operator -(V3 a) => new V3(-a.X, -a.Y, -a.Z);
        public static V3 operator *(V3 a, float s) => new V3(a.X * s, a.Y * s, a.Z * s);
        public static V3 operator *(float s, V3 a) => a * s;
        public static V3 Scale(V3 a, V3 b) => new V3(a.X * b.X, a.Y * b.Y, a.Z * b.Z);
        public static float Dot(V3 a, V3 b) => a.X * b.X + a.Y * b.Y + a.Z * b.Z;
        public static V3 Cross(V3 a, V3 b) => new V3(a.Y * b.Z - a.Z * b.Y, a.Z * b.X - a.X * b.Z, a.X * b.Y - a.Y * b.X);
        public float Length => (float)Math.Sqrt(X * X + Y * Y + Z * Z);
        public V3 Normalized { get { float l = Length; return l > 1e-6f ? this * (1f / l) : new V3(0, 1, 0); } }
        public static V3 Lerp(V3 a, V3 b, float t) => a + (b - a) * t;
        public override string ToString() => $"({X:0.##}, {Y:0.##}, {Z:0.##})";
    }

    public struct C4
    {
        public float R, G, B, A;
        public C4(float r, float g, float b, float a = 0f) { R = r; G = g; B = b; A = a; }
        public static C4 Hex(string hex, float a = 0f)
        {
            hex = hex.TrimStart('#');
            float P(int i) => Convert.ToInt32(hex.Substring(i, 2), 16) / 255f;
            return new C4(P(0), P(2), P(4), a);
        }
        public C4 WithA(float a) => new C4(R, G, B, a);
        public C4 Mul(float k) => new C4(Clamp01(R * k), Clamp01(G * k), Clamp01(B * k), A);
        public static C4 Lerp(C4 a, C4 b, float t) => new C4(a.R + (b.R - a.R) * t, a.G + (b.G - a.G) * t, a.B + (b.B - a.B) * t, a.A + (b.A - a.A) * t);
        private static float Clamp01(float v) => v < 0 ? 0 : v > 1 ? 1 : v;
    }

    /// <summary>Rotation (Euler, degrees, Unity order Z-X-Y) + uniform/non-uniform scale + translation.</summary>
    public struct Xform
    {
        private float m00, m01, m02, m10, m11, m12, m20, m21, m22;
        public V3 T;

        public static Xform TRS(V3 t, V3 eulerDeg, V3 s)
        {
            float x = eulerDeg.X * Deg, y = eulerDeg.Y * Deg, z = eulerDeg.Z * Deg;
            float cx = (float)Math.Cos(x), sx = (float)Math.Sin(x), cy = (float)Math.Cos(y), sy = (float)Math.Sin(y), cz = (float)Math.Cos(z), sz = (float)Math.Sin(z);
            // R = Ry * Rx * Rz (Unity convention)
            var r = new Xform
            {
                m00 = cy * cz + sy * sx * sz, m01 = -cy * sz + sy * sx * cz, m02 = sy * cx,
                m10 = cx * sz, m11 = cx * cz, m12 = -sx,
                m20 = -sy * cz + cy * sx * sz, m21 = sy * sz + cy * sx * cz, m22 = cy * cx,
                T = t,
            };
            r.m00 *= s.X; r.m10 *= s.X; r.m20 *= s.X;
            r.m01 *= s.Y; r.m11 *= s.Y; r.m21 *= s.Y;
            r.m02 *= s.Z; r.m12 *= s.Z; r.m22 *= s.Z;
            return r;
        }

        public static Xform At(V3 t, float yawDeg = 0, float scale = 1) => TRS(t, new V3(0, yawDeg, 0), new V3(scale, scale, scale));
        public static readonly Xform Identity = TRS(V3.Zero, V3.Zero, V3.One);

        public V3 Point(V3 p) => new V3(m00 * p.X + m01 * p.Y + m02 * p.Z + T.X, m10 * p.X + m11 * p.Y + m12 * p.Z + T.Y, m20 * p.X + m21 * p.Y + m22 * p.Z + T.Z);
        public V3 Vector(V3 p) => new V3(m00 * p.X + m01 * p.Y + m02 * p.Z, m10 * p.X + m11 * p.Y + m12 * p.Z, m20 * p.X + m21 * p.Y + m22 * p.Z);

        private const float Deg = (float)(Math.PI / 180.0);
    }

    /// <summary>
    /// Flat-shaded triangle soup with vertex colors. Color alpha encodes wind sway weight (0 = rigid, 1 = full sway)
    /// read by the Knowverse/Stylized shader.
    /// </summary>
    public sealed class MeshData
    {
        public readonly List<V3> Vertices = new List<V3>();
        public readonly List<V3> Normals = new List<V3>();
        public readonly List<C4> Colors = new List<C4>();
        public readonly List<int> Indices = new List<int>();

        public int VertexCount => Vertices.Count;
        public int TriangleCount => Indices.Count / 3;
        public bool IsEmpty => Vertices.Count == 0;

        public void Tri(V3 a, V3 b, V3 c, C4 col) => Tri(a, b, c, col, col, col);

        public void Tri(V3 a, V3 b, V3 c, C4 ca, C4 cb, C4 cc)
        {
            var n = V3.Cross(b - a, c - a).Normalized;
            int i = Vertices.Count;
            Vertices.Add(a); Vertices.Add(b); Vertices.Add(c);
            Normals.Add(n); Normals.Add(n); Normals.Add(n);
            Colors.Add(ca); Colors.Add(cb); Colors.Add(cc);
            Indices.Add(i); Indices.Add(i + 1); Indices.Add(i + 2);
        }

        /// <summary>Quad a-b-c-d in clockwise order when seen from the front (Unity winding).</summary>
        public void Quad(V3 a, V3 b, V3 c, V3 d, C4 col) { Tri(a, b, c, col); Tri(a, c, d, col); }

        public void Append(MeshData other, Xform xf) => Append(other, xf, null);

        public void Append(MeshData other, Xform xf, Func<C4, C4> recolor)
        {
            int baseIndex = Vertices.Count;
            for (int i = 0; i < other.Vertices.Count; i++)
            {
                Vertices.Add(xf.Point(other.Vertices[i]));
                Normals.Add(xf.Vector(other.Normals[i]).Normalized);
                Colors.Add(recolor == null ? other.Colors[i] : recolor(other.Colors[i]));
            }
            foreach (var idx in other.Indices) Indices.Add(baseIndex + idx);
        }

        public void Append(MeshData other) => Append(other, Xform.Identity);

        public (V3 min, V3 max) Bounds()
        {
            if (Vertices.Count == 0) return (V3.Zero, V3.Zero);
            var min = Vertices[0]; var max = Vertices[0];
            foreach (var v in Vertices)
            {
                min = new V3(Math.Min(min.X, v.X), Math.Min(min.Y, v.Y), Math.Min(min.Z, v.Z));
                max = new V3(Math.Max(max.X, v.X), Math.Max(max.Y, v.Y), Math.Max(max.Z, v.Z));
            }
            return (min, max);
        }
    }

    /// <summary>Low-poly primitive builders (all flat shaded, clockwise front faces).</summary>
    public static class Shapes
    {
        public static MeshData Box(V3 center, V3 size, C4 color, MeshData into = null)
        {
            var m = into ?? new MeshData();
            float hx = size.X / 2, hy = size.Y / 2, hz = size.Z / 2;
            V3 P(float x, float y, float z) => new V3(center.X + x, center.Y + y, center.Z + z);
            V3 a = P(-hx, -hy, -hz), b = P(hx, -hy, -hz), c = P(hx, -hy, hz), d = P(-hx, -hy, hz);
            V3 e = P(-hx, hy, -hz), f = P(hx, hy, -hz), g = P(hx, hy, hz), h = P(-hx, hy, hz);
            m.Quad(e, h, g, f, color);           // top
            m.Quad(a, b, c, d, color.Mul(0.8f)); // bottom
            m.Quad(a, e, f, b, color.Mul(0.92f)); // -z
            m.Quad(c, g, h, d, color.Mul(0.92f)); // +z
            m.Quad(d, h, e, a, color.Mul(0.88f)); // -x
            m.Quad(b, f, g, c, color.Mul(0.88f)); // +x
            return m;
        }

        /// <summary>Frustum / cylinder / cone along +Y from base center.</summary>
        public static MeshData Cylinder(V3 baseCenter, float rBottom, float rTop, float height, int segments, C4 color, bool caps = true, MeshData into = null, C4? topColor = null, float phase = 0f)
        {
            var m = into ?? new MeshData();
            var tc = topColor ?? color;
            for (int i = 0; i < segments; i++)
            {
                float a0 = (float)(2 * Math.PI * i / segments) + phase, a1 = (float)(2 * Math.PI * (i + 1) / segments) + phase;
                var b0 = baseCenter + new V3((float)Math.Cos(a0) * rBottom, 0, (float)Math.Sin(a0) * rBottom);
                var b1 = baseCenter + new V3((float)Math.Cos(a1) * rBottom, 0, (float)Math.Sin(a1) * rBottom);
                var t0 = baseCenter + new V3((float)Math.Cos(a0) * rTop, height, (float)Math.Sin(a0) * rTop);
                var t1 = baseCenter + new V3((float)Math.Cos(a1) * rTop, height, (float)Math.Sin(a1) * rTop);
                if (rTop > 1e-4f) { m.Tri(b0, t0, t1, color, tc, tc); m.Tri(b0, t1, b1, color, tc, color); }
                else m.Tri(b0, t0, b1, color, tc, color);
                if (caps)
                {
                    var topC = baseCenter + new V3(0, height, 0);
                    if (rTop > 1e-4f) m.Tri(topC, t1, t0, tc);
                    m.Tri(baseCenter, b0, b1, color.Mul(0.8f));
                }
            }
            return m;
        }

        /// <summary>Low-poly sphere (subdivided icosahedron) with optional deterministic jitter for rocks/canopies.</summary>
        public static MeshData Sphere(V3 center, V3 radii, int subdivisions, C4 color, float jitter = 0f, int seed = 0, MeshData into = null, Func<V3, C4, C4> shade = null)
        {
            var m = into ?? new MeshData();
            var verts = new List<V3>(IcoVerts);
            var faces = new List<int[]>(IcoFaces);
            for (int s = 0; s < subdivisions; s++)
            {
                var cache = new Dictionary<long, int>();
                var nf = new List<int[]>();
                int Mid(int i, int j)
                {
                    long key = i < j ? ((long)i << 32) | (uint)j : ((long)j << 32) | (uint)i;
                    if (cache.TryGetValue(key, out int idx)) return idx;
                    verts.Add(((verts[i] + verts[j]) * 0.5f).Normalized);
                    cache[key] = verts.Count - 1;
                    return verts.Count - 1;
                }
                foreach (var f in faces)
                {
                    int a = Mid(f[0], f[1]), b = Mid(f[1], f[2]), c = Mid(f[2], f[0]);
                    nf.Add(new[] { f[0], a, c }); nf.Add(new[] { f[1], b, a }); nf.Add(new[] { f[2], c, b }); nf.Add(new[] { a, b, c });
                }
                faces = nf;
            }
            var rng = new Random(seed);
            var pts = new V3[verts.Count];
            for (int i = 0; i < verts.Count; i++)
            {
                float j = 1f + (jitter > 0 ? (float)(rng.NextDouble() * 2 - 1) * jitter : 0f);
                pts[i] = center + V3.Scale(verts[i] * j, radii);
            }
            foreach (var f in faces)
            {
                // With this face table Cross(b-a, c-a) points outward, which is Unity's clockwise front face.
                var a = pts[f[0]]; var b = pts[f[1]]; var c = pts[f[2]];
                var col = shade == null ? color : shade((a + b + c) * (1f / 3f) - center, color);
                m.Tri(a, b, c, col);
            }
            return m;
        }

        /// <summary>Gable roof prism centered at base center, ridge along X.</summary>
        public static MeshData GableRoof(V3 baseCenter, float width, float depth, float height, C4 color, MeshData into = null)
        {
            var m = into ?? new MeshData();
            float hx = width / 2, hz = depth / 2;
            var a = baseCenter + new V3(-hx, 0, -hz); var b = baseCenter + new V3(hx, 0, -hz);
            var c = baseCenter + new V3(hx, 0, hz); var d = baseCenter + new V3(-hx, 0, hz);
            var r0 = baseCenter + new V3(-hx, height, 0); var r1 = baseCenter + new V3(hx, height, 0);
            m.Quad(a, r0, r1, b, color);
            m.Quad(c, r1, r0, d, color.Mul(0.9f));
            m.Tri(d, r0, a, color.Mul(0.8f));
            m.Tri(b, r1, c, color.Mul(0.8f));
            return m;
        }

        /// <summary>Four-sided pyramid roof.</summary>
        public static MeshData PyramidRoof(V3 baseCenter, float width, float depth, float height, C4 color, MeshData into = null)
        {
            var m = into ?? new MeshData();
            float hx = width / 2, hz = depth / 2;
            var a = baseCenter + new V3(-hx, 0, -hz); var b = baseCenter + new V3(hx, 0, -hz);
            var c = baseCenter + new V3(hx, 0, hz); var d = baseCenter + new V3(-hx, 0, hz);
            var top = baseCenter + new V3(0, height, 0);
            m.Tri(a, top, b, color); m.Tri(b, top, c, color.Mul(0.92f)); m.Tri(c, top, d, color.Mul(0.86f)); m.Tri(d, top, a, color.Mul(0.92f));
            return m;
        }

        private static readonly float T = (float)((1 + Math.Sqrt(5)) / 2);
        private static readonly V3[] IcoVerts =
        {
            new V3(-1, T, 0).Normalized, new V3(1, T, 0).Normalized, new V3(-1, -T, 0).Normalized, new V3(1, -T, 0).Normalized,
            new V3(0, -1, T).Normalized, new V3(0, 1, T).Normalized, new V3(0, -1, -T).Normalized, new V3(0, 1, -T).Normalized,
            new V3(T, 0, -1).Normalized, new V3(T, 0, 1).Normalized, new V3(-T, 0, -1).Normalized, new V3(-T, 0, 1).Normalized,
        };
        private static readonly int[][] IcoFaces =
        {
            new[]{0,11,5}, new[]{0,5,1}, new[]{0,1,7}, new[]{0,7,10}, new[]{0,10,11},
            new[]{1,5,9}, new[]{5,11,4}, new[]{11,10,2}, new[]{10,7,6}, new[]{7,1,8},
            new[]{3,9,4}, new[]{3,4,2}, new[]{3,2,6}, new[]{3,6,8}, new[]{3,8,9},
            new[]{4,9,5}, new[]{2,4,11}, new[]{6,2,10}, new[]{8,6,7}, new[]{9,8,1},
        };
    }

    public static class Noise
    {
        private static float Hash(int x, int y, int seed)
        {
            unchecked
            {
                uint h = (uint)(x * 374761393 + y * 668265263 + seed * 1442695041);
                h = (h ^ (h >> 13)) * 1274126177u;
                h ^= h >> 16;
                return (h & 0xFFFFFF) / (float)0x1000000;
            }
        }

        private static float Smooth(float t) => t * t * (3 - 2 * t);

        public static float Value(float x, float y, int seed = 0)
        {
            int xi = (int)Math.Floor(x), yi = (int)Math.Floor(y);
            float tx = Smooth(x - xi), ty = Smooth(y - yi);
            float a = Hash(xi, yi, seed), b = Hash(xi + 1, yi, seed), c = Hash(xi, yi + 1, seed), d = Hash(xi + 1, yi + 1, seed);
            return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
        }

        /// <summary>Fractal value noise in [0,1).</summary>
        public static float Fbm(float x, float y, int octaves, int seed = 0)
        {
            float sum = 0, amp = 0.5f, norm = 0, f = 1;
            for (int i = 0; i < octaves; i++)
            {
                sum += Value(x * f, y * f, seed + i * 31) * amp;
                norm += amp; amp *= 0.5f; f *= 2.03f;
            }
            return sum / norm;
        }

        public static float SmoothStep(float e0, float e1, float x)
        {
            float t = (x - e0) / (e1 - e0);
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            return t * t * (3 - 2 * t);
        }
    }
}
