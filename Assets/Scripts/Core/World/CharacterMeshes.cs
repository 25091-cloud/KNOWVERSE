using System.Collections.Generic;

namespace Knowverse.Core.World
{
    public sealed class CharacterAppearance
    {
        public string Id;
        public string Name;
        public string Title;
        public string Description;
        public C4 Skin, Hair, Tunic, TunicAccent, Pants, Boots, Cape;
        public int HairStyle;     // 0 short, 1 long, 2 ponytail, 3 bun
        public bool HasCape = true;
        public bool HasHat;
        public C4 Hat;
    }

    /// <summary>Body parts of the procedural character. Pivots sit at the joints so they can be animated by rotation.</summary>
    public sealed class CharacterParts
    {
        public MeshData Hips, Torso, Head, UpperArmL, UpperArmR, LowerArmL, LowerArmR, UpperLegL, UpperLegR, LowerLegL, LowerLegR, Cape;

        // Joint offsets (parent-relative, metres). Root is at the feet.
        public static readonly V3 HipsPos = new V3(0, 0.95f, 0);
        public static readonly V3 TorsoPos = new V3(0, 0.12f, 0);       // from hips
        public static readonly V3 NeckPos = new V3(0, 0.62f, 0);        // from torso
        public static readonly V3 ShoulderL = new V3(-0.3f, 0.55f, 0);  // from torso
        public static readonly V3 ShoulderR = new V3(0.3f, 0.55f, 0);
        public static readonly V3 ElbowPos = new V3(0, -0.3f, 0);       // from upper arm
        public static readonly V3 HipL = new V3(-0.13f, -0.02f, 0);     // from hips
        public static readonly V3 HipR = new V3(0.13f, -0.02f, 0);
        public static readonly V3 KneePos = new V3(0, -0.45f, 0);       // from upper leg
        public static readonly V3 CapePos = new V3(0, 0.56f, 0.16f);    // from torso
    }

    /// <summary>PLACEHOLDER ART: stylized chibi-proportioned humanoid built from primitives.</summary>
    public static class CharacterMeshes
    {
        public static readonly List<CharacterAppearance> Heroes = new List<CharacterAppearance>
        {
            new CharacterAppearance { Id = "aria", Name = "Aria", Title = "The Scholar", Description = "A bright mind who reads the stars and every book in sight.",
                Skin = C4.Hex("F2C9A5"), Hair = C4.Hex("3B2A20"), Tunic = C4.Hex("3E6FD8"), TunicAccent = C4.Hex("F2C14E"), Pants = C4.Hex("2B3245"), Boots = C4.Hex("5A3B26"), Cape = C4.Hex("F2C14E"), HairStyle = 1 },
            new CharacterAppearance { Id = "kenji", Name = "Kenji", Title = "The Wanderer", Description = "A calm explorer who learns by walking every path.",
                Skin = C4.Hex("E8B98F"), Hair = C4.Hex("1E1E24"), Tunic = C4.Hex("3E9B5B"), TunicAccent = C4.Hex("D9C38C"), Pants = C4.Hex("5C4630"), Boots = C4.Hex("3A2A1C"), Cape = C4.Hex("2E6B43"), HairStyle = 0 },
            new CharacterAppearance { Id = "zara", Name = "Zara", Title = "The Mystic", Description = "Curious about how everything works, from atoms to algorithms.",
                Skin = C4.Hex("9C6B4A"), Hair = C4.Hex("F2F0FF"), Tunic = C4.Hex("8A4FD8"), TunicAccent = C4.Hex("C9D1E0"), Pants = C4.Hex("2F2544"), Boots = C4.Hex("4A3A5C"), Cape = C4.Hex("C9D1E0"), HairStyle = 2 },
            new CharacterAppearance { Id = "leo", Name = "Leo", Title = "The Explorer", Description = "Fearless, fast and always first to answer.",
                Skin = C4.Hex("C98E66"), Hair = C4.Hex("B5562B"), Tunic = C4.Hex("D84B3E"), TunicAccent = C4.Hex("F2E3C4"), Pants = C4.Hex("C9A56E"), Boots = C4.Hex("4A3020"), Cape = C4.Hex("8C2E26"), HairStyle = 3, HasHat = true, Hat = C4.Hex("C9A56E") },
        };

