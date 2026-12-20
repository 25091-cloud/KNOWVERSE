using System;
using System.Collections.Generic;

namespace Knowverse.Core.World
{
    public enum MaterialKind { Stylized, Water, Glow, Barrier }

    /// <summary>Distance class used to pick a camera cull distance (small details disappear first).</summary>
    public enum CullClass { Terrain, Large, Medium, Detail }

    public sealed class MeshChunk
    {
        public string Name;
        public MaterialKind Material;
        public CullClass Cull;
        public bool HasCollider;          // terrain chunks get a mesh collider
        public bool CastShadows = true;
        public MeshData Mesh;
    }

    public sealed class AnimatedProp
    {
        public string Kind;               // "crystal", "cloud"
        public MeshData Mesh;
        public MaterialKind Material;
        public V3 Position;
        public float Yaw;
    }

    public sealed class WorldModel
    {
        public TerrainField Terrain;
        public readonly List<MeshChunk> Chunks = new List<MeshChunk>();
        public readonly List<ColliderDef> Colliders = new List<ColliderDef>();
        public readonly List<NpcSite> NpcSites = new List<NpcSite>();
        public readonly List<InteractableDef> Interactables = new List<InteractableDef>();
        public readonly List<AnimatedProp> Animated = new List<AnimatedProp>();
        public V3 SpawnPoint;
        public float SpawnYaw;
        public int TotalVertices
        {
            get { int n = 0; foreach (var c in Chunks) n += c.Mesh.VertexCount; foreach (var a in Animated) n += a.Mesh.VertexCount; return n; }
        }
    }

    public sealed class WorldGenSettings
    {
        public int Seed = 20261220;
        /// <summary>0..1 multiplier for grass/flowers (quality setting).</summary>
        public float DetailDensity = 1f;
        public float TreeDensity = 1f;
    }

    /// <summary>
    /// Builds the whole realm deterministically from a seed. Runs on a worker thread (no Unity API);
    /// Unity-side WorldBuilder turns the result into GameObjects.
    /// </summary>
    public sealed class WorldGenerator
    {
        private const float ChunkSize = 64f;
        private readonly WorldGenSettings _s;
        private readonly Random _rng;
        private readonly WorldModel _w = new WorldModel();
        private readonly Dictionary<(MaterialKind, CullClass, int, int), MeshData> _bins = new Dictionary<(MaterialKind, CullClass, int, int), MeshData>();
        private readonly List<(float x, float z, float r)> _blocked = new List<(float, float, float)>();
        private TerrainField T => _w.Terrain;

        public WorldGenerator(WorldGenSettings settings)
        {
            _s = settings ?? new WorldGenSettings();
            _rng = new Random(_s.Seed);
        }

        public static WorldModel Generate(WorldGenSettings settings = null) => new WorldGenerator(settings).Run();

        public float Height(float x, float z) => T.SurfaceHeight(x, z);

        private WorldModel Run()
        {
            _w.Terrain = new TerrainField(_s.Seed);
            BuildTerrainChunks();
            _w.NpcSites.AddRange(WorldLayout.NpcSites(Height));
            foreach (var site in _w.NpcSites) Block(site.Position.X, site.Position.Z, 3f);

            BuildVillage();
            BuildRiverAndBridge();
            BuildForest();
            BuildAcademy();
            BuildTemple();
            BuildInteractables();
            ScatterWilderness();
            BuildClouds();

            _w.SpawnPoint = new V3(WorldLayout.SpawnPoint.X, Height(WorldLayout.SpawnPoint.X, WorldLayout.SpawnPoint.Z) + 0.1f, WorldLayout.SpawnPoint.Z);
            _w.SpawnYaw = 0f;

            foreach (var kv in _bins)
            {
                if (kv.Value.IsEmpty) continue;
                var (mat, cull, cx, cz) = kv.Key;
                _w.Chunks.Add(new MeshChunk
                {
                    Name = $"{mat}_{cull}_{cx}_{cz}",
                    Material = mat,
                    Cull = cull,
                    Mesh = kv.Value,
                    CastShadows = mat == MaterialKind.Stylized && cull != CullClass.Detail,
                });
            }
            return _w;
        }

        // ------------------------------------------------------------------ helpers
        private float Rand(float a, float b) => a + (float)_rng.NextDouble() * (b - a);

        private void Block(float x, float z, float r) => _blocked.Add((x, z, r));

        private bool IsBlocked(float x, float z, float pad)
        {
            foreach (var b in _blocked)
            {
                float dx = x - b.x, dz = z - b.z, rr = b.r + pad;
                if (dx * dx + dz * dz < rr * rr) return true;
            }
            return false;
        }

