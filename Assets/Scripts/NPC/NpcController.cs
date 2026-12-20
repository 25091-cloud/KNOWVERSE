using System.Collections.Generic;
using Knowverse.Core.Data;
using Knowverse.Core.Quests;
using Knowverse.Core.World;
using Knowverse.Player;
using Knowverse.UI;
using Knowverse.World;
using UnityEngine;

namespace Knowverse.NPC
{
    public enum MarkerState { None, Available, Final, Locked }

    /// <summary>
    /// A villager standing at a fixed world site. Its missions come from the active adventure (assigned by
    /// QuestDirector); its name and lines come from the AI-generated NPC data of its current mission.
    /// </summary>
    public sealed class NpcController : Interactable
    {
        public NpcSite Site { get; private set; }
        public bool IsGuardian => Site.IsGuardian;
        public readonly List<Mission> Missions = new List<Mission>();
        public NpcInfo Speaker { get; private set; } = new NpcInfo();
        public string[] AmbientLines { get; private set; }
        public MarkerState Marker { get; private set; }
        public CharacterRig Rig { get; private set; }
        public ProceduralCharacterAnimator Animator { get; private set; }

        private Transform _marker;
        private Quaternion _homeRotation;
        private string _lookKey;
        private float _phase;

        public override string Prompt => "Talk to " + (string.IsNullOrEmpty(Speaker.Name) ? "villager" : Speaker.Name);
        public override Icon PromptIcon => Icon.User;
        public override float Radius => 3.2f;
        public override Vector3 FocusPoint => transform.position + Vector3.up * 1.6f;

        public static NpcController Create(NpcSite site, Transform parent)
        {
            var go = new GameObject($"NPC_{site.Region}_{site.Slot}") { layer = Layers.Npc };
            go.transform.SetParent(parent, false);
            go.transform.SetPositionAndRotation(site.Position.ToUnity(), Quaternion.Euler(0, site.Yaw, 0));
            var col = go.AddComponent<CapsuleCollider>();
            col.center = new Vector3(0, 0.9f, 0); col.radius = 0.35f; col.height = 1.8f;
            var npc = go.AddComponent<NpcController>();
            npc.Site = site;
            npc._homeRotation = go.transform.rotation;
            npc._phase = Random.value * 10f;
            npc.BuildMarker();
            return npc;
        }

        private void BuildMarker()
        {
            _marker = new GameObject("Marker").transform;
            _marker.SetParent(transform, false);
            _marker.localPosition = new Vector3(0, 2.55f, 0);
            // Vertex colors: gold "!" for missions, cyan orb for the guardian's final challenge.
            var mesh = MeshUtil.ToMesh(Props.QuestMarker(IsGuardian), IsGuardian ? "MarkerFinal" : "MarkerMission");
            MeshUtil.CreateRenderer("Mesh", _marker, mesh, MaterialLibrary.Glow, Layers.Npc, false);
            _marker.gameObject.SetActive(false);
        }

        /// <summary>Sets this NPC's missions (empty for an ambient villager) and refreshes looks and marker.</summary>
        public void Assign(List<Mission> missions, string[] ambientLines)
        {
            Missions.Clear();
            if (missions != null) Missions.AddRange(missions);
            AmbientLines = ambientLines;
        }

        public void Refresh(AdventureProgress progress)
        {
            // Speaker = NPC data of the first mission not yet passed (or the last one when all are done).
            Mission current = null;
            foreach (var m in Missions)
                if (progress == null || !progress.IsPassed(m)) { current = m; break; }
            if (current == null && Missions.Count > 0) current = Missions[Missions.Count - 1];
            Speaker = current != null && current.Npc != null && !string.IsNullOrEmpty(current.Npc.Name)
                ? current.Npc
                : DefaultSpeaker();

            string key = Speaker.Name + "|" + Site.Region + "|" + IsGuardian;
            if (key != _lookKey)
            {
                _lookKey = key;
                var look = CharacterMeshes.Npc(Speaker.Name, Site.Region, IsGuardian);
                if (Rig == null)
                {
                    Rig = CharacterRig.Build(look, transform, Layers.Npc);
                    Animator = gameObject.AddComponent<ProceduralCharacterAnimator>();
                    Animator.Rig = Rig;
                }
                else Rig.Rebuild(look);
                Rig.SetShadows(Settings.QualityManager.Tier != Settings.QualityTier.Low);
            }

            Marker = MarkerState.None;
            if (progress != null)
            {
                bool anyAvailable = false, anyLocked = false;
                foreach (var m in Missions)
                {
                    var st = progress.StatusOf(m, progress.LevelIndexOf(m));
                    if (st == MissionStatus.Available) anyAvailable = true;
                    else if (st == MissionStatus.Locked) anyLocked = true;
                }
                if (anyAvailable) Marker = IsGuardian ? MarkerState.Final : MarkerState.Available;
                else if (anyLocked) Marker = MarkerState.Locked;
            }
            _marker.gameObject.SetActive(Marker == MarkerState.Available || Marker == MarkerState.Final);
        }

        private NpcInfo DefaultSpeaker()
        {
            var region = WorldLayout.Regions[Site.Region];
            if (IsGuardian)
                return new NpcInfo { Name = GuardianNames[Site.Region % GuardianNames.Length], Role = "Guardian of " + region.Name,
                    Greeting = "I guard the trials of this land. Return when you are ready.", Offer = "", Completion = "You have proven yourself here." };
            string[] names = AmbientNames[Site.Region % AmbientNames.Length];
            return new NpcInfo { Name = names[Mathf.Abs(Site.Slot) % names.Length], Role = "Resident of " + region.Name,
                Greeting = "Welcome, traveler!", Offer = "", Completion = "" };
        }

        private static readonly string[] GuardianNames = { "Elder Maren", "Ranger Sylva", "Bridgekeeper Odo", "Archmage Quill", "Temple Keeper Ashka" };
        private static readonly string[][] AmbientNames =
        {
            new[] { "Baker Tomas", "Farmer Lin", "Weaver Ines", "Smith Doran" },
            new[] { "Herbalist Fen", "Woodcutter Bram", "Scout Ilya", "Mossling Pip" },
            new[] { "Fisher Nadia", "Ferryman Joss", "Angler Ruth", "Boatwright Kai" },
            new[] { "Librarian Opal", "Student Rafi", "Alchemist Vey", "Tutor Mira" },
            new[] { "Pilgrim Sol", "Sage Imani", "Acolyte Teo", "Seer Wren" },
        };

        public override void Interact() => Game.Instance?.Quests.OpenDialogue(this);

        public void SetTalking(bool talking) => Animator?.SetTalking(talking);

        private void Update()
        {
            float dt = Time.deltaTime;
            Animator?.Tick(0, true, 0, dt);

            // Turn toward a nearby player, otherwise drift back to the home pose.
            var game = Game.Instance;
            Quaternion target = _homeRotation;
            if (game != null && game.Player != null)
            {
                var d = game.Player.transform.position - transform.position; d.y = 0;
                if (d.sqrMagnitude < 36f && d.sqrMagnitude > 0.01f) target = Quaternion.LookRotation(d);
            }
            transform.rotation = Quaternion.RotateTowards(transform.rotation, target, 180f * dt);

            if (_marker.gameObject.activeSelf)
            {
                float t = Time.time + _phase;
                _marker.localPosition = new Vector3(0, 2.55f + Mathf.Sin(t * 2.2f) * 0.12f, 0);
                _marker.localRotation = Quaternion.Euler(0, t * 90f, 0);
            }
        }
    }
}
