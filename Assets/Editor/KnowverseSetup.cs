using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Text;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;
#if KNOWVERSE_URP
using UnityEngine.Rendering.Universal;
#endif

namespace Knowverse.EditorTools
{
    /// <summary>
    /// One-click (and automatic, on first open) project configuration:
    /// layers, Android player settings, URP pipeline asset, Knowverse materials, placeholder app icon,
    /// the bootstrap scene and build settings. Every step is idempotent and reported.
    /// The game world itself is generated at runtime, so the scene only needs to exist.
    /// </summary>
    [InitializeOnLoad]
    public static class KnowverseSetup
    {
        public const string ScenePath = "Assets/Scenes/Main.unity";
        public const string SettingsDir = "Assets/Settings";
        public const string MaterialsDir = "Assets/Resources/Knowverse/Materials";
        public const string UrpAssetPath = "Assets/Settings/KV_URP.asset";
        public const string UrpRendererPath = "Assets/Settings/KV_URP_Renderer.asset";
        public const string IconPath = "Assets/Settings/KV_Icon.png";
        public const string ConfigPath = "Assets/Resources/Knowverse/KnowverseConfig.json";
        public const string ApplicationId = "com.knowverse.game";

        private const int SetupVersion = 1;
        private const string MarkerPath = "ProjectSettings/KnowverseSetup.txt";

        private static readonly (int index, string name)[] LayerNames =
        {
            (8, "Player"), (9, "Npc"), (10, "Barrier"), (20, "Medium"), (21, "Detail"), (22, "Preview"),
        };

        private static readonly (string material, string shader)[] Materials =
        {
            ("KV_Stylized", "Knowverse/Stylized"),
            ("KV_Water", "Knowverse/Water"),
            ("KV_Glow", "Knowverse/Glow"),
            ("KV_Barrier", "Knowverse/Barrier"),
        };

        static KnowverseSetup()
        {
            if (Application.isBatchMode) return; // CI / command line call Run() explicitly
            EditorApplication.delayCall += AutoRun;
        }

        private static void AutoRun()
        {
            if (EditorApplication.isPlayingOrWillChangePlaymode) return;
            if (EditorApplication.isCompiling || EditorApplication.isUpdating)
            {
                EditorApplication.delayCall += AutoRun;
                return;
            }
            if (!NeedsSetup(out var reason)) return;
            Debug.Log("[Knowverse] Running automatic project setup (" + reason + ")");
            var report = Run(false);
            Debug.Log(report.ToString());
        }

        [MenuItem("Knowverse/Setup Project", priority = 0)]
        public static void RunFromMenu()
        {
            var report = Run(true);
            Debug.Log(report.ToString());
            EditorUtility.DisplayDialog("KNOWVERSE setup", report.ToString(), "OK");
        }

        /// <summary>Command line: Unity -batchmode -quit -projectPath . -executeMethod Knowverse.EditorTools.KnowverseSetup.RunCli</summary>
        public static void RunCli()
        {
            var report = Run(true);
            Debug.Log(report.ToString());
            if (Application.isBatchMode) EditorApplication.Exit(report.Failed ? 1 : 0);
        }

        public static bool NeedsSetup(out string reason)
        {
            reason = null;
            if (!File.Exists(MarkerPath)) reason = "first run";
            else if (!File.Exists(ScenePath)) reason = "main scene missing";
            else if (GraphicsSettings.defaultRenderPipeline == null) reason = "no render pipeline assigned";
            else
            {
                foreach (var (material, _) in Materials)
                    if (!File.Exists($"{MaterialsDir}/{material}.mat")) { reason = material + " missing"; break; }
            }
            return reason != null;
        }

        public sealed class Report
        {
            private readonly StringBuilder _sb = new StringBuilder();
            public bool Failed { get; private set; }
            public bool NeedsRestart { get; set; }
            public void Ok(string m) => _sb.AppendLine("OK    " + m);
            public void Warn(string m) => _sb.AppendLine("WARN  " + m);
            public void Fail(string m) { Failed = true; _sb.AppendLine("FAIL  " + m); }
            public override string ToString() =>
                "KNOWVERSE project setup " + (Failed ? "finished with errors" : "complete") + "\n\n" + _sb +
                (NeedsRestart ? "\nRestart the Unity editor so the input backend change takes effect." : "");
        }