        private MeshData Bin(MaterialKind mat, CullClass cull, float x, float z)
        {
            int cx = (int)Math.Floor(x / ChunkSize), cz = (int)Math.Floor(z / ChunkSize);
            var key = (mat, cull, cx, cz);
            if (!_bins.TryGetValue(key, out var m)) _bins[key] = m = new MeshData();
            return m;
        }

        /// <summary>Places a mesh on the ground at (x,z).</summary>
        private void Place(MeshData mesh, float x, float z, float yaw = 0, float scale = 1, CullClass cull = CullClass.Medium,
            MaterialKind mat = MaterialKind.Stylized, float yOffset = 0)
        {
            float y = Height(x, z) + yOffset;
            Bin(mat, cull, x, z).Append(mesh, Xform.At(new V3(x, y, z), yaw, scale));
        }

        private void PlaceAt(MeshData mesh, V3 pos, float yaw, CullClass cull, MaterialKind mat = MaterialKind.Stylized, float scale = 1)
        {
            Bin(mat, cull, pos.X, pos.Z).Append(mesh, Xform.At(pos, yaw, scale));
        }

        private void BoxCollider(float x, float y, float z, float sx, float sy, float sz, float yaw)
        {
            _w.Colliders.Add(new ColliderDef { Shape = ColliderShape.Box, Center = new V3(x, y, z), Size = new V3(sx, sy, sz), Yaw = yaw });
        }

        private void TrunkCollider(float x, float z, float radius, float height)
        {
            float y = Height(x, z);
            _w.Colliders.Add(new ColliderDef { Shape = ColliderShape.Capsule, Center = new V3(x, y + height / 2, z), Size = new V3(radius, height, 0) });
        }

        private static V3 Rotate(float lx, float lz, float yawDeg)
        {
            float a = yawDeg * (float)Math.PI / 180f;
            float c = (float)Math.Cos(a), s = (float)Math.Sin(a);
            return new V3(lx * c + lz * s, 0, -lx * s + lz * c);
        }

        // ------------------------------------------------------------------ terrain
        private void BuildTerrainChunks()
        {
            int res = T.Resolution;
            int cellsPerChunk = 16;
            for (int ci = 0; ci < res - 1; ci += cellsPerChunk)
            {
                for (int cj = 0; cj < res - 1; cj += cellsPerChunk)
                {
                    var m = new MeshData();
                    for (int i = ci; i < Math.Min(ci + cellsPerChunk, res - 1); i++)
                    {
                        for (int j = cj; j < Math.Min(cj + cellsPerChunk, res - 1); j++)
                        {
                            float x0 = TerrainField.GridToWorld(i), x1 = TerrainField.GridToWorld(i + 1);
                            float z0 = TerrainField.GridToWorld(j), z1 = TerrainField.GridToWorld(j + 1);
                            var p00 = new V3(x0, T.Heights[i, j], z0); var p10 = new V3(x1, T.Heights[i + 1, j], z0);
                            var p01 = new V3(x0, T.Heights[i, j + 1], z1); var p11 = new V3(x1, T.Heights[i + 1, j + 1], z1);
                            // Two triangles split along p00-p11 (matches TerrainField.SurfaceHeight).
                            m.Tri(p00, p11, p10, ColorFor(p00, p11, p10));
                            m.Tri(p00, p01, p11, ColorFor(p00, p01, p11));
                        }
                    }
                    _w.Chunks.Add(new MeshChunk { Name = $"Terrain_{ci}_{cj}", Material = MaterialKind.Stylized, Cull = CullClass.Terrain, HasCollider = true, Mesh = m });
                }
            }

            // River water surface: a strip following the river centre line.
            var water = new MeshData();
            var wc = C4.Hex("4FB3E6").WithA(0);
            float step = 4f;
            for (float z = -WorldLayout.HalfSize; z < WorldLayout.HalfSize; z += step)
            {
                float hw = WorldLayout.RiverHalfWidth + 2.6f;
                float xa = WorldLayout.RiverX(z), xb = WorldLayout.RiverX(z + step);
                var a = new V3(xa - hw, WorldLayout.WaterLevel, z); var b = new V3(xa + hw, WorldLayout.WaterLevel, z);
                var c = new V3(xb + hw, WorldLayout.WaterLevel, z + step); var d = new V3(xb - hw, WorldLayout.WaterLevel, z + step);
                water.Quad(a, d, c, b, wc);
            }
            _w.Chunks.Add(new MeshChunk { Name = "River", Material = MaterialKind.Water, Cull = CullClass.Terrain, Mesh = water, CastShadows = false });

            // Invisible river walls (the only crossing is the bridge).
            float bridgeZ = WorldLayout.Regions[2].CenterZ;
            for (float z = -WorldLayout.HalfSize; z < WorldLayout.HalfSize; z += 4f)
            {
                if (Math.Abs(z + 2f - bridgeZ) < 5f) continue;
                float x = WorldLayout.RiverX(z + 2f);
                float slope = (WorldLayout.RiverX(z + 4f) - WorldLayout.RiverX(z)) / 4f;
                float yaw = (float)(Math.Atan(slope) * 180 / Math.PI);
                foreach (float side in new[] { -1f, 1f })
                    BoxCollider(x + side * (WorldLayout.RiverHalfWidth + 0.5f), 0f, z + 2f, 0.6f, 8f, 4.6f, yaw);
            }
        }

