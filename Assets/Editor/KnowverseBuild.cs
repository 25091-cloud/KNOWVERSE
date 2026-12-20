using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEngine;

namespace Knowverse.EditorTools
{
    /// <summary>
    /// Android APK builds from the menu or the command line:
    ///   Unity -batchmode -quit -projectPath . -executeMethod Knowverse.EditorTools.KnowverseBuild.BuildAndroidCli
    ///         [-apkPath Builds/Android/Knowverse.apk] [-development]
    /// Exit code 0 = success, 1 = failure (CI friendly).
    /// </summary>
    public static class KnowverseBuild
    {
        public const string DefaultApkPath = "Builds/Android/Knowverse.apk";

        [MenuItem("Knowverse/Build Android APK", priority = 20)]
        public static void BuildReleaseMenu() => BuildInteractive(false);

        [MenuItem("Knowverse/Build Android APK (Development)", priority = 21)]
        public static void BuildDevelopmentMenu() => BuildInteractive(true);

        [MenuItem("Knowverse/Switch Platform to Android", priority = 22)]
        public static void SwitchToAndroid()
        {
            if (!AndroidSupportInstalled(true)) return;
            EditorUserBuildSettings.SwitchActiveBuildTarget(BuildTargetGroup.Android, BuildTarget.Android);
        }

        private static void BuildInteractive(bool development)
        {
            if (!AndroidSupportInstalled(true)) return;
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(DefaultApkPath)));
            var path = EditorUtility.SaveFilePanel("Save KNOWVERSE APK", Path.GetDirectoryName(Path.GetFullPath(DefaultApkPath)),
                development ? "Knowverse-dev.apk" : "Knowverse.apk", "apk");
            if (string.IsNullOrEmpty(path)) return;
            bool ok = Build(path, development, out var summary);
            Debug.Log(summary);
            EditorUtility.DisplayDialog(ok ? "Build succeeded" : "Build failed", summary, "OK");
            if (ok) EditorUtility.RevealInFinder(path);
        }

        public static void BuildAndroidCli()
        {
            string path = ArgValue("-apkPath") ?? DefaultApkPath;
            bool development = HasArg("-development");
            bool ok = false;
            try
            {
                if (!AndroidSupportInstalled(false)) Debug.LogError("[Knowverse] Android Build Support is not installed for this editor.");
                else
                {
                    ok = Build(path, development, out var summary);
                    Debug.Log(summary);
                }
            }
            catch (Exception e) { Debug.LogException(e); }
            if (Application.isBatchMode) EditorApplication.Exit(ok ? 0 : 1);
        }

        public static bool Build(string path, bool development, out string summary)
        {
            var setup = KnowverseSetup.Run(false);
            Debug.Log(setup.ToString());
            if (setup.Failed)
            {
                summary = "Project setup failed, so the build was not started.\n\n" + setup;
                return false;
            }

            if (EditorUserBuildSettings.activeBuildTarget != BuildTarget.Android &&
                !EditorUserBuildSettings.SwitchActiveBuildTarget(BuildTargetGroup.Android, BuildTarget.Android))
            {
                summary = "Could not switch the active platform to Android.";
                return false;
            }
            EditorUserBuildSettings.buildAppBundle = false;

            var full = Path.GetFullPath(path);
            Directory.CreateDirectory(Path.GetDirectoryName(full));
            var options = new BuildPlayerOptions
            {
                scenes = new[] { KnowverseSetup.ScenePath },
                locationPathName = full,
                target = BuildTarget.Android,
                targetGroup = BuildTargetGroup.Android,
                options = development ? BuildOptions.Development : BuildOptions.None,
            };

            BuildReport report = BuildPipeline.BuildPlayer(options);
            var s = report.summary;
            bool ok = s.result == BuildResult.Succeeded;
            summary = $"KNOWVERSE Android build: {s.result}\n{full}\n" +
                      (ok ? $"Size {s.totalSize / 1048576.0:0.0} MB, " : "") +
                      $"time {s.totalTime:mm\\:ss}, {s.totalErrors} errors, {s.totalWarnings} warnings";
            if (!ok) summary += "\nSee the Console / Editor.log for the first error.";
            return ok;
        }

        private static bool AndroidSupportInstalled(bool showDialog)
        {
            if (BuildPipeline.IsBuildTargetSupported(BuildTargetGroup.Android, BuildTarget.Android)) return true;
            if (showDialog)
                EditorUtility.DisplayDialog("Android Build Support missing",
                    "Install it from Unity Hub: Installs > (this editor) > gear icon > Add modules > Android Build Support " +
                    "(tick OpenJDK and Android SDK & NDK Tools). Then restart Unity.", "OK");
            return false;
        }

        private static string ArgValue(string name)
        {
            var args = Environment.GetCommandLineArgs();
            for (int i = 0; i < args.Length - 1; i++)
                if (string.Equals(args[i], name, StringComparison.OrdinalIgnoreCase)) return args[i + 1];
            return null;
        }

        private static bool HasArg(string name) => Array.Exists(Environment.GetCommandLineArgs(), a => string.Equals(a, name, StringComparison.OrdinalIgnoreCase));
    }
}