        /// <summary>Runs every setup step. forcePlayerSettings re-applies Android player settings even if done before.</summary>
        public static Report Run(bool forcePlayerSettings)
        {
            var report = new Report();
            Step(report, "folders", () => { EnsureFolder(SettingsDir); EnsureFolder(MaterialsDir); EnsureFolder("Assets/Scenes"); report.Ok("Folders"); });
            Step(report, "layers", () => ConfigureLayers(report));
            bool firstRun = !File.Exists(MarkerPath);
            if (firstRun || forcePlayerSettings) Step(report, "player settings", () => ConfigurePlayerSettings(report));
            else report.Ok("Player settings (already applied; use the menu to re-apply)");
            Step(report, "input handling", () => ConfigureInputHandling(report));
            Step(report, "render pipeline", () => ConfigureRenderPipeline(report));
            Step(report, "materials", () => CreateMaterials(report));
            Step(report, "app icon", () => ConfigureIcon(report));
            Step(report, "scene", () => EnsureScene(report));
            Step(report, "backend config", () => CheckBackendConfig(report));

            AssetDatabase.SaveAssets();
            if (!report.Failed) File.WriteAllText(MarkerPath, "Knowverse setup version " + SetupVersion + "\n");
            return report;
        }

        private static void Step(Report report, string name, Action action)
        {
            try { action(); }
            catch (Exception e)
            {
                report.Fail(name + ": " + e.Message);
                Debug.LogException(e);
            }
        }

        public static void EnsureFolder(string path)
        {
            if (AssetDatabase.IsValidFolder(path)) return;
            var parent = Path.GetDirectoryName(path)?.Replace('\\', '/');
            if (!string.IsNullOrEmpty(parent) && !AssetDatabase.IsValidFolder(parent)) EnsureFolder(parent);
            AssetDatabase.CreateFolder(parent, Path.GetFileName(path));
        }

        // ---------------------------------------------------------------- layers

        private static void ConfigureLayers(Report report)
        {
            var assets = AssetDatabase.LoadAllAssetsAtPath("ProjectSettings/TagManager.asset");
            if (assets == null || assets.Length == 0) { report.Warn("TagManager not found; layers stay unnamed (the game uses layer indices, so it still works)"); return; }
            var so = new SerializedObject(assets[0]);
            var layers = so.FindProperty("layers");
            if (layers == null || !layers.isArray) { report.Warn("Layer list not found in TagManager"); return; }
            var conflicts = new List<string>();
            foreach (var (index, name) in LayerNames)
            {
                if (index >= layers.arraySize) continue;
                var p = layers.GetArrayElementAtIndex(index);
                if (string.IsNullOrEmpty(p.stringValue)) p.stringValue = name;
                else if (p.stringValue != name) conflicts.Add($"{index} is '{p.stringValue}'");
            }
            so.ApplyModifiedPropertiesWithoutUndo();
            if (conflicts.Count > 0) report.Warn("Layers kept as named by you (" + string.Join(", ", conflicts) + "). Knowverse uses layers 8-10 and 20-22 by index.");
            else report.Ok("Layers: Player(8) Npc(9) Barrier(10) Medium(20) Detail(21) Preview(22)");
        }

        // ---------------------------------------------------------------- player settings

        private static void ConfigurePlayerSettings(Report report)
        {
            PlayerSettings.companyName = "Knowverse";
            PlayerSettings.productName = "KNOWVERSE";
            PlayerSettings.bundleVersion = "0.1.0";
            PlayerSettings.SetApplicationIdentifier(NamedBuildTarget.Android, ApplicationId);
            PlayerSettings.Android.bundleVersionCode = Math.Max(1, PlayerSettings.Android.bundleVersionCode);

            PlayerSettings.defaultInterfaceOrientation = UIOrientation.AutoRotation;
            PlayerSettings.allowedAutorotateToLandscapeLeft = true;
            PlayerSettings.allowedAutorotateToLandscapeRight = true;
            PlayerSettings.allowedAutorotateToPortrait = false;
            PlayerSettings.allowedAutorotateToPortraitUpsideDown = false;

            PlayerSettings.colorSpace = ColorSpace.Linear;
            PlayerSettings.SetScriptingBackend(NamedBuildTarget.Android, ScriptingImplementation.IL2CPP);
            PlayerSettings.Android.targetArchitectures = AndroidArchitecture.ARM64;
            PlayerSettings.Android.forceInternetPermission = true;
            PlayerSettings.Android.renderOutsideSafeArea = true;
            PlayerSettings.runInBackground = false;
            report.Ok($"Player settings: {ApplicationId}, landscape, Linear color, IL2CPP ARM64, internet permission");
        }