        private C4 ColorFor(V3 a, V3 b, V3 c)
        {
            var center = (a + b + c) * (1f / 3f);
            var n = V3.Cross(b - a, c - a).Normalized;
            float slope = (float)Math.Sqrt(Math.Max(0, 1 - n.Y * n.Y)) / Math.Max(0.2f, n.Y);
            return T.ColorAt(center.X, center.Z, center.Y, slope);
        }

        // ------------------------------------------------------------------ village
        private void BuildVillage()
        {
            var v = WorldLayout.Regions[0];
            Block(0, 0, 9);
            var fountain = Props.Fountain(out var fountainWater);
            Place(fountain, 0, 0, 0, 1, CullClass.Large);
            Place(fountainWater, 0, 0, 0, 1, CullClass.Medium, MaterialKind.Water);
            _w.Colliders.Add(new ColliderDef { Shape = ColliderShape.Capsule, Center = new V3(0, Height(0, 0) + 1, 0), Size = new V3(3.4f, 2f, 0) });

            float[] houseAngles = { 35, 75, 115, 160, 245, 290, 330 };
            for (int i = 0; i < houseAngles.Length; i++)
            {
                float a = houseAngles[i] * (float)Math.PI / 180f;
                float rad = 24f + (i % 2) * 4f;
                float x = (float)Math.Cos(a) * rad, z = (float)Math.Sin(a) * rad;
                if (WorldLayout.DistanceToRoads(x, z) < 6f) { rad += 6f; x = (float)Math.Cos(a) * rad; z = (float)Math.Sin(a) * rad; }
                float yaw = (float)(Math.Atan2(-x, -z) * 180 / Math.PI); // front (-Z local) faces the plaza
                yaw += 180f;
                var house = Props.House(_s.Seed + i * 17);
                Place(house, x, z, yaw, 1, CullClass.Large);
                BoxCollider(x, Height(x, z) + 2.5f, z, 7f, 5f, 5.8f, yaw);
                Block(x, z, 6f);
                // fence + barrels around some houses
                if (i % 2 == 0)
                {
                    var side = Rotate(4.5f, 1.5f, yaw);
                    Place(Props.Barrel(), x + side.X, z + side.Z, 0, 1, CullClass.Detail);
                    var f = Rotate(0f, 5.2f, yaw);
                    Place(Props.Fence(6f), x + f.X, z + f.Z, yaw, 1, CullClass.Medium);
                }
            }

            // Market stalls, crates and lamps around the plaza.
            for (int i = 0; i < 3; i++)
            {
                float a = (225 + i * 23) * (float)Math.PI / 180f;
                float x = (float)Math.Cos(a) * 14f, z = (float)Math.Sin(a) * 14f;
                float yaw = (float)(Math.Atan2(-x, -z) * 180 / Math.PI) + 180f;
                Place(Props.MarketStall(i), x, z, yaw, 1, CullClass.Medium);
                BoxCollider(x, Height(x, z) + 1.2f, z, 3.2f, 2.4f, 2.2f, yaw);
                Block(x, z, 3f);
                var crate = Rotate(2.2f, 0.5f, yaw);
                Place(Props.Crate(), x + crate.X, z + crate.Z, Rand(0, 90), 1, CullClass.Detail);
            }
            for (int i = 0; i < 6; i++)
            {
                float a = (i * 60 + 30) * (float)Math.PI / 180f;
                float x = (float)Math.Cos(a) * 11.5f, z = (float)Math.Sin(a) * 11.5f;
                var lamp = Props.LampPost(out var glow);
                Place(lamp, x, z, 0, 1, CullClass.Medium);
                Place(glow, x, z, 0, 1, CullClass.Medium, MaterialKind.Glow);
                TrunkCollider(x, z, 0.2f, 3.2f);
            }
            for (int i = 0; i < 10; i++)
            {
                float a = Rand(0, 6.28f), rad = Rand(30, v.Radius);
                float x = (float)Math.Cos(a) * rad, z = (float)Math.Sin(a) * rad;
                if (IsBlocked(x, z, 3) || WorldLayout.DistanceToRoads(x, z) < 4) continue;
                PlaceTree(x, z, false);
            }
        }

