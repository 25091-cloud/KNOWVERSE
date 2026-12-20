using System;

namespace Knowverse.Core.World
{
    /// <summary>
    /// PLACEHOLDER ART: procedural stylized low-poly models. Each method returns a reusable mesh in local space
    /// (origin on the ground). Replace with authored Blender models later by swapping the prefab/mesh source.
    /// Vertex color alpha = wind sway weight.
    /// </summary>
    public static class Props
    {
        public static readonly C4 Bark = C4.Hex("7A5434");
        public static readonly C4 Wood = C4.Hex("A9784A");
        public static readonly C4 DarkWood = C4.Hex("6B4A2E");
        public static readonly C4 Stone = C4.Hex("B9B3A8");
        public static readonly C4 DarkStone = C4.Hex("8E877C");
        public static readonly C4 Gold = C4.Hex("F2C14E");
        public static readonly C4 Leaf1 = C4.Hex("5DB34F");
        public static readonly C4 Leaf2 = C4.Hex("8BCB4F");
        public static readonly C4 Pine = C4.Hex("2F7D4A");
        public static readonly C4 Cream = C4.Hex("F1E6CF");
        public static readonly C4 Glass = C4.Hex("FFE7A3");

        private static float R(Random r, float a, float b) => a + (float)r.NextDouble() * (b - a);

        public static MeshData PineTree(int seed)
        {
            var r = new Random(seed);
            var m = new MeshData();
            float h = R(r, 0.85f, 1.25f);
            Shapes.Cylinder(V3.Zero, 0.28f, 0.2f, 1.6f * h, 6, Bark, true, m);
            var green = C4.Lerp(Pine, Leaf1, R(r, 0f, 0.35f));
            float y = 1.0f * h;
            for (int i = 0; i < 3; i++)
            {
                float rad = (2.1f - i * 0.55f) * h, tier = (2.0f - i * 0.3f) * h;
                float sway0 = 0.15f + i * 0.25f, sway1 = sway0 + 0.3f;
                Shapes.Cylinder(new V3(0, y, 0), rad, 0f, tier, 7, green.Mul(1f + i * 0.06f).WithA(sway0), true, m, green.Mul(1.1f + i * 0.06f).WithA(sway1), i * 0.4f);
                y += tier * 0.55f;
            }
            return m;
        }

        public static MeshData RoundTree(int seed)
        {
            var r = new Random(seed);
            var m = new MeshData();
            float h = R(r, 0.85f, 1.2f);
            Shapes.Cylinder(V3.Zero, 0.3f, 0.22f, 2.2f * h, 6, Bark, true, m);
            var leaf = C4.Lerp(Leaf1, Leaf2, R(r, 0f, 1f));
            int blobs = 2 + r.Next(2);
            for (int i = 0; i < blobs; i++)
            {
                var c = new V3(R(r, -0.6f, 0.6f), (2.6f + R(r, 0, 0.9f)) * h, R(r, -0.6f, 0.6f));
                float s = R(r, 1.3f, 1.8f) * h;
                Shapes.Sphere(c, new V3(s, s * 0.85f, s), 1, leaf.WithA(0.7f), 0.12f, seed + i, m,
                    (dir, col) => col.Mul(dir.Y > 0 ? 1.08f : 0.86f).WithA(0.55f + Math.Max(0, dir.Y) * 0.3f));
            }
            return m;
        }

        public static MeshData Bush(int seed)
        {
            var r = new Random(seed);
            var m = new MeshData();
            var leaf = C4.Lerp(Leaf1, Pine, R(r, 0, 0.6f));
            Shapes.Sphere(new V3(0, 0.45f, 0), new V3(0.9f, 0.6f, 0.9f), 1, leaf.WithA(0.35f), 0.15f, seed, m);
            if (r.NextDouble() < 0.4)
            {
                var berry = C4.Hex(r.NextDouble() < 0.5 ? "E8556D" : "F2C14E").WithA(0.35f);
                for (int i = 0; i < 4; i++)
                    Shapes.Box(new V3(R(r, -0.6f, 0.6f), R(r, 0.6f, 0.9f), R(r, -0.6f, 0.6f)), new V3(0.12f, 0.12f, 0.12f), berry, m);
            }
            return m;
        }

        public static MeshData Rock(int seed, float size = 1f)
        {
            var r = new Random(seed);
            var col = C4.Lerp(Stone, DarkStone, R(r, 0, 1)).Mul(0.85f);
            return Shapes.Sphere(new V3(0, size * 0.35f, 0), new V3(size * R(r, 0.9f, 1.3f), size * R(r, 0.6f, 0.9f), size * R(r, 0.9f, 1.3f)),
                r.NextDouble() < 0.5 ? 0 : 1, col, 0.22f, seed, null, (dir, c) => c.Mul(dir.Y > 0.3f ? 1.1f : 0.9f));
        }