        private static void ConfigureInputHandling(Report report)
        {
#if KNOWVERSE_INPUTSYSTEM
            var assets = AssetDatabase.LoadAllAssetsAtPath("ProjectSettings/ProjectSettings.asset");
            if (assets == null || assets.Length == 0) { report.Warn("ProjectSettings.asset not found"); return; }
            var so = new SerializedObject(assets[0]);
            var p = so.FindProperty("activeInputHandler");
            if (p == null) { report.Warn("Active Input Handling not found; set Player > Other Settings > Active Input Handling to 'Both'"); return; }
            if (p.intValue == 0)
            {
                p.intValue = 2; // Both: Input System package + legacy fallback
                so.ApplyModifiedPropertiesWithoutUndo();
                report.NeedsRestart = true;
                report.Ok("Active Input Handling set to Both (restart required)");
            }
            else report.Ok("Active Input Handling: " + (p.intValue == 1 ? "Input System" : "Both"));
#else
            report.Warn("Input System package not installed; using the legacy Input Manager (works, but install com.unity.inputsystem for gamepad support)");
#endif
        }

        // ---------------------------------------------------------------- URP

        private static void ConfigureRenderPipeline(Report report)
        {
#if KNOWVERSE_URP
            var asset = AssetDatabase.LoadAssetAtPath<UniversalRenderPipelineAsset>(UrpAssetPath);
            if (asset == null)
            {
                var data = CreateRendererData();
                asset = UniversalRenderPipelineAsset.Create(data);
                AssetDatabase.CreateAsset(asset, UrpAssetPath);
            }

            // Mobile-friendly defaults. QualityManager adjusts render scale, MSAA and shadows at runtime per device tier.
            asset.supportsHDR = false;
            asset.supportsCameraDepthTexture = false;
            asset.supportsCameraOpaqueTexture = false;
            asset.msaaSampleCount = 2;
            asset.renderScale = 1f;
            asset.mainLightShadowmapResolution = 1024;
            asset.useSRPBatcher = true;
            EditorUtility.SetDirty(asset);

            GraphicsSettings.defaultRenderPipeline = asset;
            int current = QualitySettings.GetQualityLevel();
            for (int i = 0; i < QualitySettings.names.Length; i++)
            {
                QualitySettings.SetQualityLevel(i, false);
                QualitySettings.renderPipeline = asset;
            }
            QualitySettings.SetQualityLevel(current, false);
            EnsureUrpGlobalSettings();
            report.Ok("URP asset assigned to Graphics and all quality levels (" + UrpAssetPath + ")");
#else
            report.Fail("Universal RP package (com.unity.render-pipelines.universal) is not installed. Open Window > Package Manager and install it, then run Knowverse > Setup Project again.");
#endif
        }

#if KNOWVERSE_URP
        private static ScriptableRendererData CreateRendererData()
        {
            // URP's own helper also assigns the default post-processing data. It is internal, so call it via reflection
            // and fall back to a plain renderer asset if the signature differs in this URP version.
            var method = typeof(UniversalRenderPipelineAsset).GetMethod("CreateRendererAsset", BindingFlags.NonPublic | BindingFlags.Static);
            if (method != null)
            {
                var ps = method.GetParameters();
                if (ps.Length == 4 && ps[0].ParameterType == typeof(string) && ps[1].ParameterType.IsEnum && ps[2].ParameterType == typeof(bool))
                {
                    try
                    {
                        var type = Enum.Parse(ps[1].ParameterType, "UniversalRenderer");
                        if (method.Invoke(null, new[] { UrpRendererPath, type, false, "Renderer" }) is ScriptableRendererData created) return created;
                    }
                    catch (Exception e) { Debug.LogWarning("[Knowverse] URP CreateRendererAsset failed, using fallback: " + e.Message); }
                }
            }
            var data = ScriptableObject.CreateInstance<UniversalRendererData>();
            AssetDatabase.CreateAsset(data, UrpRendererPath);
            return data;
        }