        public static CharacterAppearance Hero(string id)
        {
            foreach (var h in Heroes) if (h.Id == id) return h;
            return Heroes[0];
        }

        /// <summary>Deterministic NPC look from a name and region theme.</summary>
        public static CharacterAppearance Npc(string name, int region, bool guardian)
        {
            int hash = 17;
            foreach (char c in name ?? "") hash = hash * 31 + c;
            var rng = new System.Random(hash);
            string[] skins = { "F2C9A5", "E8B98F", "C98E66", "9C6B4A", "6E4A33" };
            string[] hair = { "3B2A20", "1E1E24", "B5562B", "E0C080", "8C8C8C", "F2F0FF" };
            string[][] outfits =
            {
                new[] { "C2554A", "F1E6CF" }, new[] { "3E8E52", "8C6B3E" }, new[] { "3F7CAC", "D9E6F2" }, new[] { "6A4FB0", "F2C14E" }, new[] { "D98A3F", "F2E3C4" },
            };
            var o = outfits[region % outfits.Length];
            var look = new CharacterAppearance
            {
                Id = "npc", Name = name,
                Skin = C4.Hex(skins[rng.Next(skins.Length)]), Hair = C4.Hex(hair[rng.Next(hair.Length)]),
                Tunic = C4.Hex(o[0]).Mul(0.85f + (float)rng.NextDouble() * 0.3f), TunicAccent = C4.Hex(o[1]),
                Pants = C4.Hex("4A3F35"), Boots = C4.Hex("3A2A1C"), Cape = C4.Hex(o[1]),
                HairStyle = rng.Next(4), HasCape = guardian || rng.NextDouble() < 0.3, HasHat = !guardian && rng.NextDouble() < 0.35, Hat = C4.Hex(o[1]),
            };
            if (guardian) { look.Tunic = C4.Hex("E9E4D8"); look.TunicAccent = C4.Hex("F2C14E"); look.Cape = C4.Hex("5B4BB7"); look.HasHat = false; }
            return look;
        }

