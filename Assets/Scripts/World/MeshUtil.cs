using System;
using Knowverse.Core.World;
using UnityEngine;
using UnityEngine.Rendering;

namespace Knowverse.World
{
    public static class Layers
    {
        public const int Default = 0;
        public const int IgnoreRaycast = 2;
        public const int Water = 4;
        public const int UI = 5;
        public const int Player = 8;
        public const int Npc = 9;
        public const int Barrier = 10;
        public const int Medium = 20;   // medium props: culled at medium distance
        public const int Detail = 21;   // grass/flowers: culled close
        public const int Preview = 22;  // menu character preview

        /// <summary>Layers the camera collides with (terrain, buildings, barriers).</summary>
        public static int CameraObstacles => (1 << Default) | (1 << Barrier);
        /// <summary>Layers the player stands on / collides with.</summary>
        public static int Ground => (1 << Default) | (1 << Barrier);
    }

    /// <summary>Converted mesh buffers; built off the main thread, uploaded on it.</summary>
    public sealed class MeshArrays
    {
        public string Name;
        public Vector3[] Vertices;
        public Vector3[] Normals;
        public Color32[] Colors;
        public int[] Indices;
        public Bounds Bounds;
    }

    public static class MeshUtil
    {
        /// <summary>
        /// Vertex colors are authored in sRGB. The Knowverse shaders convert them in the shader; when we fall back to
        /// stock URP shaders in a linear project, colors are converted on the CPU instead.
        /// </summary>
        public static bool LinearizeOnCpu;

        public static MeshArrays ToArrays(MeshData m, string name)
        {
            int n = m.Vertices.Count;
            var a = new MeshArrays { Name = name, Vertices = new Vector3[n], Normals = new Vector3[n], Colors = new Color32[n], Indices = m.Indices.ToArray() };
            Vector3 min = new Vector3(float.MaxValue, float.MaxValue, float.MaxValue), max = -min;
            for (int i = 0; i < n; i++)
            {
                var v = m.Vertices[i];
                var p = new Vector3(v.X, v.Y, v.Z);
                a.Vertices[i] = p;
                min = Vector3.Min(min, p); max = Vector3.Max(max, p);
                var nn = m.Normals[i];
                a.Normals[i] = new Vector3(nn.X, nn.Y, nn.Z);
                var c = m.Colors[i];
                float r = c.R, g = c.G, b = c.B;
                if (LinearizeOnCpu) { r = ToLinear(r); g = ToLinear(g); b = ToLinear(b); }
                a.Colors[i] = new Color32(B(r), B(g), B(b), B(c.A));
            }
            a.Bounds = n > 0 ? new Bounds((min + max) * 0.5f, max - min) : new Bounds();
            return a;
        }

        private static byte B(float v) => (byte)Math.Round(Math.Max(0f, Math.Min(1f, v)) * 255f);

        private static float ToLinear(float c) => c <= 0.04045f ? c / 12.92f : (float)Math.Pow((c + 0.055) / 1.055, 2.4);

        public static Mesh ToMesh(MeshArrays a, bool keepReadable)
        {
            var mesh = new Mesh { name = a.Name };
            if (a.Vertices.Length > 65000) mesh.indexFormat = IndexFormat.UInt32;
            mesh.vertices = a.Vertices;
            mesh.normals = a.Normals;
            mesh.colors32 = a.Colors;
            mesh.SetTriangles(a.Indices, 0, false);
            mesh.bounds = a.Bounds;
            if (!keepReadable) mesh.UploadMeshData(true);
            return mesh;
        }

        public static Mesh ToMesh(MeshData m, string name, bool keepReadable = false) => ToMesh(ToArrays(m, name), keepReadable);

        public static GameObject CreateRenderer(string name, Transform parent, Mesh mesh, Material mat, int layer = Layers.Default, bool castShadows = true)
        {
            var go = new GameObject(name) { layer = layer };
            go.transform.SetParent(parent, false);
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            var r = go.AddComponent<MeshRenderer>();
            r.sharedMaterial = mat;
            r.shadowCastingMode = castShadows ? ShadowCastingMode.On : ShadowCastingMode.Off;
            r.receiveShadows = true;
            r.lightProbeUsage = LightProbeUsage.Off;
            r.reflectionProbeUsage = ReflectionProbeUsage.Off;
            r.allowOcclusionWhenDynamic = true;
            return go;
        }

        public static Vector3 ToUnity(this V3 v) => new Vector3(v.X, v.Y, v.Z);
        public static Color ToUnity(this C4 c) => new Color(c.R, c.G, c.B, 1f);

        public static void SetLayerRecursively(GameObject go, int layer)
        {
            go.layer = layer;
            foreach (Transform t in go.transform) SetLayerRecursively(t.gameObject, layer);
        }
    }
}