        private static void EnsureUrpGlobalSettings()
        {
            // Unity 6 URP needs a global settings asset. URP normally creates it on its own; this makes sure it exists
            // before a command-line build. Internal API, so best effort via reflection.
            try
            {
                var type = typeof(UniversalRenderPipelineAsset).Assembly.GetType("UnityEngine.Rendering.Universal.UniversalRenderPipelineGlobalSettings");
                var ensure = type?.GetMethod("Ensure", BindingFlags.Static | BindingFlags.NonPublic | BindingFlags.Public);
                if (ensure == null) return;
                var args = new object[ensure.GetParameters().Length];
                for (int i = 0; i < args.Length; i++)
                {
                    var p = ensure.GetParameters()[i];
                    args[i] = p.HasDefaultValue ? p.DefaultValue : (p.ParameterType == typeof(bool) ? (object)true : null);
                }
                ensure.Invoke(null, args);
            }
            catch (Exception e) { Debug.Log("[Knowverse] URP global settings will be created by URP: " + e.Message); }
        }
#endif

        // ---------------------------------------------------------------- materials

        private static void CreateMaterials(Report report)
        {
            int created = 0, broken = 0;
            foreach (var (name, shaderName) in Materials)
            {
                string path = $"{MaterialsDir}/{name}.mat";
                var shader = Shader.Find(shaderName);
                if (shader == null)
                {
                    report.Fail($"Shader '{shaderName}' not found (expected in Assets/Shaders)");
                    broken++;
                    continue;
                }
                if (ShaderUtil.ShaderHasError(shader))
                {
                    // Leave no material behind: the runtime then falls back to stock URP shaders instead of pink.
                    if (File.Exists(path)) AssetDatabase.DeleteAsset(path);
                    report.Warn($"Shader '{shaderName}' has compile errors; the game will use fallback shaders. See the Console.");
                    broken++;
                    continue;
                }
                var mat = AssetDatabase.LoadAssetAtPath<Material>(path);
                if (mat == null)
                {
                    mat = new Material(shader) { name = name, enableInstancing = false };
                    AssetDatabase.CreateAsset(mat, path);
                    created++;
                }
                else if (mat.shader != shader)
                {
                    mat.shader = shader;
                    EditorUtility.SetDirty(mat);
                }
            }

            string skyPath = $"{MaterialsDir}/KV_Sky.mat";
            if (AssetDatabase.LoadAssetAtPath<Material>(skyPath) == null)
            {
                var skyShader = Shader.Find("Skybox/Procedural");
                if (skyShader != null)
                {
                    var sky = new Material(skyShader) { name = "KV_Sky" };
                    sky.SetFloat("_SunDisk", 1f);
                    sky.DisableKeyword("_SUNDISK_NONE");
                    sky.DisableKeyword("_SUNDISK_HIGH_QUALITY");
                    sky.EnableKeyword("_SUNDISK_SIMPLE");
                    sky.SetFloat("_SunSize", 0.045f);
                    sky.SetFloat("_SunSizeConvergence", 5f);
                    sky.SetFloat("_AtmosphereThickness", 0.85f);
                    sky.SetColor("_SkyTint", new Color(0.55f, 0.68f, 0.95f));
                    sky.SetColor("_GroundColor", new Color(0.45f, 0.52f, 0.46f));
                    sky.SetFloat("_Exposure", 1.2f);
                    AssetDatabase.CreateAsset(sky, skyPath);
                    created++;
                }
                else report.Warn("Skybox/Procedural shader not found; the sky will use a solid horizon color");
            }
            if (broken == 0) report.Ok($"Materials in {MaterialsDir} ({created} created)");
        }

        // ---------------------------------------------------------------- icon (PLACEHOLDER art)