        // ------------------------------------------------------------------ river + bridge
        private void BuildRiverAndBridge()
        {
            var region = WorldLayout.Regions[2];
            float bz = region.CenterZ;
            float bx = WorldLayout.RiverX(bz);
            float span = WorldLayout.RiverHalfWidth * 2 + 10f;
            var bridge = new MeshData();
            int planks = 18;
            for (int i = 0; i < planks; i++)
            {
                float t = (i + 0.5f) / planks;
                float x = -span / 2 + span * t;
                float y = (float)Math.Sin(t * Math.PI) * 1.6f + 0.2f;
                Shapes.Box(new V3(x, y, 0), new V3(span / planks + 0.02f, 0.25f, 3.6f), i % 2 == 0 ? Props.Wood : Props.Wood.Mul(0.9f), bridge);
                if (i % 3 == 0)
                    foreach (float z in new[] { -1.75f, 1.75f })
                        Shapes.Box(new V3(x, y + 0.6f, z), new V3(0.18f, 1.1f, 0.18f), Props.DarkWood, bridge);
            }
            foreach (float z in new[] { -1.75f, 1.75f })
                for (int i = 0; i < planks - 1; i++)
                {
                    float t0 = (i + 0.5f) / planks, t1 = (i + 1.5f) / planks;
                    float x0 = -span / 2 + span * t0, x1 = -span / 2 + span * t1;
                    float y0 = (float)Math.Sin(t0 * Math.PI) * 1.6f + 1.25f, y1 = (float)Math.Sin(t1 * Math.PI) * 1.6f + 1.25f;
                    Shapes.Box(new V3((x0 + x1) / 2, (y0 + y1) / 2, z), new V3(x1 - x0, 0.12f, 0.12f), Props.DarkWood, bridge);
                }
            foreach (float x in new[] { -span * 0.22f, span * 0.22f })
                Shapes.Box(new V3(x, -1.2f, 0), new V3(1.2f, 3.2f, 3.2f), Props.Stone, bridge);

            float groundY = WorldLayout.WaterLevel + 1.0f;
            PlaceAt(bridge, new V3(bx, groundY, bz), 0, CullClass.Large);
            // Walkable ramp colliders approximating the arch.
            int segs = 8;
            for (int i = 0; i < segs; i++)
            {
                float t0 = (float)i / segs, t1 = (float)(i + 1) / segs;
                float x0 = -span / 2 + span * t0, x1 = -span / 2 + span * t1;
                float y0 = (float)Math.Sin(t0 * Math.PI) * 1.6f + 0.33f, y1 = (float)Math.Sin(t1 * Math.PI) * 1.6f + 0.33f;
                float len = (float)Math.Sqrt((x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0));
                float pitch = (float)(Math.Atan2(y1 - y0, x1 - x0) * 180 / Math.PI);
                _w.Colliders.Add(new ColliderDef { Shape = ColliderShape.Box, Center = new V3(bx + (x0 + x1) / 2, groundY + (y0 + y1) / 2 - 0.15f, bz), Size = new V3(len + 0.1f, 0.3f, 3.6f), Pitch = pitch });
            }
            foreach (float z in new[] { -1.9f, 1.9f })
                BoxCollider(bx, groundY + 1.8f, bz + z, span, 1.6f, 0.2f, 0);
            Block(bx, bz, span / 2 + 2);

            // Docks and reeds along the village bank.
            var dock = new MeshData();
            Shapes.Box(new V3(0, 0, 0), new V3(5f, 0.2f, 2.2f), Props.Wood, dock);
            foreach (float x in new[] { -2.2f, 2.2f }) foreach (float z in new[] { -1f, 1f })
                Shapes.Box(new V3(x, -0.8f, z), new V3(0.2f, 1.8f, 0.2f), Props.DarkWood, dock);
            float dz = bz - 18f, dx = WorldLayout.RiverX(dz) - WorldLayout.RiverHalfWidth - 0.5f;
            PlaceAt(dock, new V3(dx, WorldLayout.WaterLevel + 0.45f, dz), 0, CullClass.Medium);
            BoxCollider(dx, WorldLayout.WaterLevel + 0.45f, dz, 5f, 0.25f, 2.2f, 0);

            var reed = new MeshData();
            for (int i = 0; i < 5; i++)
                Shapes.Box(new V3(i * 0.15f - 0.3f, 0.6f, (i % 2) * 0.15f), new V3(0.05f, 1.2f, 0.05f), C4.Hex("6E9F4B").WithA(0.8f), reed);
            for (int i = 0; i < 90; i++)
            {
                float z = Rand(-WorldLayout.HalfSize + 20, WorldLayout.HalfSize - 20);
                float side = _rng.NextDouble() < 0.5 ? -1 : 1;
                float x = WorldLayout.RiverX(z) + side * (WorldLayout.RiverHalfWidth + Rand(0.5f, 3f));
                if (Math.Abs(z - bz) < 6) continue;
                Place(reed, x, z, Rand(0, 360), Rand(0.8f, 1.3f), CullClass.Detail);
            }
        }

