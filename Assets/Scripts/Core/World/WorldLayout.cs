using System;
using System.Collections.Generic;

namespace Knowverse.Core.World
{
    public sealed class RegionDef
    {
        public int Index;
        public string Id;
        public string Name;
        public string Description;
        public float CenterX, CenterZ, Radius;
        public C4 MapColor;
        public string NpcTheme;     // used by the AI prompt and NPC outfits
        public bool HasBarrier => Index > 0;
    }

    public sealed class NpcSite
    {
        public int Region;
        public int Slot;            // 0..N-1 regular NPCs, -1 for the region guardian
        public V3 Position;
        public float Yaw;
        public bool IsGuardian => Slot < 0;
    }

    public enum InteractableKind { Chest, Signpost, Lore }

    public sealed class InteractableDef
    {
        public string Id;
        public InteractableKind Kind;
        public int Region;
        public V3 Position;
        public float Yaw;
        public string Title;
        public string Text;
    }

    public enum ColliderShape { Box, Capsule }

    public struct ColliderDef
    {
        public ColliderShape Shape;
        public V3 Center;
        public V3 Size;        // box size, or (radius, height, 0) for capsules
        public float Yaw;      // degrees around Y
        public float Pitch;    // degrees around Z (used for sloped bridge ramps)
    }

    /// <summary>
    /// The hand-designed layout of the first realm. Positions are in metres, +Z = north.
    /// New biomes are added by appending RegionDefs and a matching builder in WorldGenerator.
    /// </summary>
    public static class WorldLayout
    {
        public const float HalfSize = 160f;
        public const float CellSize = 4f;
        public const float WaterLevel = -0.9f;
        public const float RiverHalfWidth = 6.5f;
        public const int RegularNpcSlots = 4;

        public static readonly RegionDef[] Regions =
        {
            new RegionDef { Index = 0, Id = "village", Name = "Lumen Village", NpcTheme = "village elders, merchants and farmers",
                Description = "A cozy village where every journey begins.", CenterX = 0, CenterZ = 0, Radius = 40, MapColor = C4.Hex("E8C170") },
            new RegionDef { Index = 1, Id = "forest", Name = "Whispering Forest", NpcTheme = "rangers, herbalists and forest spirits",
                Description = "Ancient trees that remember every answer ever spoken.", CenterX = -92, CenterZ = 38, Radius = 44, MapColor = C4.Hex("4E9A57") },
            new RegionDef { Index = 2, Id = "river", Name = "Silverstream Crossing", NpcTheme = "ferrymen, fishers and bridge keepers",
                Description = "A shimmering river and the old bridge that spans it.", CenterX = 66, CenterZ = -14, Radius = 30, MapColor = C4.Hex("5BB6E0") },
            new RegionDef { Index = 3, Id = "academy", Name = "Astral Academy", NpcTheme = "professors, librarians and alchemists",
                Description = "Towers of learning where scholars gather.", CenterX = 128, CenterZ = 30, Radius = 30, MapColor = C4.Hex("8C7BE0") },
            new RegionDef { Index = 4, Id = "temple", Name = "Temple of Echoes", NpcTheme = "temple guardians, sages and ancient spirits",
                Description = "Ruins on the sacred hill, guarding the final wisdom.", CenterX = 4, CenterZ = 116, Radius = 34, MapColor = C4.Hex("E0905B") },
        };

        public static int RegionCount => Regions.Length;

        public static float RiverX(float z) => 66f + 9f * (float)Math.Sin(z * 0.028f) + 3f * (float)Math.Sin(z * 0.071f + 1.3f);

        public static readonly V3 SpawnPoint = new V3(0, 0, -8);
        private static readonly float[] RiverNpcZ = { -32f, -26f, 0f, 9f };

        /// <summary>Road polylines (XZ) from the village plaza to each region.</summary>
        public static readonly List<(float x, float z)[]> Roads = new List<(float, float)[]>
        {
            new[] { (0f, 0f), (-30f, 10f), (-60f, 26f), (-92f, 38f) },
            new[] { (0f, 0f), (30f, -8f), (50f, -13f), (66f, -14f), (90f, 4f), (128f, 30f) },
            new[] { (0f, 0f), (-4f, 40f), (2f, 80f), (4f, 116f) },
        };

        public static int RegionAt(float x, float z)
        {
            foreach (var r in Regions)
            {
                float dx = x - r.CenterX, dz = z - r.CenterZ;
                if (dx * dx + dz * dz <= r.Radius * r.Radius) return r.Index;
            }
            return -1;
        }

        public static float DistanceToRoads(float x, float z)
        {
            float best = float.MaxValue;
            foreach (var road in Roads)
                for (int i = 0; i < road.Length - 1; i++)
                    best = Math.Min(best, DistanceToSegment(x, z, road[i].x, road[i].z, road[i + 1].x, road[i + 1].z));
            return best;
        }