        public static MeshData GrassClump(int seed, C4 baseColor)
        {
            var r = new Random(seed);
            var m = new MeshData();
            int blades = 4 + r.Next(3);
            for (int i = 0; i < blades; i++)
            {
                float a = R(r, 0, 6.28f), h = R(r, 0.35f, 0.7f), w = 0.07f;
                var dir = new V3((float)Math.Cos(a), 0, (float)Math.Sin(a));
                var side = new V3(-dir.Z, 0, dir.X) * w;
                var root = dir * R(r, 0, 0.25f);
                var tip = root + dir * R(r, 0.05f, 0.2f) + new V3(0, h, 0);
                var bottom = baseColor.Mul(0.8f).WithA(0f);
                var top = baseColor.Mul(1.15f).WithA(1f);
                m.Tri(root - side, tip, root + side, bottom, top, bottom);
                m.Tri(root + side, tip, root - side, bottom, top, bottom); // double sided
            }
            return m;
        }

        public static MeshData Flower(int seed)
        {
            var r = new Random(seed);
            var m = new MeshData();
            string[] palette = { "F7D154", "F28AB2", "FFFFFF", "9B8CF2", "F2994A" };
            var petal = C4.Hex(palette[r.Next(palette.Length)]);
            float h = R(r, 0.25f, 0.45f);
            Shapes.Box(new V3(0, h / 2, 0), new V3(0.04f, h, 0.04f), Leaf1.WithA(0.5f), m);
            Shapes.Sphere(new V3(0, h + 0.06f, 0), new V3(0.12f, 0.06f, 0.12f), 0, petal.WithA(1f), 0, seed, m);
            return m;
        }

        public static MeshData Mushroom(int seed)
        {
            var r = new Random(seed);
            var m = new MeshData();
            float s = R(r, 0.6f, 1.3f);
            Shapes.Cylinder(V3.Zero, 0.1f * s, 0.08f * s, 0.35f * s, 6, Cream, true, m);
            Shapes.Cylinder(new V3(0, 0.3f * s, 0), 0.3f * s, 0f, 0.25f * s, 8, C4.Hex(r.NextDouble() < 0.7 ? "D9534F" : "B98AE0"), true, m);
            return m;
        }

        public static MeshData Log(int seed)
        {
            var r = new Random(seed);
            var log = Shapes.Cylinder(V3.Zero, 0.35f, 0.32f, R(r, 2.5f, 4f), 7, Bark);
            var m = new MeshData();
            m.Append(log, Xform.TRS(new V3(0, 0.33f, 0), new V3(0, 0, 90), V3.One));
            return m;
        }

        public static MeshData House(int seed)
        {
            var r = new Random(seed);
            var m = new MeshData();
            string[] walls = { "F1E6CF", "EBD9B4", "F4E2C8", "E7D3C1" };
            string[] roofs = { "C2554A", "3F7CAC", "D9893F", "6A9C5B", "8A5A9E" };
            var wall = C4.Hex(walls[r.Next(walls.Length)]);
            var roof = C4.Hex(roofs[r.Next(roofs.Length)]);
            float w = R(r, 5.5f, 7f), d = R(r, 4.5f, 5.5f), h = R(r, 3f, 3.6f);
            Shapes.Box(new V3(0, 0.3f, 0), new V3(w + 0.4f, 0.6f, d + 0.4f), Stone, m);
            Shapes.Box(new V3(0, 0.6f + h / 2, 0), new V3(w, h, d), wall, m);
            // timber frame accents
            foreach (float x in new[] { -w / 2, w / 2 })
                foreach (float z in new[] { -d / 2, d / 2 })
                    Shapes.Box(new V3(x, 0.6f + h / 2, z), new V3(0.25f, h, 0.25f), DarkWood, m);
            Shapes.Box(new V3(0, 0.6f + h, 0), new V3(w + 0.1f, 0.2f, d + 0.1f), DarkWood, m);
            Shapes.GableRoof(new V3(0, 0.7f + h, 0), w + 1.0f, d + 1.2f, R(r, 2f, 2.6f), roof, m);
            // door + windows on the -Z face (front)
            Shapes.Box(new V3(0, 0.6f + 1.0f, -d / 2 - 0.05f), new V3(1.1f, 2.0f, 0.15f), DarkWood, m);
            Shapes.Box(new V3(0.35f, 0.6f + 1.0f, -d / 2 - 0.12f), new V3(0.1f, 0.1f, 0.05f), Gold, m);
            foreach (float x in new[] { -w / 2 + 1.2f, w / 2 - 1.2f })
            {
                Shapes.Box(new V3(x, 0.6f + 1.9f, -d / 2 - 0.05f), new V3(0.9f, 0.9f, 0.12f), Glass, m);
                Shapes.Box(new V3(x, 0.6f + 1.4f, -d / 2 - 0.18f), new V3(1.1f, 0.12f, 0.3f), DarkWood, m);
            }
            Shapes.Box(new V3(w / 4, 0.6f + h + 1.6f, d / 5), new V3(0.6f, 1.6f, 0.6f), DarkStone, m);
            return m;
        }

