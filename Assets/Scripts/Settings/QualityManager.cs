using System;
using Knowverse.Core.Progression;
using UnityEngine;

namespace Knowverse.Settings
{
    public enum QualityTier { Low = 0, Medium = 1, High = 2 }

    /// <summary>
    /// Mobile-first quality scaling. Auto mode picks a tier from device memory/cores; the player can override
    /// it in Settings. Drives render scale, MSAA, shadows, view distance and detail density.
    /// </summary>
    public static class QualityManager
    {
        public static QualityTier Tier { get; private set; } = QualityTier.Medium;
        public static float ViewDistance { get; private set; } = 1f;
        public static bool Shadows { get; private set; } = true;
        public static event Action Changed;

        public static string[] TierNames => new[] { "Auto", "Low", "Medium", "High" };

        public static QualityTier DetectTier()
        {
            int mem = SystemInfo.systemMemorySize;     // MB
            int cores = SystemInfo.processorCount;
            int gpuMem = SystemInfo.graphicsMemorySize;
            if (Application.isEditor) return QualityTier.High;
            if (mem >= 6000 && cores >= 8 && gpuMem >= 1500) return QualityTier.High;
            if (mem >= 3500 && cores >= 6) return QualityTier.Medium;
            return QualityTier.Low;
        }

        /// <summary>Detail/tree density used by the world generator for a tier.</summary>
        public static float DetailDensityFor(QualityTier t) => t == QualityTier.Low ? 0.45f : t == QualityTier.Medium ? 0.75f : 1f;

        public static void Apply(GameSettingsData s)
        {
            Tier = s.Quality < 0 ? DetectTier() : (QualityTier)Mathf.Clamp(s.Quality, 0, 2);
            ViewDistance = Mathf.Clamp(s.ViewDistance, 0.5f, 1.5f);
            Shadows = s.Shadows && Tier != QualityTier.Low;

            QualitySettings.vSyncCount = 0;
            Application.targetFrameRate = s.TargetFps >= 60 ? 60 : 30;
            Screen.sleepTimeout = SleepTimeout.NeverSleep;

            switch (Tier)
            {
                case QualityTier.Low:
                    UrpBridge.Apply(0.75f, 1, 35f, 512);
                    QualitySettings.lodBias = 0.6f;
                    QualitySettings.pixelLightCount = 0;
                    break;
                case QualityTier.Medium:
                    UrpBridge.Apply(0.85f, 1, 50f, 1024);
                    QualitySettings.lodBias = 1f;
                    QualitySettings.pixelLightCount = 1;
                    break;
                default:
                    UrpBridge.Apply(1f, 2, 70f, 2048);
                    QualitySettings.lodBias = 1.5f;
                    QualitySettings.pixelLightCount = 2;
                    break;
            }
            QualitySettings.shadows = Shadows ? ShadowQuality.HardOnly : ShadowQuality.Disable;
            Changed?.Invoke();
        }

        /// <summary>Per-layer cull distances (metres) for the current tier and view-distance setting.</summary>
        public static float FarClip => (Tier == QualityTier.Low ? 190f : Tier == QualityTier.Medium ? 240f : 300f) * ViewDistance;
        public static float MediumCull => (Tier == QualityTier.Low ? 70f : Tier == QualityTier.Medium ? 100f : 140f) * ViewDistance;
        public static float DetailCull => (Tier == QualityTier.Low ? 30f : Tier == QualityTier.Medium ? 45f : 65f) * ViewDistance;
    }
}