        public static float DistanceToSegment(float px, float pz, float ax, float az, float bx, float bz)
        {
            float vx = bx - ax, vz = bz - az;
            float len2 = vx * vx + vz * vz;
            float t = len2 < 1e-6f ? 0 : Math.Max(0, Math.Min(1, ((px - ax) * vx + (pz - az) * vz) / len2));
            float dx = px - (ax + vx * t), dz = pz - (az + vz * t);
            return (float)Math.Sqrt(dx * dx + dz * dz);
        }

        /// <summary>NPC positions: 4 regular slots around each region center plus a guardian at a landmark.</summary>
        public static List<NpcSite> NpcSites(Func<float, float, float> height)
        {
            var sites = new List<NpcSite>();
            var guardianOffsets = new (float x, float z)[] { (0, 7), (0, 0), (-6, 14), (0, 12), (0, 8) };
            float[][] angles =
            {
                new[] { 200f, 290f, 20f, 110f },
                new[] { 150f, 250f, 330f, 60f },
                new[] { 160f, 230f, 300f, 20f },
                new[] { 200f, 260f, 320f, 140f },
                new[] { 200f, 250f, 300f, 340f },
            };
            foreach (var r in Regions)
            {
                for (int s = 0; s < RegularNpcSlots; s++)
                {
                    float x, z;
                    if (r.Index == 2)
                    {
                        // River NPCs line the village bank, clear of the bridge.
                        z = RiverNpcZ[s];
                        x = RiverX(z) - RiverHalfWidth - 6f;
                    }
                    else
                    {
                        float a = angles[r.Index][s] * (float)Math.PI / 180f;
                        float rad = r.Radius * (r.Index == 0 ? 0.42f : 0.5f);
                        x = r.CenterX + (float)Math.Cos(a) * rad; z = r.CenterZ + (float)Math.Sin(a) * rad;
                    }
                    float yaw = (float)(Math.Atan2(r.CenterX - x, r.CenterZ - z) * 180 / Math.PI);
                    sites.Add(new NpcSite { Region = r.Index, Slot = s, Position = new V3(x, height(x, z), z), Yaw = yaw });
                }
                var g = guardianOffsets[r.Index];
                float gx = r.CenterX + g.x, gz = r.CenterZ + g.z;
                if (r.Index == 2) { gz = r.CenterZ - 6f; gx = RiverX(gz) - RiverHalfWidth - 4f; }
                sites.Add(new NpcSite { Region = r.Index, Slot = -1, Position = new V3(gx, height(gx, gz), gz), Yaw = 180f });
            }
            return sites;
        }
    }

    /// <summary>Deterministic heightfield + color field for the realm.</summary>
    public sealed class TerrainField
    {
        public readonly int Resolution;      // vertices per side
        public readonly float[,] Heights;
        private readonly int _seed;

        public TerrainField(int seed)
        {
            _seed = seed;
            Resolution = (int)(WorldLayout.HalfSize * 2 / WorldLayout.CellSize) + 1;
            Heights = new float[Resolution, Resolution];
            for (int i = 0; i < Resolution; i++)
                for (int j = 0; j < Resolution; j++)
                    Heights[i, j] = RawHeight(GridToWorld(i), GridToWorld(j));
        }

        public static float GridToWorld(int i) => -WorldLayout.HalfSize + i * WorldLayout.CellSize;

        /// <summary>The analytic height before triangulation.</summary>
        public float RawHeight(float x, float z)
        {
            float h = (Noise.Fbm(x * 0.011f + 13, z * 0.011f + 7, 4, _seed) - 0.5f) * 9f;
            h += (Noise.Value(x * 0.05f, z * 0.05f, _seed + 9) - 0.5f) * 1.2f;

            // Mountain rim keeps the player inside the realm.
            float edge = Math.Max(Math.Abs(x), Math.Abs(z));
            if (edge > 112)
            {
                float t = (edge - 112) / 48f;
                h += t * t * 38f * (0.75f + 0.5f * Noise.Fbm(x * 0.03f, z * 0.03f, 3, _seed + 3));
            }

            // Sacred hill under the temple.
            var temple = WorldLayout.Regions[4];
            float dtx = x - temple.CenterX, dtz = z - temple.CenterZ;
            h += 11f * (float)Math.Exp(-(dtx * dtx + dtz * dtz) / (2 * 30f * 30f));

            // Flatten plateaus for regions so buildings sit nicely.
            foreach (var r in WorldLayout.Regions)
            {
                float dx = x - r.CenterX, dz = z - r.CenterZ;
                float d = (float)Math.Sqrt(dx * dx + dz * dz);
                float w = Noise.SmoothStep(r.Radius * 1.05f, r.Radius * 0.55f, d);
                if (w <= 0) continue;
                float target = RegionBaseHeight(r) + (Noise.Value(x * 0.09f, z * 0.09f, _seed + 21) - 0.5f) * 0.35f;
                h = h + (target - h) * w;
            }

            // Roads are gently flattened toward their local average.
            float road = WorldLayout.DistanceToRoads(x, z);
            if (road < 4f) h -= (1 - road / 4f) * 0.25f;

            // River bed.
            float dr = Math.Abs(x - WorldLayout.RiverX(z));
            float bank = WorldLayout.RiverHalfWidth + 5f;
            if (dr < bank)
            {
                float t = Noise.SmoothStep(bank, WorldLayout.RiverHalfWidth - 2.5f, dr);
                h = h + (-3.2f - h) * t;
            }
            return h;
        }

