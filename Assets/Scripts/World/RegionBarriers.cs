using System.Collections.Generic;
using Knowverse.Audio;
using Knowverse.Core.Quests;
using Knowverse.Core.World;
using UnityEngine;

namespace Knowverse.World
{
    /// <summary>
    /// Magical seals around locked regions. A seal opens ONLY when AdventureProgress says the region is unlocked
    /// (i.e. the required levels' missions and final challenges are passed) - never by visiting.
    /// </summary>
    public sealed class RegionBarriers : MonoBehaviour
    {
        private sealed class Seal
        {
            public RegionDef Region;
            public GameObject Root;
            public MeshRenderer Renderer;
            public float Fade = 1f;     // 1 visible, 0 gone
            public bool Locked = true;
            public MaterialPropertyBlock Block;
        }

        private readonly List<Seal> _seals = new List<Seal>();
        private float _hintCooldown;

        public void Build(WorldRuntime world, Transform parent)
        {
            foreach (var r in WorldLayout.Regions)
            {
                if (!r.HasBarrier) continue;
                float minH = float.MaxValue, maxH = float.MinValue;
                const int samples = 48;
                var root = new GameObject("Seal_" + r.Id) { layer = Layers.Barrier };
                root.transform.SetParent(parent, false);
                root.transform.position = new Vector3(r.CenterX, 0, r.CenterZ);
                for (int i = 0; i < samples; i++)
                {
                    float a = i * Mathf.PI * 2f / samples;
                    float x = r.CenterX + Mathf.Cos(a) * r.Radius, z = r.CenterZ + Mathf.Sin(a) * r.Radius;
                    float h = world.HeightAt(x, z);
                    minH = Mathf.Min(minH, h); maxH = Mathf.Max(maxH, h);

                    var col = new GameObject("Wall") { layer = Layers.Barrier };
                    col.transform.SetParent(root.transform, false);
                    col.transform.position = new Vector3(x, h + 4f, z);
                    col.transform.rotation = Quaternion.Euler(0, -a * Mathf.Rad2Deg, 0);
                    col.AddComponent<BoxCollider>().size = new Vector3(1.2f, 14f, 2f * Mathf.PI * r.Radius / samples + 0.6f);
                }
                float height = maxH - minH + 9f;
                var ring = MeshUtil.CreateRenderer("Ring", root.transform, MeshUtil.ToMesh(Props.BarrierRing(r.Radius, height), "Barrier_" + r.Id),
                    MaterialLibrary.Barrier, Layers.Barrier, false);
                ring.transform.position = new Vector3(r.CenterX, minH - 1.5f, r.CenterZ);
                _seals.Add(new Seal { Region = r, Root = root, Renderer = ring.GetComponent<MeshRenderer>(), Block = new MaterialPropertyBlock() });
            }
        }

        /// <summary>Applies lock state. Newly unlocked seals dissolve with an effect; on load they vanish instantly.</summary>
        public void Refresh(AdventureProgress progress, bool animate)
        {
            foreach (var s in _seals)
            {
                bool locked = progress != null && !progress.IsRegionUnlocked(s.Region.Index);
                if (locked)
                {
                    s.Locked = true;
                    s.Root.SetActive(true);
                    s.Fade = 1f;
                    SetColliders(s, true);
                    Apply(s);
                }
                else if (s.Locked)
                {
                    s.Locked = false;
                    SetColliders(s, false);
                    if (animate) AudioManager.Instance?.PlayUi(Sfx.Unlock);   // Update() dissolves it
                    else { s.Fade = 0f; s.Root.SetActive(false); }
                }
            }
        }

        private static void SetColliders(Seal s, bool on)
        {
            foreach (var c in s.Root.GetComponentsInChildren<Collider>(true)) c.enabled = on;
        }

        public bool IsSealed(int region)
        {
            foreach (var s in _seals) if (s.Region.Index == region) return s.Locked;
            return false;
        }

        private void Apply(Seal s)
        {
            s.Renderer.GetPropertyBlock(s.Block);
            s.Block.SetFloat(MaterialLibrary.FadeId, s.Fade);
            s.Renderer.SetPropertyBlock(s.Block);
        }

        private void Update()
        {
            foreach (var s in _seals)
            {
                if (s.Locked || !s.Root.activeSelf) continue;
                s.Fade = Mathf.MoveTowards(s.Fade, 0f, Time.deltaTime * 0.6f);
                Apply(s);
                if (s.Fade <= 0f) s.Root.SetActive(false);
            }

            // Explain the seal when the player walks into it.
            _hintCooldown -= Time.deltaTime;
            var game = Game.Instance;
            if (_hintCooldown > 0 || game == null || game.Player == null || game.Progress == null) return;
            var p = game.Player.transform.position;
            foreach (var s in _seals)
            {
                if (!s.Locked) continue;
                float d = Mathf.Abs(new Vector2(p.x - s.Region.CenterX, p.z - s.Region.CenterZ).magnitude - s.Region.Radius);
                if (d > 2.2f) continue;
                var blocking = game.Progress.BlockingLevelForRegion(s.Region.Index);
                string need = blocking != null ? $"complete \"{blocking.Title}\" and its final challenge" : "finish your current adventure";
                GameEvents.RaiseToast($"{s.Region.Name} is sealed. To open it, {need}.", ToastKind.Warning);
                _hintCooldown = 8f;
                break;
            }
        }
    }
}
