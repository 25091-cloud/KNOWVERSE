using System.Collections.Generic;
using Knowverse.Core.World;
using UnityEngine;

namespace Knowverse.World
{
    /// <summary>
    /// Shared materials. The editor setup (Knowverse > Setup Project) saves them under Resources/Knowverse/Materials so
    /// their shaders are included in builds. If they are missing (setup not run) the library creates them at runtime,
    /// falling back to stock URP particle shaders, which also read vertex colors.
    /// </summary>
    public static class MaterialLibrary
    {
        private static readonly Dictionary<string, Material> Cache = new Dictionary<string, Material>();
        public static bool UsingFallback { get; private set; }

        public static readonly int BaseColorId = Shader.PropertyToID("_BaseColor");
        public static readonly int FadeId = Shader.PropertyToID("_Fade");
        public static readonly int EmissionId = Shader.PropertyToID("_EmissionStrength");

        public static void Init()
        {
            var probe = Stylized;
            UsingFallback = probe.shader == null || probe.shader.name != "Knowverse/Stylized";
            MeshUtil.LinearizeOnCpu = UsingFallback && QualitySettings.activeColorSpace == ColorSpace.Linear;
            if (UsingFallback) Debug.LogWarning("[Knowverse] Knowverse shaders unavailable - using fallback shaders. Run Knowverse > Setup Project.");
        }

        public static Material Stylized => Get("KV_Stylized", "Knowverse/Stylized", false, false);
        public static Material Water => Get("KV_Water", "Knowverse/Water", true, false);
        public static Material Glow => Get("KV_Glow", "Knowverse/Glow", false, true);
        public static Material Barrier => Get("KV_Barrier", "Knowverse/Barrier", true, true);

        public static Material For(MaterialKind kind)
        {
            switch (kind)
            {
                case MaterialKind.Water: return Water;
                case MaterialKind.Glow: return Glow;
                case MaterialKind.Barrier: return Barrier;
                default: return Stylized;
            }
        }

        private static Material Get(string name, string shaderName, bool transparent, bool unlit)
        {
            if (Cache.TryGetValue(name, out var m) && m) return m;
            m = Resources.Load<Material>("Knowverse/Materials/" + name);
            if (m == null)
            {
                var shader = Shader.Find(shaderName);
                if (shader != null && shader.isSupported) m = new Material(shader) { name = name };
                else m = CreateFallback(name, transparent, unlit);
            }
            Cache[name] = m;
            return m;
        }

        private static Material CreateFallback(string name, bool transparent, bool unlit)
        {
            string[] candidates = unlit
                ? new[] { "Universal Render Pipeline/Particles/Unlit", "Particles/Standard Unlit", "Sprites/Default" }
                : new[] { "Universal Render Pipeline/Particles/Simple Lit", "Universal Render Pipeline/Particles/Lit", "Particles/Standard Surface", "Sprites/Default" };
            Shader shader = null;
            foreach (var c in candidates)
            {
                shader = Shader.Find(c);
                if (shader != null && shader.isSupported) break;
            }
            var m = new Material(shader != null ? shader : Shader.Find("Hidden/InternalErrorShader")) { name = name + "_Fallback" };
            if (m.HasProperty(BaseColorId)) m.SetColor(BaseColorId, transparent ? new Color(1, 1, 1, 0.6f) : Color.white);
            if (transparent)
            {
                // URP particle shaders: _Surface 1 = transparent, blend alpha.
                if (m.HasProperty("_Surface")) m.SetFloat("_Surface", 1f);
                m.SetOverrideTag("RenderType", "Transparent");
                if (m.HasProperty("_SrcBlend")) m.SetFloat("_SrcBlend", (float)UnityEngine.Rendering.BlendMode.SrcAlpha);
                if (m.HasProperty("_DstBlend")) m.SetFloat("_DstBlend", (float)UnityEngine.Rendering.BlendMode.OneMinusSrcAlpha);
                if (m.HasProperty("_ZWrite")) m.SetFloat("_ZWrite", 0f);
                m.EnableKeyword("_SURFACE_TYPE_TRANSPARENT");
                m.renderQueue = 3000;
            }
            return m;
        }

        /// <summary>A per-instance tinted copy (used for quest markers and UI previews).</summary>
        public static Material Tinted(Material source, Color color)
        {
            var m = new Material(source);
            if (m.HasProperty(BaseColorId)) m.SetColor(BaseColorId, color);
            return m;
        }
    }
}