        private static void ConfigureIcon(Report report)
        {
            if (!File.Exists(IconPath))
            {
                File.WriteAllBytes(IconPath, PlaceholderIcon.Generate(512).EncodeToPNG());
                AssetDatabase.ImportAsset(IconPath, ImportAssetOptions.ForceSynchronousImport);
            }
            var icon = AssetDatabase.LoadAssetAtPath<Texture2D>(IconPath);
            if (icon == null) { report.Warn("Could not load the generated icon"); return; }

            // SetIcons(NamedBuildTarget, ...) replaced SetIconsForTargetGroup in newer editors: pick whichever exists.
            var t = typeof(PlayerSettings);
            var setIcons = t.GetMethod("SetIcons", new[] { typeof(NamedBuildTarget), typeof(Texture2D[]), typeof(IconKind) });
            if (setIcons != null) setIcons.Invoke(null, new object[] { NamedBuildTarget.Unknown, new[] { icon }, IconKind.Any });
            else
            {
                var legacy = t.GetMethod("SetIconsForTargetGroup", new[] { typeof(BuildTargetGroup), typeof(Texture2D[]) });
                if (legacy == null) { report.Warn("Could not assign the app icon automatically; set it in Player Settings > Icon"); return; }
                legacy.Invoke(null, new object[] { BuildTargetGroup.Unknown, new[] { icon } });
            }
            report.Ok("App icon (generated placeholder: " + IconPath + ")");
        }

        // ---------------------------------------------------------------- scene

        private static void EnsureScene(Report report)
        {
            if (!File.Exists(ScenePath))
            {
                var active = SceneManager.GetActiveScene();
                bool replaceUntitled = string.IsNullOrEmpty(active.path) && !active.isDirty && SceneManager.sceneCount == 1;
                var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, replaceUntitled ? NewSceneMode.Single : NewSceneMode.Additive);
                var marker = new GameObject("KNOWVERSE - the world is generated at runtime. Press Play.");
                SceneManager.MoveGameObjectToScene(marker, scene);
                if (!EditorSceneManager.SaveScene(scene, ScenePath)) throw new IOException("Could not save " + ScenePath);
                if (!replaceUntitled) EditorSceneManager.CloseScene(scene, true);
                report.Ok("Created " + ScenePath);
            }
            else report.Ok("Scene " + ScenePath);

            var scenes = new List<EditorBuildSettingsScene>(EditorBuildSettings.scenes);
            int idx = scenes.FindIndex(s => s.path == ScenePath);
            if (idx != 0 || !scenes[0].enabled)
            {
                if (idx >= 0) scenes.RemoveAt(idx);
                scenes.Insert(0, new EditorBuildSettingsScene(ScenePath, true));
                EditorBuildSettings.scenes = scenes.ToArray();
            }
            report.Ok("Build settings: Main scene first");

            var current = SceneManager.GetActiveScene();
            if (string.IsNullOrEmpty(current.path) && !current.isDirty && SceneManager.sceneCount == 1 && !Application.isBatchMode)
                EditorSceneManager.OpenScene(ScenePath, OpenSceneMode.Single);
        }

        [MenuItem("Knowverse/Open Main Scene", priority = 1)]
        public static void OpenMainScene()
        {
            if (!File.Exists(ScenePath)) Run(false);
            if (EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo()) EditorSceneManager.OpenScene(ScenePath, OpenSceneMode.Single);
        }

        // ---------------------------------------------------------------- backend config

        private static void CheckBackendConfig(Report report)
        {
            if (!File.Exists(ConfigPath)) { report.Warn("No " + ConfigPath + ": the game runs offline with the starter adventure. See Documentation/SETUP.md"); return; }
            var text = File.ReadAllText(ConfigPath);
            if (!Knowverse.Core.Json.JsonParser.TryParse(text, out var json, out var error)) { report.Fail("KnowverseConfig.json is not valid JSON: " + error); return; }
            var url = json["supabaseUrl"].AsString("");
            var key = json["supabaseAnonKey"].AsString("");
            if (string.IsNullOrWhiteSpace(url) || string.IsNullOrWhiteSpace(key)) report.Warn("Supabase URL/key empty: offline mode (starter adventure only)");
            else if (LooksSecret(key)) report.Fail("KnowverseConfig.json contains a SECRET key. Use the publishable/anon key only; secrets belong in Supabase Edge Function secrets.");
            else report.Ok("Backend: " + url);
        }

