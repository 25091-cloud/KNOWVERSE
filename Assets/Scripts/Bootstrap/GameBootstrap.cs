using UnityEngine;

namespace Knowverse
{
    /// <summary>
    /// Starts KNOWVERSE automatically after the first scene loads, so the game runs from any scene
    /// (including the generated Assets/Scenes/Main.unity) without hand-placed objects.
    /// </summary>
    public static class GameBootstrap
    {
        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        private static void Start()
        {
            if (Object.FindAnyObjectByType<DisableKnowverseBootstrap>() != null) return;
            Application.runInBackground = false;
            Game.Ensure();
        }
    }

    /// <summary>Add to a scene to stop the automatic bootstrap (e.g. for isolated test scenes).</summary>
    public sealed class DisableKnowverseBootstrap : MonoBehaviour { }
}