        // ------------------------------------------------------------------ forest
        private void BuildForest()
        {
            var f = WorldLayout.Regions[1];
            // Stone circle clearing in the middle.
            Block(f.CenterX, f.CenterZ, 8);
            for (int i = 0; i < 8; i++)
            {
                float a = i * (float)Math.PI / 4;
                float x = f.CenterX + (float)Math.Cos(a) * 6.5f, z = f.CenterZ + (float)Math.Sin(a) * 6.5f;
                var stone = Shapes.Box(new V3(0, 1.1f, 0), new V3(0.9f, 2.2f + (i % 3) * 0.4f, 0.6f), Props.DarkStone);
                Place(stone, x, z, -a * 180 / (float)Math.PI + 90, 1, CullClass.Medium);
                BoxCollider(x, Height(x, z) + 1.1f, z, 0.9f, 2.2f, 0.6f, -a * 180 / (float)Math.PI + 90);
            }
            int trees = (int)(170 * _s.TreeDensity);
            for (int i = 0, placed = 0; i < trees * 4 && placed < trees; i++)
            {
                float a = Rand(0, 6.28f), rad = (float)Math.Sqrt(_rng.NextDouble()) * f.Radius * 1.25f;
                float x = f.CenterX + (float)Math.Cos(a) * rad, z = f.CenterZ + (float)Math.Sin(a) * rad;
                if (IsBlocked(x, z, 2.2f) || WorldLayout.DistanceToRoads(x, z) < 3.5f) continue;
                PlaceTree(x, z, _rng.NextDouble() < 0.55);
                placed++;
            }
            for (int i = 0; i < 45; i++)
            {
                float a = Rand(0, 6.28f), rad = Rand(4, f.Radius);
                float x = f.CenterX + (float)Math.Cos(a) * rad, z = f.CenterZ + (float)Math.Sin(a) * rad;
                if (IsBlocked(x, z, 0.5f)) continue;
                Place(Props.Mushroom(i), x, z, Rand(0, 360), 1, CullClass.Detail);
            }
            for (int i = 0; i < 8; i++)
            {
                float a = Rand(0, 6.28f), rad = Rand(10, f.Radius);
                float x = f.CenterX + (float)Math.Cos(a) * rad, z = f.CenterZ + (float)Math.Sin(a) * rad;
                if (IsBlocked(x, z, 2)) continue;
                float yaw = Rand(0, 360);
                Place(Props.Log(i), x, z, yaw, 1, CullClass.Medium);
                Block(x, z, 2);
            }
        }

        private void PlaceTree(float x, float z, bool pine)
        {
            int seed = _rng.Next();
            var mesh = pine ? Props.PineTree(seed) : Props.RoundTree(seed);
            float scale = Rand(0.85f, 1.35f);
            Place(mesh, x, z, Rand(0, 360), scale, CullClass.Large);
            TrunkCollider(x, z, 0.35f * scale, 3f * scale);
            Block(x, z, 1.6f * scale);
        }