        private static bool LooksSecret(string key)
        {
            if (key.StartsWith("sb_secret_", StringComparison.Ordinal) || key.StartsWith("sk-ant-", StringComparison.Ordinal)) return true;
            // Legacy JWT keys: reject the service_role key.
            var parts = key.Split('.');
            if (parts.Length != 3) return false;
            try
            {
                var payload = parts[1].Replace('-', '+').Replace('_', '/');
                payload = payload.PadRight(payload.Length + (4 - payload.Length % 4) % 4, '=');
                var jsonText = Encoding.UTF8.GetString(Convert.FromBase64String(payload));
                return jsonText.Contains("\"service_role\"");
            }
            catch (FormatException) { return false; }
        }

        [MenuItem("Knowverse/Select Backend Config", priority = 40)]
        public static void SelectConfig()
        {
            var asset = AssetDatabase.LoadAssetAtPath<TextAsset>(ConfigPath);
            if (asset != null) { Selection.activeObject = asset; EditorGUIUtility.PingObject(asset); }
            else EditorUtility.DisplayDialog("KNOWVERSE", ConfigPath + " does not exist. See Documentation/SETUP.md.", "OK");
        }

        [MenuItem("Knowverse/Delete Local Save Data", priority = 41)]
        public static void DeleteLocalSave()
        {
            if (!EditorUtility.DisplayDialog("Delete local save?", "Deletes the editor's local KNOWVERSE save, cached adventures and session (cloud data is not touched).", "Delete", "Cancel")) return;
            foreach (var key in new[] { "kv_auth_session", "kv_last_position", "kv_offline_ok" }) PlayerPrefs.DeleteKey(key);
            PlayerPrefs.Save();
            var root = Application.persistentDataPath;
            foreach (var f in new[] { "knowverse_save.json", "knowverse_save.json.bak", "knowverse_save.json.tmp" })
            {
                var p = Path.Combine(root, f);
                if (File.Exists(p)) File.Delete(p);
            }
            var dir = Path.Combine(root, "adventures");
            if (Directory.Exists(dir)) Directory.Delete(dir, true);
            Debug.Log("[Knowverse] Local save data deleted: " + root);
        }
    }

    /// <summary>PLACEHOLDER app icon: a glowing crystal on a twilight gradient, drawn procedurally (no external art).</summary>
    internal static class PlaceholderIcon
    {
        public static Texture2D Generate(int size)
        {
            var tex = new Texture2D(size, size, TextureFormat.RGBA32, false);
            var px = new Color32[size * size];
            Color top = new Color(0.16f, 0.12f, 0.42f), bottom = new Color(0.05f, 0.35f, 0.55f);
            Color crystalA = new Color(0.55f, 0.95f, 1f), crystalB = new Color(0.3f, 0.6f, 1f);
            for (int y = 0; y < size; y++)
            {
                for (int x = 0; x < size; x++)
                {
                    float u = (x + 0.5f) / size * 2f - 1f, v = (y + 0.5f) / size * 2f - 1f;
                    var c = Color.Lerp(bottom, top, (v + 1f) * 0.5f);
                    float r = Mathf.Sqrt(u * u + v * v);
                    c += new Color(0.35f, 0.6f, 0.9f) * Mathf.Clamp01(0.55f - r) * 0.8f;

                    // Diamond crystal: |u|/w + |v|/h <= 1, split into two facets.
                    float d = Mathf.Abs(u) / 0.34f + Mathf.Abs(v - 0.02f) / 0.62f;
                    float edge = Mathf.Clamp01((1f - d) * 40f);
                    var facet = u < 0 ? crystalA : crystalB;
                    if (v > 0.02f) facet = Color.Lerp(facet, Color.white, 0.25f);
                    c = Color.Lerp(c, facet, edge);

                    // Small sparkles.
                    float s1 = Mathf.Clamp01(1f - (Mathf.Abs(u - 0.5f) * Mathf.Abs(v - 0.45f)) * 900f);
                    float s2 = Mathf.Clamp01(1f - (Mathf.Abs(u + 0.55f) * Mathf.Abs(v + 0.4f)) * 1400f);
                    c = Color.Lerp(c, Color.white, Mathf.Max(s1, s2) * 0.9f);
                    c.a = 1f;
                    px[y * size + x] = c;
                }
            }
            tex.SetPixels32(px);
            tex.Apply(false);
            return tex;
        }
    }
}
