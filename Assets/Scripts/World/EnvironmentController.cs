using System.Collections.Generic;
using Knowverse.Core.World;
using Knowverse.Settings;
using UnityEngine;
using UnityEngine.Rendering;

namespace Knowverse.World
{
    /// <summary>Sun, ambient light, fog, sky and the animated set dressing (clouds, temple crystal).</summary>
    public sealed class EnvironmentController : MonoBehaviour
    {
        public static readonly Color SkyHorizon = new Color(0.74f, 0.86f, 0.96f);
        public static readonly Color SkyTop = new Color(0.40f, 0.62f, 0.92f);

        public Light Sun { get; private set; }
        private readonly List<(Transform t, Vector3 basePos, string kind, float phase)> _animated = new List<(Transform, Vector3, string, float)>();

        public void Build(WorldModel model, Transform parent)
        {
            var sunGo = new GameObject("Sun");
            sunGo.transform.SetParent(transform, false);
            sunGo.transform.rotation = Quaternion.Euler(50f, -32f, 0f);
            Sun = sunGo.AddComponent<Light>();
            Sun.type = LightType.Directional;
            Sun.color = new Color(1f, 0.95f, 0.86f);
            Sun.intensity = 1.25f;
            Sun.shadowStrength = 0.7f;
            Sun.shadowBias = 0.05f; Sun.shadowNormalBias = 0.4f;
            RenderSettings.sun = Sun;

            RenderSettings.ambientMode = AmbientMode.Trilight;
            RenderSettings.ambientSkyColor = new Color(0.62f, 0.70f, 0.86f);
            RenderSettings.ambientEquatorColor = new Color(0.55f, 0.58f, 0.60f);
            RenderSettings.ambientGroundColor = new Color(0.36f, 0.33f, 0.29f);

            RenderSettings.fog = true;
            RenderSettings.fogMode = FogMode.Linear;
            RenderSettings.fogColor = SkyHorizon;

            var sky = Resources.Load<Material>("Knowverse/Materials/KV_Sky");
            if (sky != null) RenderSettings.skybox = sky;

            foreach (var a in model.Animated)
            {
                var mesh = MeshUtil.ToMesh(a.Mesh, a.Kind);
                var go = MeshUtil.CreateRenderer(a.Kind, parent, mesh, MaterialLibrary.For(a.Material), Layers.Default, a.Kind == "crystal");
                go.transform.SetPositionAndRotation(a.Position.ToUnity(), Quaternion.Euler(0, a.Yaw, 0));
                _animated.Add((go.transform, go.transform.position, a.Kind, Random.value * 10f));
            }
            QualityManager.Changed += ApplyQuality;
            ApplyQuality();
        }

        private void OnDestroy() => QualityManager.Changed -= ApplyQuality;

        private void ApplyQuality()
        {
            if (Sun) Sun.shadows = QualityManager.Shadows ? LightShadows.Hard : LightShadows.None;
            RenderSettings.fogStartDistance = QualityManager.FarClip * 0.35f;
            RenderSettings.fogEndDistance = QualityManager.FarClip * 0.98f;
        }

        /// <summary>Cameras without a skybox material use the horizon color.</summary>
        public static void ConfigureCamera(Camera cam)
        {
            cam.clearFlags = RenderSettings.skybox != null ? CameraClearFlags.Skybox : CameraClearFlags.SolidColor;
            cam.backgroundColor = SkyHorizon;
        }

        private void Update()
        {
            float t = Time.time;
            for (int i = 0; i < _animated.Count; i++)
            {
                var (tr, basePos, kind, phase) = _animated[i];
                if (!tr) continue;
                if (kind == "crystal")
                {
                    tr.position = basePos + Vector3.up * (Mathf.Sin(t * 1.3f + phase) * 0.25f);
                    tr.rotation = Quaternion.Euler(0, t * 25f, 0);
                }
                else
                {
                    // Clouds drift east and wrap around the realm.
                    float x = basePos.x + t * 1.2f;
                    float span = WorldLayout.HalfSize * 2f + 60f;
                    x = Mathf.Repeat(x + span / 2, span) - span / 2;
                    tr.position = new Vector3(x, basePos.y + Mathf.Sin(t * 0.1f + phase), basePos.z);
                }
            }
        }
    }
}
