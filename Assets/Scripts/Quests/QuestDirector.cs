using System;
using System.Collections.Generic;
using Knowverse.Core.Data;
using Knowverse.Core.Quests;
using Knowverse.Core.World;
using Knowverse.NPC;
using Knowverse.World;
using UnityEngine;

namespace Knowverse.Quests
{
    /// <summary>
    /// Connects the active adventure to the world: assigns AI-generated missions to NPC sites (regular missions to
    /// villagers, final challenges to each region's guardian) and runs the dialogue → quiz → results flow.
    /// </summary>
    public sealed class QuestDirector : MonoBehaviour
    {
        public readonly List<NpcController> Npcs = new List<NpcController>();
        public NpcController ActiveNpc { get; private set; }
        public QuestSession Session { get; private set; }
        public NpcController SessionNpc { get; private set; }

        private static readonly string[][] AmbientLines =
        {
            new[] { "Lumen Village has welcomed curious minds for a hundred years.", "They say knowledge is the only treasure that grows when you share it.", "The villagers with a golden mark above their heads have missions for you." },
            new[] { "Listen... the trees whisper old answers.", "Rangers here only trust travelers who learned their lessons in the village.", "Mushrooms glow brighter when someone answers correctly nearby. Or so I've heard." },
            new[] { "The bridge opens for those who have proven their knowledge.", "The river carries questions downstream. Catch one!", "Across the water lies the Astral Academy." },
            new[] { "Scholars from every realm study in these towers.", "Every final challenge passed makes the academy lights shine brighter.", "The temple on the hill holds the final wisdom." },
            new[] { "Few travelers reach the Temple of Echoes.", "Speak true answers and the temple will echo them back.", "The crystal above the altar remembers everyone who mastered an adventure." },
        };

        public void Build(WorldRuntime world, Transform parent)
        {
            var root = new GameObject("NPCs").transform;
            root.SetParent(parent, false);
            foreach (var site in world.Model.NpcSites) Npcs.Add(NpcController.Create(site, root));
        }

        public void Assign(AdventureProgress progress)
        {
            foreach (var npc in Npcs) npc.Assign(null, AmbientLines[npc.Site.Region % AmbientLines.Length]);
            if (progress != null)
            {
                for (int r = 0; r < WorldLayout.RegionCount; r++)
                {
                    var map = progress.AssignMissionsToNpcs(r, WorldLayout.RegularNpcSlots);
                    foreach (var npc in Npcs)
                    {
                        if (npc.Site.Region != r) continue;
                        if (npc.IsGuardian) npc.Assign(progress.FinalChallengesInRegion(r), AmbientLines[r]);
                        else if (map.TryGetValue(npc.Site.Slot, out var list)) npc.Assign(list, AmbientLines[r]);
                    }
                }
            }
            Refresh(progress);
        }

        public void Refresh(AdventureProgress progress)
        {
            foreach (var npc in Npcs) npc.Refresh(progress);
        }

        public NpcController NpcFor(Mission m)
        {
            foreach (var npc in Npcs) if (npc.Missions.Contains(m)) return npc;
            return null;
        }

        /// <summary>World position of whoever offers the next objective (for the HUD tracker, minimap and map).</summary>
        public NpcController ObjectiveNpc(AdventureProgress progress)
        {
            var m = progress?.NextObjective();
            return m == null ? null : NpcFor(m);
        }

        // ------------------------------------------------------------------ flow
        public void OpenDialogue(NpcController npc)
        {
            var g = Game.Instance;
            if (g == null || g.State != GameState.Playing) return;
            ActiveNpc = npc;
            npc.SetTalking(true);
            g.Player.FaceTowards(npc.transform.position);
            g.SetState(GameState.Dialogue);
            g.Cameras.ShowDialogue(npc.transform, g.Player.transform);
            g.UI.ShowDialogue(npc);
        }

        public void CloseDialogue()
        {
            if (ActiveNpc != null) ActiveNpc.SetTalking(false);
            ActiveNpc = null;
            Game.Instance?.ResumeGameplay();
        }

        public void StartMission(Mission mission)
        {
            var g = Game.Instance;
            if (g == null || g.Progress == null) return;
            int li = g.Progress.LevelIndexOf(mission);
            if (g.Progress.StatusOf(mission, li) == MissionStatus.Locked)
            {
                GameEvents.RaiseToast("This mission is still locked.", ToastKind.Warning);
                return;
            }
            SessionNpc = ActiveNpc ?? NpcFor(mission);
            Session = new QuestSession(mission, unchecked(Environment.TickCount ^ mission.Key.GetHashCode()));
            Session.Start();
            g.SetState(GameState.Quiz);
            g.UI.ShowQuiz(Session);
        }

        /// <summary>Called by the quiz screen once every question is answered.</summary>
        public MissionOutcome CompleteMission()
        {
            var g = Game.Instance;
            if (Session == null || Session.State != QuestSessionState.Completed) return null;
            var outcome = MissionCompletion.Apply(g.Save, g.ActiveAdventure, Session, WorldLayout.RegionCount, DateTime.UtcNow);
            g.AfterMission(outcome);
            return outcome;
        }

        public void AbandonMission()
        {
            Session = null;
            if (ActiveNpc != null) ActiveNpc.SetTalking(false);
            ActiveNpc = null;
            Game.Instance?.ResumeGameplay();
        }

        public void RetryMission()
        {
            var m = Session?.Mission;
            if (m != null) StartMission(m);
        }

        /// <summary>After the results screen: back to the world.</summary>
        public void FinishResults()
        {
            Session = null;
            if (ActiveNpc != null) ActiveNpc.SetTalking(false);
            ActiveNpc = null;
            Game.Instance?.ResumeGameplay();
        }
    }
}
