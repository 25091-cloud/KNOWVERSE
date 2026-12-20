using System.Collections.Generic;
using Knowverse.Audio;
using Knowverse.Core.Quests;
using Knowverse.Core.World;
using Knowverse.UI;
using UnityEngine;

namespace Knowverse.World
{
    /// <summary>Anything the player can use with the Interact button (NPCs, chests, signposts).</summary>
    public abstract class Interactable : MonoBehaviour
    {
        public static readonly List<Interactable> All = new List<Interactable>();

        public virtual string Prompt => "Interact";
        public virtual Icon PromptIcon => Icon.Hand;
        public virtual float Radius => 2.8f;
        public virtual bool CanInteract => true;
        /// <summary>Point used for distance checks and camera framing.</summary>
        public virtual Vector3 FocusPoint => transform.position + Vector3.up * 1.2f;
        public abstract void Interact();

        protected virtual void OnEnable() => All.Add(this);
        protected virtual void OnDisable() => All.Remove(this);
    }

    public sealed class Chest : Interactable
    {
        private InteractableDef _def;
        private Transform _lid;
        private float _open, _openTarget;
        private bool Claimed => Game.Instance != null && Game.Instance.Save.ClaimedRewards.Contains("chest:" + _def.Id);

        public override string Prompt => "Open Chest";
        public override Icon PromptIcon => Icon.Chest;
        public override bool CanInteract => !Claimed;

        public static Chest Create(InteractableDef def, Transform parent)
        {
            var go = new GameObject(def.Id);
            go.transform.SetParent(parent, false);
            go.transform.SetPositionAndRotation(def.Position.ToUnity(), Quaternion.Euler(0, def.Yaw, 0));
            var mat = MaterialLibrary.Stylized;
            MeshUtil.CreateRenderer("Base", go.transform, MeshUtil.ToMesh(Props.ChestBase(), "ChestBase"), mat);
            var lidPivot = new GameObject("LidPivot").transform;
            lidPivot.SetParent(go.transform, false);
            lidPivot.localPosition = new Vector3(0, 0.6f, 0.325f);
            MeshUtil.CreateRenderer("Lid", lidPivot, MeshUtil.ToMesh(Props.ChestLid(), "ChestLid"), mat);
            var col = go.AddComponent<BoxCollider>();
            col.center = new Vector3(0, 0.42f, 0); col.size = new Vector3(1.05f, 0.85f, 0.7f);
            var c = go.AddComponent<Chest>();
            c._def = def; c._lid = lidPivot;
            return c;
        }

        private void Start()
        {
            if (Claimed) { _open = _openTarget = 1f; ApplyLid(); }
        }

        public override void Interact()
        {
            var game = Game.Instance;
            if (game == null || !MissionCompletion.TryOpenChest(game.Save, _def.Id))
            {
                GameEvents.RaiseToast("This chest is empty.", ToastKind.Info);
                return;
            }
            _openTarget = 1f;
            AudioManager.Instance?.PlayAt(Sfx.Chest, transform.position);
            GameEvents.RaiseToast($"+{MissionCompletion.ChestCoins} coins found in the chest!", ToastKind.Reward);
            game.OnRewardClaimed();
        }

        private void Update()
        {
            if (Mathf.Approximately(_open, _openTarget)) return;
            _open = Mathf.MoveTowards(_open, _openTarget, Time.deltaTime * 2f);
            ApplyLid();
        }

        private void ApplyLid()
        {
            float t = 1f - (1f - _open) * (1f - _open);
            _lid.localRotation = Quaternion.Euler(105f * t, 0, 0);
        }
    }

    public sealed class Signpost : Interactable
    {
        private InteractableDef _def;
        public override string Prompt => "Read Sign";
        public override Icon PromptIcon => Icon.Book;
        public override Vector3 FocusPoint => transform.position + Vector3.up * 1.6f;

        public static Signpost Create(InteractableDef def, Transform parent)
        {
            var go = new GameObject(def.Id);
            go.transform.SetParent(parent, false);
            go.transform.SetPositionAndRotation(def.Position.ToUnity(), Quaternion.Euler(0, def.Yaw, 0));
            MeshUtil.CreateRenderer("Mesh", go.transform, MeshUtil.ToMesh(Props.Signpost(), "Signpost"), MaterialLibrary.Stylized);
            var col = go.AddComponent<CapsuleCollider>();
            col.center = new Vector3(0, 1.1f, 0); col.radius = 0.15f; col.height = 2.2f;
            var s = go.AddComponent<Signpost>();
            s._def = def;
            return s;
        }

        public override void Interact()
        {
            var game = Game.Instance;
            string status = "";
            if (game != null && game.Progress != null && _def.Region > 0)
            {
                if (game.Progress.IsRegionUnlocked(_def.Region)) status = "\n\n<color=#7CE6A0>The way is open.</color>";
                else
                {
                    var blocking = game.Progress.BlockingLevelForRegion(_def.Region);
                    status = blocking != null
                        ? $"\n\n<color=#FFB14A>Sealed. Complete \"{blocking.Title}\" (all missions and its final challenge) to open it.</color>"
                        : "\n\n<color=#FFB14A>Sealed. Finish your current adventure to open it.</color>";
                }
            }
            game?.UI.ShowInfo(_def.Title, _def.Text + status, Icon.Book);
        }
    }
}