        public static CharacterParts Build(CharacterAppearance a)
        {
            var p = new CharacterParts();
            p.Hips = Shapes.Box(new V3(0, 0, 0), new V3(0.4f, 0.22f, 0.24f), a.Pants);

            p.Torso = new MeshData();
            Shapes.Box(new V3(0, 0.3f, 0), new V3(0.5f, 0.6f, 0.3f), a.Tunic, p.Torso);
            Shapes.Box(new V3(0, 0.05f, 0), new V3(0.54f, 0.1f, 0.33f), a.TunicAccent, p.Torso);     // belt
            Shapes.Box(new V3(0, 0.38f, -0.16f), new V3(0.12f, 0.36f, 0.02f), a.TunicAccent, p.Torso); // front trim

            p.Head = new MeshData();
            Shapes.Box(new V3(0, 0.05f, 0), new V3(0.14f, 0.1f, 0.14f), a.Skin, p.Head);              // neck
            Shapes.Sphere(new V3(0, 0.3f, 0), new V3(0.26f, 0.28f, 0.26f), 1, a.Skin, 0, 1, p.Head);
            var eye = C4.Hex("2A2A33");
            Shapes.Box(new V3(-0.09f, 0.31f, -0.24f), new V3(0.05f, 0.08f, 0.03f), eye, p.Head);
            Shapes.Box(new V3(0.09f, 0.31f, -0.24f), new V3(0.05f, 0.08f, 0.03f), eye, p.Head);
            Shapes.Box(new V3(0, 0.22f, -0.25f), new V3(0.08f, 0.02f, 0.02f), C4.Hex("B5675A"), p.Head);
            // hair cap
            Shapes.Sphere(new V3(0, 0.38f, 0.03f), new V3(0.29f, 0.22f, 0.29f), 1, a.Hair, 0.05f, 2, p.Head,
                (dir, c) => dir.Y < -0.05f && dir.Z < 0 ? c.Mul(0.0f).WithA(-1) : c);
            RemoveMarked(p.Head);
            switch (a.HairStyle)
            {
                case 1: Shapes.Box(new V3(0, 0.15f, 0.16f), new V3(0.46f, 0.42f, 0.14f), a.Hair, p.Head); break;
                case 2: Shapes.Sphere(new V3(0, 0.3f, 0.32f), new V3(0.1f, 0.22f, 0.1f), 0, a.Hair, 0, 3, p.Head); break;
                case 3: Shapes.Sphere(new V3(0, 0.6f, 0.1f), new V3(0.13f, 0.11f, 0.13f), 0, a.Hair, 0, 4, p.Head); break;
            }
            if (a.HasHat)
            {
                Shapes.Cylinder(new V3(0, 0.5f, 0.02f), 0.42f, 0.42f, 0.04f, 10, a.Hat, true, p.Head);
                Shapes.Cylinder(new V3(0, 0.54f, 0.02f), 0.22f, 0.18f, 0.2f, 10, a.Hat.Mul(0.9f), true, p.Head);
            }

            p.UpperArmL = Limb(0.09f, 0.3f, a.Tunic);
            p.UpperArmR = Limb(0.09f, 0.3f, a.Tunic);
            p.LowerArmL = Limb(0.08f, 0.28f, a.Skin, a.TunicAccent);
            p.LowerArmR = Limb(0.08f, 0.28f, a.Skin, a.TunicAccent);
            p.UpperLegL = Limb(0.11f, 0.45f, a.Pants);
            p.UpperLegR = Limb(0.11f, 0.45f, a.Pants);
            p.LowerLegL = Leg(a.Pants, a.Boots);
            p.LowerLegR = Leg(a.Pants, a.Boots);

            p.Cape = new MeshData();
            if (a.HasCape)
            {
                var top = a.Cape; var bottom = a.Cape.Mul(0.85f);
                var tl = new V3(-0.24f, 0, 0); var tr = new V3(0.24f, 0, 0);
                var bl = new V3(-0.3f, -0.85f, 0.04f); var br = new V3(0.3f, -0.85f, 0.04f);
                p.Cape.Tri(tl, tr, br, top, top, bottom); p.Cape.Tri(tl, br, bl, top, bottom, bottom);
                p.Cape.Tri(tl, br, tr, top, bottom, top); p.Cape.Tri(tl, bl, br, top, bottom, bottom);
            }
            return p;
        }

        private static MeshData Limb(float radius, float length, C4 color, C4? cuff = null)
        {
            var m = Shapes.Box(new V3(0, -length / 2, 0), new V3(radius * 2, length, radius * 2), color);
            if (cuff.HasValue) Shapes.Box(new V3(0, -0.02f, 0), new V3(radius * 2.3f, 0.06f, radius * 2.3f), cuff.Value, m);
            else Shapes.Sphere(V3.Zero, new V3(radius * 1.1f, radius * 1.1f, radius * 1.1f), 0, color, 0, 0, m);
            return m;
        }

        private static MeshData Leg(C4 pants, C4 boots)
        {
            var m = Shapes.Box(new V3(0, -0.15f, 0), new V3(0.2f, 0.3f, 0.2f), pants);
            Shapes.Box(new V3(0, -0.36f, 0), new V3(0.22f, 0.2f, 0.22f), boots, m);
            Shapes.Box(new V3(0, -0.42f, -0.07f), new V3(0.22f, 0.09f, 0.34f), boots, m);
            return m;
        }

        /// <summary>Drops triangles whose color alpha was marked -1 (used to cut the face opening out of the hair cap).</summary>
        private static void RemoveMarked(MeshData m)
        {
            var keepV = new List<V3>(); var keepN = new List<V3>(); var keepC = new List<C4>();
            for (int t = 0; t < m.Indices.Count; t += 3)
            {
                int i = m.Indices[t];
                if (m.Colors[i].A < -0.5f) continue;
                for (int k = 0; k < 3; k++) { keepV.Add(m.Vertices[i + k]); keepN.Add(m.Normals[i + k]); keepC.Add(m.Colors[i + k]); }
            }
            m.Vertices.Clear(); m.Normals.Clear(); m.Colors.Clear(); m.Indices.Clear();
            m.Vertices.AddRange(keepV); m.Normals.AddRange(keepN); m.Colors.AddRange(keepC);
            for (int i = 0; i < keepV.Count; i++) m.Indices.Add(i);
        }
    }
}
