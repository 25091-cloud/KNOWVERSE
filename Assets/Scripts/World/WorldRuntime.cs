using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Threading.Tasks;
using Knowverse.Core.World;
using Knowverse.Settings;
using UnityEngine;
using Debug = UnityEngine.Debug;

namespace Knowverse.World
{
    /// <summary>
    /// Turns the procedurally generated WorldModel (pure C#, built on a worker thread) into Unity objects:
    /// chunked meshes on cull layers, static colliders, interactables, barriers and the environment.
    /// The world is deterministic, so every player sees the same realm.
    /// </summary>
    public sealed class WorldRuntime : MonoBehaviour
    {
        public WorldModel Model { get; private set; }
        public bool IsReady { get; private set; }
        public string Error { get; private set; }
        public RegionBarriers Barriers { get; private set; }
        public EnvironmentController Environment { get; private set; }
        public readonly List<Interactable> Interactables = new List<Interactable>();
        public Vector3 SpawnPoint => Model.SpawnPoint.ToUnity();

        private Transform _chunks, _colliders, _props;
        public int RenderedVertices { get; private set; }

        public float HeightAt(float x, float z) => Model != null ? Model.Terrain.SurfaceHeight(x, z) : 0f;

        public IEnumerator Build(Action<float, string> progress)
        {
            progress?.Invoke(0.02f, "Shaping the realm…");
            var settings = new WorldGenSettings
            {
                DetailDensity = QualityManager.DetailDensityFor(QualityManager.Tier),
                TreeDensity = QualityManager.Tier == QualityTier.Low ? 0.7f : 1f,
            };
            List<MeshArrays> arrays = null;
            var task = Task.Run(() =>
            {
                var model = WorldGenerator.Generate(settings);
                var list = new List<MeshArrays>(model.Chunks.Count);
                foreach (var c in model.Chunks) list.Add(MeshUtil.ToArrays(c.Mesh, c.Name));
                arrays = list;
                return model;
            });
            float fake = 0.05f;
            while (!task.IsCompleted)
            {
                fake = Mathf.Min(0.5f, fake + Time.unscaledDeltaTime * 0.25f);
                progress?.Invoke(fake, "Growing forests and carving rivers…");
                yield return null;
            }
            if (task.IsFaulted)
            {
                Error = task.Exception?.GetBaseException().Message ?? "World generation failed";
                Debug.LogError("[Knowverse] " + Error);
                yield break;
            }
            Model = task.Result;

            _chunks = NewRoot("Chunks"); _colliders = NewRoot("Colliders"); _props = NewRoot("Props");
            var sw = Stopwatch.StartNew();
            for (int i = 0; i < Model.Chunks.Count; i++)
            {
                var chunk = Model.Chunks[i];
                var mesh = MeshUtil.ToMesh(arrays[i], chunk.HasCollider);
                var go = MeshUtil.CreateRenderer(chunk.Name, _chunks, mesh, MaterialLibrary.For(chunk.Material), LayerFor(chunk), chunk.CastShadows);
                go.isStatic = true;
                if (chunk.HasCollider) go.AddComponent<MeshCollider>().sharedMesh = mesh;
                RenderedVertices += arrays[i].Vertices.Length;
                arrays[i] = null; // release CPU copies as we go
                if (sw.ElapsedMilliseconds > 10)
                {
                    progress?.Invoke(0.5f + 0.35f * i / Model.Chunks.Count, "Raising villages and temples…");
                    yield return null;
                    sw.Restart();
                }
            }

            BuildColliders();
            yield return null;
            progress?.Invoke(0.9f, "Placing treasures…");
            BuildInteractables();
            Barriers = gameObject.AddComponent<RegionBarriers>();
            Barriers.Build(this, _props);
            Environment = gameObject.AddComponent<EnvironmentController>();
            Environment.Build(Model, _props);
            Model.Chunks.Clear(); // geometry now lives on the GPU; keep only layout data
            IsReady = true;
            progress?.Invoke(1f, "Ready");
        }

        private Transform NewRoot(string name)
        {
            var t = new GameObject(name).transform;
            t.SetParent(transform, false);
            return t;
        }

        private static int LayerFor(MeshChunk c)
        {
            if (c.Material == MaterialKind.Water) return Layers.Water;
            switch (c.Cull)
            {
                case CullClass.Medium: return Layers.Medium;
                case CullClass.Detail: return Layers.Detail;
                default: return Layers.Default;
            }
        }

        private void BuildColliders()
        {
            foreach (var c in Model.Colliders)
            {
                var go = new GameObject("Col") { layer = Layers.Default, isStatic = true };
                go.transform.SetParent(_colliders, false);
                go.transform.SetPositionAndRotation(c.Center.ToUnity(), Quaternion.Euler(0, c.Yaw, c.Pitch));
                if (c.Shape == ColliderShape.Box) go.AddComponent<BoxCollider>().size = c.Size.ToUnity();
                else
                {
                    var cap = go.AddComponent<CapsuleCollider>();
                    cap.radius = c.Size.X; cap.height = Mathf.Max(c.Size.Y, c.Size.X * 2);
                }
            }
            // Invisible world bounds (the mountain rim already discourages leaving).
            float h = WorldLayout.HalfSize - 6f;
            AddWall(new Vector3(0, 40, h), new Vector3(h * 2, 200, 2));
            AddWall(new Vector3(0, 40, -h), new Vector3(h * 2, 200, 2));
            AddWall(new Vector3(h, 40, 0), new Vector3(2, 200, h * 2));
            AddWall(new Vector3(-h, 40, 0), new Vector3(2, 200, h * 2));
        }

        private void AddWall(Vector3 center, Vector3 size)
        {
            var go = new GameObject("Bound") { isStatic = true };
            go.transform.SetParent(_colliders, false);
            go.transform.position = center;
            go.AddComponent<BoxCollider>().size = size;
        }

        private void BuildInteractables()
        {
            foreach (var def in Model.Interactables)
            {
                Interactable it;
                switch (def.Kind)
                {
                    case InteractableKind.Chest: it = Chest.Create(def, _props); break;
                    default: it = Signpost.Create(def, _props); break;
                }
                Interactables.Add(it);
            }
        }
    }
}