        public static MeshData Fence(float length)
        {
            var m = new MeshData();
            int posts = Math.Max(2, (int)(length / 1.6f) + 1);
            for (int i = 0; i < posts; i++)
            {
                float x = -length / 2 + length * i / (posts - 1);
                Shapes.Box(new V3(x, 0.5f, 0), new V3(0.16f, 1f, 0.16f), Wood, m);
            }
            Shapes.Box(new V3(0, 0.75f, 0), new V3(length, 0.1f, 0.08f), Wood, m);
            Shapes.Box(new V3(0, 0.4f, 0), new V3(length, 0.1f, 0.08f), Wood, m);
            return m;
        }

        public static MeshData LampPost(out MeshData glow)
        {
            var m = new MeshData();
            Shapes.Cylinder(V3.Zero, 0.12f, 0.09f, 3.2f, 6, C4.Hex("3B3F4A"), true, m);
            Shapes.Box(new V3(0, 3.25f, 0), new V3(0.5f, 0.1f, 0.5f), C4.Hex("3B3F4A"), m);
            Shapes.PyramidRoof(new V3(0, 3.75f, 0), 0.6f, 0.6f, 0.3f, C4.Hex("3B3F4A"), m);
            glow = Shapes.Box(new V3(0, 3.5f, 0), new V3(0.36f, 0.45f, 0.36f), C4.Hex("FFD27A"));
            return m;
        }

        public static MeshData Fountain(out MeshData water)
        {
            var m = new MeshData();
            Shapes.Cylinder(V3.Zero, 3.4f, 3.4f, 0.7f, 14, Stone, true, m);
            Shapes.Cylinder(new V3(0, 0.7f, 0), 3.0f, 3.0f, 0.05f, 14, DarkStone, true, m);
            Shapes.Cylinder(V3.Zero, 0.5f, 0.4f, 2.2f, 8, Stone, true, m);
            Shapes.Cylinder(new V3(0, 2.2f, 0), 1.3f, 1.1f, 0.35f, 10, Stone, true, m);
            Shapes.Sphere(new V3(0, 2.85f, 0), new V3(0.35f, 0.35f, 0.35f), 1, Gold, 0, 1, m);
            water = Shapes.Cylinder(new V3(0, 0.55f, 0), 3.0f, 3.0f, 0.1f, 14, C4.Hex("5BC0EB"), true);
            return m;
        }

        public static MeshData MarketStall(int seed)
        {
            var r = new Random(seed);
            var m = new MeshData();
            var cloth = C4.Hex(r.NextDouble() < 0.5 ? "E05D5D" : "4C9BE8");
            foreach (float x in new[] { -1.4f, 1.4f })
                foreach (float z in new[] { -0.9f, 0.9f })
                    Shapes.Box(new V3(x, 1.2f, z), new V3(0.14f, 2.4f, 0.14f), Wood, m);
            Shapes.Box(new V3(0, 0.9f, 0), new V3(3f, 0.15f, 2f), Wood, m);
            for (int i = 0; i < 4; i++)
                Shapes.GableRoof(new V3(-1.2f + i * 0.8f, 2.4f, 0), 0.8f, 2.4f, 0.6f, i % 2 == 0 ? cloth : Cream, m);
            string[] goods = { "F2994A", "E8556D", "8BCB4F", "F7D154" };
            for (int i = 0; i < 5; i++)
                Shapes.Sphere(new V3(-1.1f + i * 0.55f, 1.12f, R(r, -0.4f, 0.4f)), new V3(0.2f, 0.2f, 0.2f), 0, C4.Hex(goods[r.Next(goods.Length)]), 0, i, m);
            return m;
        }

        public static MeshData Barrel()
        {
            var m = Shapes.Cylinder(V3.Zero, 0.4f, 0.45f, 0.5f, 8, Wood);
            Shapes.Cylinder(new V3(0, 0.5f, 0), 0.45f, 0.4f, 0.5f, 8, Wood, true, m);
            Shapes.Cylinder(new V3(0, 0.48f, 0), 0.47f, 0.47f, 0.06f, 8, C4.Hex("555A63"), false, m);
            return m;
        }

        public static MeshData Crate() => Shapes.Box(new V3(0, 0.4f, 0), new V3(0.8f, 0.8f, 0.8f), C4.Hex("B8864F"));

