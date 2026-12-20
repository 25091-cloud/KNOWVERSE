using UnityEngine;
#if KNOWVERSE_URP
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
#endif

namespace Knowverse.Settings
{
    /// <summary>Thin wrapper over URP-specific settings so the rest of the code compiles without URP.</summary>
    public static class UrpBridge
    {
#if KNOWVERSE_URP
        private static UniversalRenderPipelineAsset Asset => GraphicsSettings.currentRenderPipeline as UniversalRenderPipelineAsset;
#endif
        public static bool IsUrpActive
        {
            get
            {
#if KNOWVERSE_URP
                return Asset != null;
#else
                return false;
#endif
            }
        }

        public static void Apply(float renderScale, int msaa, float shadowDistance, int shadowResolution)
        {
#if KNOWVERSE_URP
            var a = Asset;
            if (a == null) return;
            a.renderScale = renderScale;
            a.msaaSampleCount = msaa;
            a.mainLightShadowmapResolution = shadowResolution;
#pragma warning disable 618
            a.shadowDistance = shadowDistance; // URP 17.0: asset setting (later versions read it from a Volume override)
#pragma warning restore 618
#endif
            QualitySettings.shadowDistance = shadowDistance;
        }

        public static void ConfigureCamera(Camera cam, bool shadows)
        {
#if KNOWVERSE_URP
            if (cam == null) return;
            var data = cam.GetUniversalAdditionalCameraData();
            if (data == null) return;
            data.renderShadows = shadows;
            data.renderPostProcessing = false;
            data.antialiasing = AntialiasingMode.None;
#endif
        }
    }
}