        private float RegionBaseHeight(RegionDef r)
        {
            if (r.Index == 4) return 9.5f;
            if (r.Index == 2) return 0.4f;
            return (Noise.Fbm(r.CenterX * 0.011f + 13, r.CenterZ * 0.011f + 7, 4, _seed) - 0.5f) * 4f + 0.8f;
        }

        /// <summary>Height of the actual triangulated surface (matches the mesh and collider exactly).</summary>
        public float SurfaceHeight(float x, float z)
        {
            float fx = (x + WorldLayout.HalfSize) / WorldLayout.CellSize;
            float fz = (z + WorldLayout.HalfSize) / WorldLayout.CellSize;
            int i = Math.Max(0, Math.Min(Resolution - 2, (int)Math.Floor(fx)));
            int j = Math.Max(0, Math.Min(Resolution - 2, (int)Math.Floor(fz)));
            float tx = Math.Max(0, Math.Min(1, fx - i)), tz = Math.Max(0, Math.Min(1, fz - j));
            float h00 = Heights[i, j], h10 = Heights[i + 1, j], h01 = Heights[i, j + 1], h11 = Heights[i + 1, j + 1];
            // Cells are split along the (i,j)-(i+1,j+1) diagonal.
            return tx >= tz ? h00 + (h10 - h00) * tx + (h11 - h10) * tz : h00 + (h01 - h00) * tz + (h11 - h01) * tx;
        }

        public float Slope(float x, float z)
        {
            float e = 1.5f;
            float dx = SurfaceHeight(x + e, z) - SurfaceHeight(x - e, z);
            float dz = SurfaceHeight(x, z + e) - SurfaceHeight(x, z - e);
            return (float)Math.Sqrt(dx * dx + dz * dz) / (2 * e);
        }

        public C4 ColorAt(float x, float z, float h, float slope)
        {
            var grassA = C4.Hex("7CC55A"); var grassB = C4.Hex("A6D46A");
            var forest = C4.Hex("4F9A48"); var dirt = C4.Hex("C9A56E"); var plaza = C4.Hex("D8CBB0");
            var sand = C4.Hex("E3D29A"); var rock = C4.Hex("8C8F93"); var snow = C4.Hex("F4F7FA"); var templeGround = C4.Hex("C7B27A");
            float n = Noise.Fbm(x * 0.06f, z * 0.06f, 2, _seed + 40);
            var c = C4.Lerp(grassA, grassB, n);

            var f = WorldLayout.Regions[1];
            float df = (float)Math.Sqrt((x - f.CenterX) * (x - f.CenterX) + (z - f.CenterZ) * (z - f.CenterZ));
            c = C4.Lerp(c, forest, Noise.SmoothStep(f.Radius * 1.3f, f.Radius * 0.7f, df));
            var t = WorldLayout.Regions[4];
            float dt = (float)Math.Sqrt((x - t.CenterX) * (x - t.CenterX) + (z - t.CenterZ) * (z - t.CenterZ));
            c = C4.Lerp(c, templeGround, Noise.SmoothStep(t.Radius * 0.75f, t.Radius * 0.35f, dt) * 0.8f);

            float road = WorldLayout.DistanceToRoads(x, z);
            c = C4.Lerp(c, dirt, Noise.SmoothStep(3.6f, 1.6f, road));
            float dPlaza = (float)Math.Sqrt(x * x + z * z);
            c = C4.Lerp(c, plaza, Noise.SmoothStep(11f, 9f, dPlaza));

            float dr = Math.Abs(x - WorldLayout.RiverX(z));
            if (dr < WorldLayout.RiverHalfWidth + 7f) c = C4.Lerp(c, sand, Noise.SmoothStep(WorldLayout.RiverHalfWidth + 7f, WorldLayout.RiverHalfWidth + 2f, dr));

            c = C4.Lerp(c, rock, Noise.SmoothStep(0.55f, 0.95f, slope));
            c = C4.Lerp(c, rock, Noise.SmoothStep(12f, 18f, h));
            c = C4.Lerp(c, snow, Noise.SmoothStep(24f, 30f, h));
            return c.Mul(0.94f + n * 0.12f).WithA(0);
        }
    }
}