        public static MeshData Signpost()
        {
            var m = new MeshData();
            Shapes.Box(new V3(0, 1.1f, 0), new V3(0.18f, 2.2f, 0.18f), DarkWood, m);
            Shapes.Box(new V3(0.5f, 1.8f, 0), new V3(1.3f, 0.4f, 0.08f), Wood, m);
            Shapes.Box(new V3(-0.4f, 1.3f, 0), new V3(1.1f, 0.35f, 0.08f), Wood, m);
            return m;
        }

        public static MeshData ChestBase() => Shapes.Box(new V3(0, 0.3f, 0), new V3(1.0f, 0.6f, 0.65f), C4.Hex("9C6B3C"));

        public static MeshData ChestLid()
        {
            var m = Shapes.Box(new V3(0, 0.12f, -0.325f), new V3(1.04f, 0.24f, 0.68f), C4.Hex("8A5A30"));
            Shapes.Box(new V3(0, 0.12f, -0.66f), new V3(0.2f, 0.22f, 0.06f), Gold, m);
            Shapes.Box(new V3(-0.45f, 0.13f, -0.325f), new V3(0.08f, 0.26f, 0.7f), Gold, m);
            Shapes.Box(new V3(0.45f, 0.13f, -0.325f), new V3(0.08f, 0.26f, 0.7f), Gold, m);
            return m;
        }

        public static MeshData Column(float height, bool broken, int seed)
        {
            var m = new MeshData();
            Shapes.Box(new V3(0, 0.2f, 0), new V3(1.2f, 0.4f, 1.2f), DarkStone, m);
            float h = broken ? height * (0.35f + (seed % 5) * 0.08f) : height;
            Shapes.Cylinder(new V3(0, 0.4f, 0), 0.42f, 0.38f, h, 8, Cream.Mul(0.95f), true, m);
            if (!broken) Shapes.Box(new V3(0, 0.4f + h + 0.15f, 0), new V3(1.1f, 0.3f, 1.1f), Cream, m);
            return m;
        }

        public static MeshData Cloud(int seed)
        {
            var r = new Random(seed);
            var m = new MeshData();
            int n = 3 + r.Next(3);
            for (int i = 0; i < n; i++)
            {
                float s = R(r, 3f, 6f);
                Shapes.Sphere(new V3(i * 4f - n * 2f, R(r, -0.5f, 1f), R(r, -2, 2)), new V3(s, s * 0.6f, s), 1, C4.Hex("FFFFFF"), 0.1f, seed + i, m,
                    (dir, c) => c.Mul(dir.Y > 0 ? 1f : 0.88f));
            }
            return m;
        }

        public static MeshData QuestMarker(bool guardian)
        {
            var col = guardian ? C4.Hex("8FE3FF") : C4.Hex("FFD54A");
            if (guardian) return Shapes.Sphere(V3.Zero, new V3(0.32f, 0.5f, 0.32f), 0, col);
            var m = Shapes.Box(new V3(0, 0.35f, 0), new V3(0.18f, 0.6f, 0.18f), col);
            Shapes.Box(new V3(0, -0.15f, 0), new V3(0.18f, 0.18f, 0.18f), col, m);
            return m;
        }

        public static MeshData Crystal()
        {
            var m = new MeshData();
            Shapes.Cylinder(V3.Zero, 0f, 0.7f, 1.2f, 6, C4.Hex("7FE7FF"), false, m);
            Shapes.Cylinder(new V3(0, 1.2f, 0), 0.7f, 0f, 1.6f, 6, C4.Hex("B8F4FF"), false, m);
            return m;
        }

        /// <summary>Open cylinder wall used as the magical seal around locked regions.</summary>
        public static MeshData BarrierRing(float radius, float height)
        {
            var m = new MeshData();
            int seg = 64;
            for (int i = 0; i < seg; i++)
            {
                float a0 = (float)(2 * Math.PI * i / seg), a1 = (float)(2 * Math.PI * (i + 1) / seg);
                var b0 = new V3((float)Math.Cos(a0) * radius, 0, (float)Math.Sin(a0) * radius);
                var b1 = new V3((float)Math.Cos(a1) * radius, 0, (float)Math.Sin(a1) * radius);
                var t0 = b0 + new V3(0, height, 0); var t1 = b1 + new V3(0, height, 0);
                var cb = new C4(0.55f, 0.85f, 1f, 1f); var ct = new C4(0.55f, 0.85f, 1f, 0f);
                m.Tri(b0, t0, t1, cb, ct, ct); m.Tri(b0, t1, b1, cb, ct, cb);   // outside
                m.Tri(b0, t1, t0, cb, ct, ct); m.Tri(b0, b1, t1, cb, cb, ct);   // inside
            }
            return m;
        }
    }
}