        // ------------------------------------------------------------------ academy
        private void BuildAcademy()
        {
            var a = WorldLayout.Regions[3];
            float cx = a.CenterX, cz = a.CenterZ + 10f;
            float gy = Height(cx, cz);
            var hall = new MeshData();
            var wall = C4.Hex("EDE6F5"); var roof = C4.Hex("5B4BB7"); var trim = C4.Hex("C9B6F2");
            Shapes.Box(new V3(0, 0.5f, 0), new V3(22, 1f, 12), Props.Stone, hall);
            Shapes.Box(new V3(0, 4.5f, 0), new V3(20, 7f, 10), wall, hall);
            Shapes.Box(new V3(0, 8.1f, 0), new V3(20.6f, 0.4f, 10.6f), trim, hall);
            Shapes.GableRoof(new V3(0, 8.3f, 0), 21.5f, 11.5f, 4f, roof, hall);
            for (int i = -3; i <= 3; i++)
            {
                if (i == 0) continue;
                Shapes.Box(new V3(i * 2.6f, 4.6f, -5.08f), new V3(1.3f, 2.8f, 0.15f), C4.Hex("9FD8FF"), hall);
                Shapes.Box(new V3(i * 2.6f, 6.15f, -5.1f), new V3(1.5f, 0.3f, 0.2f), trim, hall);
            }
            Shapes.Box(new V3(0, 3.2f, -5.1f), new V3(3.2f, 4.4f, 0.2f), Props.DarkWood, hall);
            Shapes.Cylinder(new V3(0, 5.6f, -5.15f), 1.6f, 1.6f, 0.1f, 12, Props.Gold, true, hall);
            foreach (float x in new[] { -13f, 13f })
            {
                Shapes.Cylinder(new V3(x, 0, 0), 3f, 2.7f, 13f, 10, wall, true, hall);
                Shapes.Cylinder(new V3(x, 13f, 0), 3.4f, 3.4f, 0.5f, 10, trim, true, hall);
                Shapes.Cylinder(new V3(x, 13.5f, 0), 3.5f, 0f, 6f, 10, roof, true, hall);
                Shapes.Sphere(new V3(x, 19.8f, 0), new V3(0.45f, 0.45f, 0.45f), 1, Props.Gold, 0, 3, hall);
            }
            PlaceAt(hall, new V3(cx, gy, cz), 0, CullClass.Terrain);
            BoxCollider(cx, gy + 4.5f, cz, 22f, 9f, 11f, 0);
            foreach (float x in new[] { -13f, 13f })
                _w.Colliders.Add(new ColliderDef { Shape = ColliderShape.Capsule, Center = new V3(cx + x, gy + 7, cz), Size = new V3(3.1f, 14, 0) });
            Block(cx, cz, 17);

            // Courtyard columns and banners leading to the entrance.
            for (int i = 0; i < 4; i++)
                foreach (float side in new[] { -1f, 1f })
                {
                    float x = cx + side * 5f, z = cz - 9f - i * 5f;
                    Place(Props.Column(5f, false, i), x, z, 0, 1, CullClass.Medium);
                    TrunkCollider(x, z, 0.5f, 5.5f);
                    var banner = Shapes.Box(new V3(0, 3.4f, -0.45f), new V3(0.9f, 2.2f, 0.05f), (i % 2 == 0 ? roof : Props.Gold).WithA(0.4f));
                    Place(banner, x, z, 0, 1, CullClass.Detail);
                }
            for (int i = 0; i < 4; i++)
            {
                var lamp = Props.LampPost(out var glow);
                float x = cx + (i < 2 ? -9 : 9), z = cz - 12 - (i % 2) * 10;
                Place(lamp, x, z, 0, 1, CullClass.Medium);
                Place(glow, x, z, 0, 1, CullClass.Medium, MaterialKind.Glow);
                TrunkCollider(x, z, 0.2f, 3.2f);
            }
            for (int i = 0; i < 14; i++)
            {
                float ang = Rand(0, 6.28f), rad = Rand(a.Radius * 0.75f, a.Radius * 1.2f);
                float x = a.CenterX + (float)Math.Cos(ang) * rad, z = a.CenterZ + (float)Math.Sin(ang) * rad;
                if (IsBlocked(x, z, 2) || WorldLayout.DistanceToRoads(x, z) < 4) continue;
                PlaceTree(x, z, false);
            }
        }

