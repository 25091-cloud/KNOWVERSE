using System;
using System.Linq;
using Knowverse.Core.World;
using NUnit.Framework;

namespace Knowverse.Tests
{
    public class WorldGenerationTests
    {
        private static WorldModel _world;
        private static WorldModel World => _world ?? (_world = WorldGenerator.Generate());

        [Test]
        public void IsDeterministic()
        {
            var a = WorldGenerator.Generate(new WorldGenSettings { Seed = 5 });
            var b = WorldGenerator.Generate(new WorldGenSettings { Seed = 5 });
            Assert.AreEqual(a.TotalVertices, b.TotalVertices);
            Assert.AreEqual(a.Colliders.Count, b.Colliders.Count);
        }

        [Test]
        public void HasAllRegionsSitesAndInteractables()
        {
            var w = World;
            Assert.AreEqual(WorldLayout.RegionCount * (WorldLayout.RegularNpcSlots + 1), w.NpcSites.Count);
            Assert.AreEqual(WorldLayout.RegionCount, w.NpcSites.Count(s => s.IsGuardian));
            Assert.AreEqual(5, w.Interactables.Count(i => i.Kind == InteractableKind.Chest));
            Assert.AreEqual(5, w.Interactables.Count(i => i.Kind == InteractableKind.Signpost));
            foreach (var site in w.NpcSites.Where(s => !s.IsGuardian))
                Assert.AreEqual(site.Region, WorldLayout.RegionAt(site.Position.X, site.Position.Z), $"site {site.Region}/{site.Slot} outside its region");
            Assert.IsTrue(w.Animated.Any(a => a.Kind == "crystal"));
        }

        [Test]
        public void NpcSitesAreOnDryLand()
        {
            foreach (var s in World.NpcSites)
            {
                Assert.Greater(s.Position.Y, WorldLayout.WaterLevel + 0.2f, $"site {s.Region}/{s.Slot} under water");
                Assert.Greater(Math.Abs(s.Position.X - WorldLayout.RiverX(s.Position.Z)), WorldLayout.RiverHalfWidth, "site in the river");
            }
        }

        [Test]
        public void NpcSitesAreWellSpaced()
        {
            var sites = World.NpcSites;
            for (int i = 0; i < sites.Count; i++)
                for (int j = i + 1; j < sites.Count; j++)
                {
                    float dx = sites[i].Position.X - sites[j].Position.X, dz = sites[i].Position.Z - sites[j].Position.Z;
                    Assert.Greater(Math.Sqrt(dx * dx + dz * dz), 5.0, $"sites {sites[i].Region}/{sites[i].Slot} and {sites[j].Region}/{sites[j].Slot} overlap");
                }
        }

        [Test]
        public void SpawnIsInTheVillageAboveGround()
        {
            var w = World;
            Assert.AreEqual(0, WorldLayout.RegionAt(w.SpawnPoint.X, w.SpawnPoint.Z));
            Assert.GreaterOrEqual(w.SpawnPoint.Y, w.Terrain.SurfaceHeight(w.SpawnPoint.X, w.SpawnPoint.Z));
        }

        [Test]
        public void SurfaceHeightMatchesGridVertices()
        {
            var t = World.Terrain;
            for (int i = 0; i < t.Resolution; i += 7)
                for (int j = 0; j < t.Resolution; j += 5)
                    Assert.AreEqual(t.Heights[i, j], t.SurfaceHeight(TerrainField.GridToWorld(i), TerrainField.GridToWorld(j)), 1e-3);
        }

        [Test]
        public void StaysWithinMobileBudget()
        {
            var w = World;
            Assert.Less(w.TotalVertices, 900_000, "too many vertices for mid-range phones");
            Assert.Less(w.Chunks.Count, 220, "too many draw batches");
            Assert.IsTrue(w.Chunks.All(c => c.Mesh.Indices.Count % 3 == 0));
        }

        [Test]
        public void ShapeNormalsPointOutward()
        {
            void Check(MeshData m, V3 center, string name)
            {
                for (int t = 0; t < m.Indices.Count; t += 3)
                {
                    var a = m.Vertices[m.Indices[t]]; var b = m.Vertices[m.Indices[t + 1]]; var c = m.Vertices[m.Indices[t + 2]];
                    var n = V3.Cross(b - a, c - a);
                    var centroid = (a + b + c) * (1f / 3f);
                    Assert.Greater(V3.Dot(n, centroid - center), 0f, $"{name}: triangle {t / 3} faces inward");
                }
            }
            Check(Shapes.Box(new V3(1, 2, 3), new V3(2, 3, 4), new C4(1, 1, 1)), new V3(1, 2, 3), "box");
            Check(Shapes.Sphere(V3.Zero, V3.One, 1, new C4(1, 1, 1)), V3.Zero, "sphere");
            Check(Shapes.Cylinder(V3.Zero, 1, 0.5f, 2, 8, new C4(1, 1, 1)), new V3(0, 1, 0), "cylinder");
            Check(Shapes.Cylinder(V3.Zero, 1, 0f, 2, 8, new C4(1, 1, 1)), new V3(0, 0.6f, 0), "cone");
            Check(Shapes.GableRoof(V3.Zero, 4, 3, 2, new C4(1, 1, 1)), new V3(0, 0.6f, 0), "gable");
            Check(Shapes.PyramidRoof(V3.Zero, 4, 3, 2, new C4(1, 1, 1)), new V3(0, 0.5f, 0), "pyramid");
        }

        [Test]
        public void TerrainNormalsPointUp()
        {
            var terrain = World.Chunks.First(c => c.Cull == CullClass.Terrain && c.HasCollider);
            foreach (var n in terrain.Mesh.Normals) Assert.Greater(n.Y, 0f);
        }

        [Test]
        public void CharactersBuildForEveryHero()
        {
            foreach (var hero in CharacterMeshes.Heroes)
            {
                var parts = CharacterMeshes.Build(hero);
                Assert.Greater(parts.Head.VertexCount, 100);
                Assert.Greater(parts.Torso.VertexCount, 0);
                Assert.Greater(parts.Cape.VertexCount, 0);
            }
            var npc = CharacterMeshes.Npc("Elder Mira", 0, false);
            Assert.AreEqual(npc.Tunic.R, CharacterMeshes.Npc("Elder Mira", 0, false).Tunic.R);
        }
    }
}