        // ------------------------------------------------------------------ temple
        private void BuildTemple()
        {
            var t = WorldLayout.Regions[4];
            float cx = t.CenterX, cz = t.CenterZ;
            float gy = Height(cx, cz);
            var temple = new MeshData();
            Shapes.Box(new V3(0, 0.4f, 0), new V3(20, 0.8f, 20), Props.DarkStone, temple);
            Shapes.Box(new V3(0, 1.1f, 0), new V3(15, 0.7f, 15), Props.Stone, temple);
            Shapes.Box(new V3(0, 1.7f, 0), new V3(10, 0.5f, 10), Props.Cream, temple);
            for (int i = 0; i < 6; i++) // front stairs
                Shapes.Box(new V3(0, 0.15f + i * 0.3f, -10.5f - (5 - i) * 0.6f + 3f), new V3(5f, 0.3f, 0.6f), Props.Stone, temple);
            Shapes.Box(new V3(0, 2.4f, 0), new V3(2.6f, 1f, 2.6f), Props.Stone, temple); // altar
            PlaceAt(temple, new V3(cx, gy - 0.2f, cz), 0, CullClass.Terrain);
            BoxCollider(cx, gy + 0.2f, cz, 20f, 0.8f, 20f, 0);
            BoxCollider(cx, gy + 0.85f, cz, 15f, 0.7f, 15f, 0);
            BoxCollider(cx, gy + 1.45f, cz, 10f, 0.5f, 10f, 0);
            BoxCollider(cx, gy + 2.4f, cz, 2.6f, 1f, 2.6f, 0);
            Block(cx, cz, 13);

            for (int i = 0; i < 12; i++)
            {
                float a = i * (float)Math.PI / 6;
                float x = cx + (float)Math.Cos(a) * 8.6f, z = cz + (float)Math.Sin(a) * 8.6f;
                bool broken = i % 4 == 1 || i == 6;
                if (Math.Abs(x - cx) < 3 && z < cz) continue; // keep the stair entrance open
                PlaceAt(Props.Column(6f, broken, i), new V3(x, gy + 0.6f, z), 0, CullClass.Medium);
                _w.Colliders.Add(new ColliderDef { Shape = ColliderShape.Capsule, Center = new V3(x, gy + 3.6f, z), Size = new V3(0.5f, 6.5f, 0) });
            }
            // Arch at the top of the stairs.
            var arch = new MeshData();
            Shapes.Box(new V3(-2.8f, 3f, 0), new V3(1.1f, 6f, 1.1f), Props.Cream, arch);
            Shapes.Box(new V3(2.8f, 3f, 0), new V3(1.1f, 6f, 1.1f), Props.Cream, arch);
            Shapes.Box(new V3(0, 6.4f, 0), new V3(7.4f, 0.9f, 1.4f), Props.Stone, arch);
            Shapes.Box(new V3(0, 7.1f, 0), new V3(2.2f, 0.5f, 1.2f), Props.Gold, arch);
            PlaceAt(arch, new V3(cx, gy + 0.6f, cz - 11f), 0, CullClass.Large);
            BoxCollider(cx - 2.8f, gy + 3.6f, cz - 11f, 1.1f, 6f, 1.1f, 0);
            BoxCollider(cx + 2.8f, gy + 3.6f, cz - 11f, 1.1f, 6f, 1.1f, 0);

            _w.Animated.Add(new AnimatedProp { Kind = "crystal", Mesh = Props.Crystal(), Material = MaterialKind.Glow, Position = new V3(cx, gy + 3.4f, cz) });

            // Scattered ruins.
            for (int i = 0; i < 16; i++)
            {
                float a = Rand(0, 6.28f), rad = Rand(14, t.Radius * 1.2f);
                float x = cx + (float)Math.Cos(a) * rad, z = cz + (float)Math.Sin(a) * rad;
                if (IsBlocked(x, z, 2)) continue;
                if (i % 2 == 0)
                {
                    Place(Props.Column(5f, true, i), x, z, Rand(0, 360), 1, CullClass.Medium);
                    TrunkCollider(x, z, 0.55f, 3f);
                }
                else
                {
                    var block = Shapes.Box(new V3(0, 0.4f, 0), new V3(Rand(1, 2.2f), 0.8f, Rand(0.8f, 1.4f)), Props.Stone);
                    Place(block, x, z, Rand(0, 360), 1, CullClass.Medium);
                }
                Block(x, z, 1.5f);
            }
        }

        // ------------------------------------------------------------------ interactables
        private void BuildInteractables()
        {
            (int region, float dx, float dz)[] chests = { (0, 16, 16), (1, 14, -20), (2, -14, 14), (3, -16, -16), (4, 11, 12) };
            foreach (var c in chests)
            {
                var r = WorldLayout.Regions[c.region];
                float x = r.CenterX + c.dx, z = r.CenterZ + c.dz;
                if (c.region == 2) x = Math.Min(x, WorldLayout.RiverX(z) - WorldLayout.RiverHalfWidth - 3f);
                _w.Interactables.Add(new InteractableDef
                {
                    Id = "chest_" + r.Id, Kind = InteractableKind.Chest, Region = c.region,
                    Position = new V3(x, Height(x, z), z), Yaw = Rand(0, 360), Title = "Treasure Chest",
                    Text = "A chest left behind by a curious traveler.",
                });
                Block(x, z, 1.5f);
            }

            string[] lore =
            {
                "Lumen Village: where every learner's journey begins. Speak with the villagers to find your first missions.",
                "Whispering Forest: the trees remember every answer ever spoken. Its rangers test what you learned in the village.",
                "Silverstream Crossing: the bridge only opens for travelers who have proven their knowledge.",
                "Astral Academy: scholars from every realm study here. Only proven minds may enter its halls.",
                "Temple of Echoes: the final wisdom waits on the sacred hill, guarded by the Temple Keeper.",
            };
            for (int i = 0; i < WorldLayout.Regions.Length; i++)
            {
                var r = WorldLayout.Regions[i];
                // Signpost just outside each region on the road from the village (inside the plaza for the village).
                float sx, sz;
                if (i == 0) { sx = 5f; sz = -10f; }
                else
                {
                    float dx = r.CenterX, dz = r.CenterZ, len = (float)Math.Sqrt(dx * dx + dz * dz);
                    float dist = len - r.Radius - 5f;
                    sx = dx / len * dist + 3f; sz = dz / len * dist;
                }
                _w.Interactables.Add(new InteractableDef
                {
                    Id = "sign_" + r.Id, Kind = InteractableKind.Signpost, Region = i,
                    Position = new V3(sx, Height(sx, sz), sz), Yaw = (float)(Math.Atan2(-sx, -sz) * 180 / Math.PI),
                    Title = r.Name, Text = lore[i],
                });
                Block(sx, sz, 1.2f);
            }
        }

        // ------------------------------------------------------------------ scatter
        private void ScatterWilderness()
        {
            int trees = (int)(140 * _s.TreeDensity);
            for (int i = 0, placed = 0; i < trees * 6 && placed < trees; i++)
            {
                float x = Rand(-135, 135), z = Rand(-135, 135);
                if (!CanScatter(x, z, 2.5f, true)) continue;
                PlaceTree(x, z, z > 60 || _rng.NextDouble() < 0.35);
                placed++;
            }
            for (int i = 0; i < 90; i++)
            {
                float x = Rand(-150, 150), z = Rand(-150, 150);
                if (!CanScatter(x, z, 1.5f, false)) continue;
                float s = Rand(0.6f, 2.4f);
                if (Math.Max(Math.Abs(x), Math.Abs(z)) > 115) s *= 2.2f;
                Place(Props.Rock(_rng.Next(), s), x, z, Rand(0, 360), 1, s > 1.5f ? CullClass.Large : CullClass.Medium);
                if (s > 1.0f) { _w.Colliders.Add(new ColliderDef { Shape = ColliderShape.Capsule, Center = new V3(x, Height(x, z) + s * 0.4f, z), Size = new V3(s * 0.9f, s, 0) }); Block(x, z, s); }
            }
            for (int i = 0; i < 160; i++)
            {
                float x = Rand(-130, 130), z = Rand(-130, 130);
                if (!CanScatter(x, z, 1f, false)) continue;
                Place(Props.Bush(_rng.Next()), x, z, Rand(0, 360), Rand(0.7f, 1.4f), CullClass.Medium);
            }

            // Grass clumps and flowers: shared meshes, many instances, smallest cull distance.
            var grassVariants = new MeshData[6];
            for (int i = 0; i < grassVariants.Length; i++) grassVariants[i] = Props.GrassClump(i * 13, C4.Hex(i % 2 == 0 ? "6FBF4F" : "8FCF55"));
            var flowerVariants = new MeshData[8];
            for (int i = 0; i < flowerVariants.Length; i++) flowerVariants[i] = Props.Flower(i * 7 + 1);
            int grass = (int)(3200 * _s.DetailDensity), flowers = (int)(500 * _s.DetailDensity);
            for (int i = 0; i < grass; i++)
            {
                float x = Rand(-125, 125), z = Rand(-125, 125);
                if (!CanScatter(x, z, 0f, false) || T.ColorAt(x, z, 0, 0).R > 0.75f) continue;
                Place(grassVariants[i % grassVariants.Length], x, z, Rand(0, 360), Rand(0.8f, 1.5f), CullClass.Detail);
            }
            for (int i = 0; i < flowers; i++)
            {
                float x = Rand(-125, 125), z = Rand(-125, 125);
                if (!CanScatter(x, z, 0f, false)) continue;
                Place(flowerVariants[i % flowerVariants.Length], x, z, Rand(0, 360), Rand(0.9f, 1.3f), CullClass.Detail);
            }
        }

        private bool CanScatter(float x, float z, float pad, bool tree)
        {
            if (IsBlocked(x, z, pad)) return false;
            if (WorldLayout.DistanceToRoads(x, z) < (tree ? 4.5f : 2.5f)) return false;
            if (Math.Abs(x - WorldLayout.RiverX(z)) < WorldLayout.RiverHalfWidth + (tree ? 5f : 2f)) return false;
            float h = Height(x, z);
            if (h < WorldLayout.WaterLevel + 0.3f || h > 22f) return false;
            if (T.Slope(x, z) > (tree ? 0.7f : 0.9f)) return false;
            if (x * x + z * z < 12 * 12) return false;
            int region = WorldLayout.RegionAt(x, z);
            if (tree && (region == 0 || region == 3 || region == 4)) return false; // keep towns and the temple clear
            return true;
        }

        private void BuildClouds()
        {
            for (int i = 0; i < 9; i++)
            {
                _w.Animated.Add(new AnimatedProp
                {
                    Kind = "cloud", Mesh = Props.Cloud(i * 5 + 3), Material = MaterialKind.Glow,
                    Position = new V3(Rand(-150, 150), Rand(55, 75), Rand(-150, 150)), Yaw = Rand(0, 360),
                });
            }
        }
    }
}
