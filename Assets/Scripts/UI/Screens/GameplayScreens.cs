using System;
using System.Collections.Generic;
using Knowverse.Audio;
using Knowverse.Core.Data;
using Knowverse.Core.Progression;
using Knowverse.Core.Quests;
using Knowverse.Core.World;
using Knowverse.NPC;
using Knowverse.Player;
using UnityEngine;
using UnityEngine.UI;

namespace Knowverse.UI
{
    // ====================================================================== HUD
    public sealed class HudScreen : UIScreen
    {
        private Text _level, _xpText, _coins, _questTitle, _questDetail, _questPercent, _regionBanner, _prompt, _fps;
        private ProgressBar _xpBar, _questBar;
        private ActionButton _interact, _sprint;
        private RectTransform _promptRow;
        private CanvasGroup _bannerGroup;
        private float _bannerTime;
        private int _lastLevel = -1;

        protected override void Build()
        {
            // Camera drag surface sits behind every other control.
            var look = UIFactory.Image(Root, new Color(0, 0, 0, 0.001f), null, "LookArea", true);
            look.rectTransform.Stretch();
            look.gameObject.AddComponent<TouchLookArea>();

            // Player stats (top-left)
            var stats = UIFactory.Panel(Root, new Color(0.05f, 0.06f, 0.14f, 0.78f), "Stats", false, false);
            stats.rectTransform.Anchor(new Vector2(0, 1), new Vector2(560, 150), new Vector2(30, -26), new Vector2(0, 1));
            var badge = UIFactory.Image(stats.transform, UITheme.Gold, UISprites.Circle, "Badge");
            badge.rectTransform.Anchor(new Vector2(0, 0.5f), new Vector2(112, 112), new Vector2(76, 0));
            _level = UIFactory.Text(badge.transform, "1", 50, UITheme.TextDark, TextAnchor.MiddleCenter, FontStyle.Bold);
            _level.rectTransform.Stretch();
            _xpBar = UIFactory.ProgressBar(stats.transform, UITheme.Xp, 20);
            _xpBar.GetComponent<RectTransform>().Anchor(new Vector2(0, 1), new Vector2(380, 20), new Vector2(152, -38), new Vector2(0, 1));
            _xpText = UIFactory.Text(stats.transform, "", UITheme.TinySize, UITheme.TextDim, TextAnchor.UpperLeft);
            _xpText.rectTransform.Anchor(new Vector2(0, 1), new Vector2(380, 36), new Vector2(152, -64), new Vector2(0, 1));
            var coinRow = UIFactory.HStack(stats.transform, 10, null, TextAnchor.MiddleLeft, "Coins");
            coinRow.GetComponent<RectTransform>().Anchor(new Vector2(0, 0), new Vector2(380, 50), new Vector2(152, 16), new Vector2(0, 0));
            UIFactory.IconImage(coinRow.transform, Icon.Coin, UITheme.Coin, 40).Layout(preferredWidth: 40, preferredHeight: 40);
            _coins = UIFactory.Text(coinRow.transform, "0", UITheme.BodySize, UITheme.Text, TextAnchor.MiddleLeft, FontStyle.Bold);
            _coins.Layout(flexibleWidth: 1);

            // Quest tracker (under stats)
            var quest = UIFactory.Panel(Root, new Color(0.05f, 0.06f, 0.14f, 0.7f), "Quest", false, true);
            quest.rectTransform.Anchor(new Vector2(0, 1), new Vector2(560, 0), new Vector2(30, -192), new Vector2(0, 1));
            var qv = quest.gameObject.AddComponent<VerticalLayoutGroup>();
            qv.padding = new RectOffset(26, 26, 18, 20); qv.spacing = 6; qv.childControlHeight = true; qv.childControlWidth = true; qv.childForceExpandHeight = false;
            quest.FitHeight();
            var qb = quest.gameObject.AddComponent<Button>();
            qb.targetGraphic = quest;
            qb.onClick.AddListener(() => UI.ShowMap());
            UIFactory.Text(quest.transform, "CURRENT QUEST", UITheme.TinySize, UITheme.Gold, TextAnchor.MiddleLeft, FontStyle.Bold);
            _questTitle = UIFactory.Text(quest.transform, "", UITheme.SmallSize + 2, UITheme.Text, TextAnchor.MiddleLeft, FontStyle.Bold);
            _questDetail = UIFactory.Text(quest.transform, "", UITheme.TinySize, UITheme.TextDim, TextAnchor.MiddleLeft);
            var learnRow = UIFactory.HStack(quest.transform, 12, null, TextAnchor.MiddleLeft);
            _questBar = UIFactory.ProgressBar(learnRow.transform, UITheme.Success, 14);
            _questBar.Layout(flexibleWidth: 1, minHeight: 14, preferredHeight: 14);
            _questPercent = UIFactory.Text(learnRow.transform, "", UITheme.TinySize, UITheme.TextDim, TextAnchor.MiddleRight);
            _questPercent.Layout(preferredWidth: 190);

            // Minimap + buttons (top-right)
            var map = Minimap.Create(Root, Game.Instance.World.Model, 260);
            map.GetComponent<RectTransform>().Anchor(new Vector2(1, 1), new Vector2(260, 260), new Vector2(-34, -26), new Vector2(1, 1));
            var mapBtn = map.gameObject.AddComponent<Button>();
            mapBtn.targetGraphic = map.GetComponent<Image>();
            mapBtn.onClick.AddListener(() => UI.ShowMap());
            var pause = UIFactory.IconButton(Root, Icon.Menu, () => Game.Instance.Pause(), 96, new Color(0.05f, 0.06f, 0.14f, 0.8f), UITheme.Gold, "Pause");
            pause.GetComponent<RectTransform>().Anchor(new Vector2(1, 1), new Vector2(96, 96), new Vector2(-330, -30), new Vector2(1, 1));
            var mapIcon = UIFactory.IconButton(Root, Icon.Map, () => UI.ShowMap(), 96, new Color(0.05f, 0.06f, 0.14f, 0.8f), UITheme.Gold, "MapButton");
            mapIcon.GetComponent<RectTransform>().Anchor(new Vector2(1, 1), new Vector2(96, 96), new Vector2(-330, -140), new Vector2(1, 1));
            var profile = UIFactory.IconButton(Root, Icon.User, () => UI.ShowProfile(), 96, new Color(0.05f, 0.06f, 0.14f, 0.8f), UITheme.Gold, "ProfileButton");
            profile.GetComponent<RectTransform>().Anchor(new Vector2(1, 1), new Vector2(96, 96), new Vector2(-330, -250), new Vector2(1, 1));

            // Region banner (top-center)
            _regionBanner = UIFactory.Text(Root, "", UITheme.TitleSize, UITheme.Gold, TextAnchor.MiddleCenter, FontStyle.Bold, "RegionBanner");
            _regionBanner.rectTransform.Anchor(new Vector2(0.5f, 1), new Vector2(1100, 110), new Vector2(0, -60), new Vector2(0.5f, 1));
            _regionBanner.Outline(new Color(0, 0, 0, 0.7f), 3);
            _bannerGroup = _regionBanner.gameObject.AddComponent<CanvasGroup>();
            _bannerGroup.alpha = 0; _bannerGroup.blocksRaycasts = false;

            // Touch controls
            VirtualJoystick.Create(Root);
            var jump = ActionButton.Create(Root, Icon.Jump, 200, new Color(0.95f, 0.72f, 0.25f, 0.85f), "Jump");
            jump.GetComponent<RectTransform>().Anchor(new Vector2(1, 0), new Vector2(200, 200), new Vector2(-70, 70), new Vector2(1, 0));
            jump.OnPress = () => PlayerInputHub.Instance?.PressJump();
            _interact = ActionButton.Create(Root, Icon.Hand, 170, new Color(0.35f, 0.65f, 1f, 0.9f), "Interact");
            _interact.GetComponent<RectTransform>().Anchor(new Vector2(1, 0), new Vector2(170, 170), new Vector2(-300, 150), new Vector2(1, 0));
            _interact.OnPress = () => Game.Instance?.Player?.Interaction.Use();
            _sprint = ActionButton.Create(Root, Icon.Run, 120, new Color(1, 1, 1, 0.25f), "Sprint");
            _sprint.GetComponent<RectTransform>().Anchor(new Vector2(1, 0), new Vector2(120, 120), new Vector2(-110, 300), new Vector2(1, 0));
            _sprint.OnPress = ToggleSprint;
            _promptRow = UIFactory.Panel(Root, new Color(0.05f, 0.06f, 0.14f, 0.85f), "Prompt", false, false).rectTransform;
            _promptRow.Anchor(new Vector2(1, 0), new Vector2(460, 76), new Vector2(-490, 196), new Vector2(1, 0));
            _prompt = UIFactory.Text(_promptRow, "", UITheme.SmallSize, UITheme.Text, TextAnchor.MiddleCenter, FontStyle.Bold);
            _prompt.rectTransform.Stretch(16, 16, 4, 4);

            _fps = UIFactory.Text(Root, "", UITheme.TinySize, UITheme.Success, TextAnchor.UpperCenter, FontStyle.Bold, "FPS");
            _fps.rectTransform.Anchor(new Vector2(0.5f, 1), new Vector2(200, 40), new Vector2(0, -8), new Vector2(0.5f, 1));
            _fps.gameObject.AddComponent<FpsCounter>().Init(_fps);
            ApplySettings();
        }

        public void ApplySettings()
        {
            if (_fps != null) _fps.gameObject.SetActive(Game.Instance.Save.Settings.ShowFps);
        }

        private void ToggleSprint()
        {
            var hub = PlayerInputHub.Instance;
            if (hub == null) return;
            hub.SprintToggle = !hub.SprintToggle;
            _sprint.SetColor(hub.SprintToggle ? new Color(0.3f, 0.85f, 0.5f, 0.9f) : new Color(1, 1, 1, 0.25f));
        }

        protected override void OnShow()
        {
            GameEvents.ProfileChanged += RefreshStats;
            GameEvents.ProgressChanged += RefreshQuest;
            GameEvents.RegionEntered += OnRegion;
            RefreshStats();
            RefreshQuest();
            ApplySettings();
        }

        protected override void OnHide()
        {
            GameEvents.ProfileChanged -= RefreshStats;
            GameEvents.ProgressChanged -= RefreshQuest;
            GameEvents.RegionEntered -= OnRegion;
        }

        private void RefreshStats()
        {
            var s = Game.Instance.Save;
            int level = s.PlayerLevel;
            _level.text = level.ToString();
            if (_lastLevel != level) { _xpBar.SetInstant(ProgressionRules.LevelProgress(s.TotalXp)); _lastLevel = level; }
            else _xpBar.Value = ProgressionRules.LevelProgress(s.TotalXp);
            _xpText.text = ScreenKit.XpLine(s);
            _coins.text = s.Coins.ToString();
        }

        private void RefreshQuest()
        {
            var g = Game.Instance;
            var p = g.Progress;
            if (p == null) { _questTitle.text = "Explore the realm"; _questDetail.text = ""; return; }
            var m = p.NextObjective();
            if (m == null)
            {
                _questTitle.text = "Adventure mastered!";
                _questDetail.text = "Create a new adventure from the menu, or replay missions for a better score.";
            }
            else
            {
                var npc = g.Quests.NpcFor(m);
                string where = npc != null ? WorldLayout.Regions[npc.Site.Region].Name : "";
                string who = npc != null ? npc.Speaker.Name : (m.Npc?.Name ?? "");
                _questTitle.text = (m.IsFinalChallenge ? "Final Challenge: " : "") + m.Title;
                _questDetail.text = $"Talk to {who}{(where.Length > 0 ? " in " + where : "")}  •  Level {p.CurrentLevelIndex + 1}/{p.Adventure.Levels.Count}";
            }
            _questBar.Value = p.CompletionRatio;
            _questPercent.text = ScreenKit.Percent(p.CompletionRatio) + " learned";
        }

        private void OnRegion(int region)
        {
            var r = WorldLayout.Regions[region];
            _regionBanner.text = r.Name;
            _bannerTime = 3f;
        }

        private void Update()
        {
            var g = Game.Instance;
            var current = g?.Player?.Interaction.Current;
            bool show = current != null && g.State == GameState.Playing;
            _interact.gameObject.SetActive(show);
            _promptRow.gameObject.SetActive(show);
            if (show) _prompt.text = current.Prompt;

            if (_bannerTime > 0)
            {
                _bannerTime -= Time.unscaledDeltaTime;
                _bannerGroup.alpha = Mathf.Clamp01(Mathf.Min(_bannerTime, 3f - _bannerTime) * 2f);
            }
        }

        public override void OnBack() => Game.Instance.Pause();
    }

    // ====================================================================== QUEST DIALOGUE
    public sealed class DialogueScreen : UIScreen
    {
        private NpcController _npc;
        private Text _name, _role, _text;
        private Typewriter _type;
        private RectTransform _missions;

        public void Set(NpcController npc) => _npc = npc;

        protected override void Build()
        {
            var panel = UIFactory.Panel(Root, new Color(0.05f, 0.06f, 0.14f, 0.94f), "Dialogue");
            var prt = panel.rectTransform;
            prt.anchorMin = new Vector2(0, 0); prt.anchorMax = new Vector2(1, 0); prt.pivot = new Vector2(0.5f, 0);
            prt.sizeDelta = new Vector2(-80, 470); prt.anchoredPosition = new Vector2(0, 30);

            _name = UIFactory.Text(prt, "", UITheme.HeadingSize, UITheme.Gold, TextAnchor.UpperLeft, FontStyle.Bold, "Name");
            _name.rectTransform.anchorMin = new Vector2(0, 1); _name.rectTransform.anchorMax = new Vector2(0.55f, 1);
            _name.rectTransform.pivot = new Vector2(0, 1); _name.rectTransform.sizeDelta = new Vector2(-60, 60); _name.rectTransform.anchoredPosition = new Vector2(50, -30);
            _role = UIFactory.Text(prt, "", UITheme.SmallSize, UITheme.TextDim, TextAnchor.UpperLeft, FontStyle.Italic, "Role");
            _role.rectTransform.anchorMin = new Vector2(0, 1); _role.rectTransform.anchorMax = new Vector2(0.55f, 1);
            _role.rectTransform.pivot = new Vector2(0, 1); _role.rectTransform.sizeDelta = new Vector2(-60, 40); _role.rectTransform.anchoredPosition = new Vector2(50, -92);
            _text = UIFactory.Text(prt, "", UITheme.BodySize, UITheme.Text, TextAnchor.UpperLeft, FontStyle.Normal, "Text", true);
            _text.rectTransform.anchorMin = new Vector2(0, 0); _text.rectTransform.anchorMax = new Vector2(0.55f, 1);
            _text.rectTransform.offsetMin = new Vector2(50, 40); _text.rectTransform.offsetMax = new Vector2(-10, -145);
            _text.verticalOverflow = VerticalWrapMode.Truncate;
            _type = _text.gameObject.AddComponent<Typewriter>();
            var tap = _text.gameObject.AddComponent<Button>();
            _text.raycastTarget = true;
            tap.transition = Selectable.Transition.None;
            tap.onClick.AddListener(() => _type.Complete());

            var right = UIFactory.Rect("Missions", prt);
            right.anchorMin = new Vector2(0.56f, 0); right.anchorMax = new Vector2(1, 1);
            right.offsetMin = new Vector2(10, 30); right.offsetMax = new Vector2(-40, -30);
            var v = right.gameObject.AddComponent<VerticalLayoutGroup>();
            v.spacing = 14; v.childControlHeight = true; v.childControlWidth = true; v.childForceExpandHeight = false; v.childAlignment = TextAnchor.LowerCenter;
            _missions = right;
        }

        protected override void OnShow()
        {
            if (_npc == null) return;
            var g = Game.Instance;
            var p = g.Progress;
            var speaker = _npc.Speaker;
            _name.text = speaker.Name;
            _role.text = speaker.Role;

            Mission available = null; bool allPassed = _npc.Missions.Count > 0; Mission locked = null;
            foreach (var m in _npc.Missions)
            {
                var st = p.StatusOf(m, p.LevelIndexOf(m));
                if (st == MissionStatus.Available && available == null) available = m;
                if (st != MissionStatus.Passed) allPassed = false;
                if (st == MissionStatus.Locked && locked == null) locked = m;
            }

            string line;
            if (available != null)
                line = Join(available.Npc?.Greeting, available.Npc?.Offer, available.Description);
            else if (allPassed)
                line = Join(_npc.Missions[_npc.Missions.Count - 1].Npc?.Completion, "You can replay any mission to improve your score.");
            else if (locked != null)
                line = Join(locked.Npc?.Greeting, LockedReason(p, locked));
            else
            {
                var lines = _npc.AmbientLines ?? new[] { "Hello, traveler!" };
                line = Join(speaker.Greeting, lines[UnityEngine.Random.Range(0, lines.Length)], Hint(g));
            }
            _type.Play(_text, line);

            ScreenKit.Clear(_missions);
            foreach (var m in _npc.Missions)
            {
                var mission = m;
                var st = p.StatusOf(m, p.LevelIndexOf(m));
                var rec = p.RecordFor(m);
                var card = ScreenKit.Card(_missions, new Color(1, 1, 1, 0.07f), 22, 6);
                var head = UIFactory.HStack(card.transform, 10, null, TextAnchor.MiddleLeft);
                UIFactory.Text(head.transform, (m.IsFinalChallenge ? "Final Challenge: " : "") + m.Title, UITheme.SmallSize + 2, UITheme.Text, TextAnchor.MiddleLeft, FontStyle.Bold).Layout(flexibleWidth: 1);
                if (st == MissionStatus.Passed && rec != null)
                    ScreenKit.Chip(head.transform, new string('*', ProgressionRules.StarsFor(rec.BestCorrect, rec.Total)) + $"  {rec.BestCorrect}/{rec.Total}", UITheme.Success);
                else if (st == MissionStatus.Locked) ScreenKit.Chip(head.transform, "LOCKED", UITheme.TextDim);
                else ScreenKit.Chip(head.transform, "NEW", UITheme.Gold);
                int maxXp = 0; foreach (var q in m.Questions) maxXp += q.XpReward;
                if (m.IsFinalChallenge) maxXp = (int)Math.Round(maxXp * ProgressionRules.FinalChallengeXpMultiplier);
                ScreenKit.Label(card.transform, $"{m.Questions.Count} questions  •  up to {maxXp} XP" +
                    (m.IsFinalChallenge ? "  •  pass with 70%" : "  •  pass with 60%"), UITheme.TinySize, UITheme.TextDim);
                if (st != MissionStatus.Locked)
                    UIFactory.Button(card.transform, st == MissionStatus.Passed ? "Replay" : "Start Mission", () => g.Quests.StartMission(mission),
                        st == MissionStatus.Passed ? ButtonStyle.Secondary : ButtonStyle.Primary, Icon.Play, UITheme.SmallSize).Layout(minHeight: 84, preferredHeight: 84);
            }
            UIFactory.Button(_missions, "Goodbye", () => g.Quests.CloseDialogue(), ButtonStyle.Ghost, Icon.Back, UITheme.SmallSize).Layout(minHeight: 84, preferredHeight: 84);
        }

        private static string LockedReason(AdventureProgress p, Mission m)
        {
            int li = p.LevelIndexOf(m);
            if (!p.IsLevelUnlocked(li) && li > 0) return $"Come back once you have completed \"{p.Adventure.Levels[li - 1].Title}\", including its final challenge.";
            if (m.IsFinalChallenge) return "First complete every mission of this level. Then face my final challenge!";
            return "This trial is not open to you yet.";
        }

        private static string Hint(Game g)
        {
            var m = g.Progress?.NextObjective();
            if (m == null) return "";
            var npc = g.Quests.NpcFor(m);
            return npc == null ? "" : $"I heard {npc.Speaker.Name} in {WorldLayout.Regions[npc.Site.Region].Name} is looking for someone like you.";
        }

        private static string Join(params string[] parts)
        {
            var list = new List<string>();
            foreach (var s in parts) if (!string.IsNullOrWhiteSpace(s)) list.Add(s.Trim());
            return string.Join("\n\n", list);
        }

        public override void OnBack() => Game.Instance.Quests.CloseDialogue();
    }

    // ====================================================================== MCQ
    public sealed class QuizScreen : UIScreen
    {
        private QuestSession _session;
        private Text _missionTitle, _counter, _xp, _question, _feedbackTitle, _explanation;
        private ProgressBar _progress;
        private readonly Button[] _answers = new Button[4];
        private readonly Text[] _answerTexts = new Text[4];
        private readonly Image[] _answerBgs = new Image[4];
        private RectTransform _feedback;
        private Button _next;
        private bool _finishing;

        public void Set(QuestSession session) => _session = session;

        protected override void Build()
        {
            ScreenKit.Backdrop(Root, 0.86f);
            // Top bar
            var top = UIFactory.Rect("Top", Root);
            top.anchorMin = new Vector2(0, 1); top.anchorMax = new Vector2(1, 1); top.pivot = new Vector2(0.5f, 1);
            top.sizeDelta = new Vector2(-120, 150); top.anchoredPosition = new Vector2(0, -20);
            var close = UIFactory.IconButton(top, Icon.Close, () => OnBack(), 90, UITheme.PanelLight, UITheme.TextDim, "Quit");
            close.GetComponent<RectTransform>().Anchor(new Vector2(0, 0.5f), new Vector2(90, 90), Vector2.zero, new Vector2(0, 0.5f));
            _missionTitle = UIFactory.Text(top, "", UITheme.BodySize, UITheme.Gold, TextAnchor.UpperLeft, FontStyle.Bold, "Mission");
            _missionTitle.rectTransform.Stretch(120, 420, 22, 70);
            _counter = UIFactory.Text(top, "", UITheme.SmallSize, UITheme.TextDim, TextAnchor.UpperLeft, FontStyle.Normal, "Counter");
            _counter.rectTransform.Stretch(120, 420, 76, 20);
            _progress = UIFactory.ProgressBar(top, UITheme.Gold, 16);
            var prt = _progress.GetComponent<RectTransform>();
            prt.anchorMin = new Vector2(0, 0); prt.anchorMax = new Vector2(1, 0); prt.pivot = new Vector2(0.5f, 0);
            prt.sizeDelta = new Vector2(-120, 16); prt.anchoredPosition = new Vector2(60, 0);
            var xpRow = UIFactory.HStack(top, 10, null, TextAnchor.MiddleRight, "XP");
            xpRow.GetComponent<RectTransform>().Anchor(new Vector2(1, 0.5f), new Vector2(380, 80), new Vector2(0, 10), new Vector2(1, 0.5f));
            UIFactory.IconImage(xpRow.transform, Icon.Star, UITheme.Xp, 46).Layout(preferredWidth: 46, preferredHeight: 46);
            _xp = UIFactory.Text(xpRow.transform, "0 XP", UITheme.BodySize, UITheme.Xp, TextAnchor.MiddleLeft, FontStyle.Bold);

            // Question card
            var card = UIFactory.Panel(Root, UITheme.Panel, "Question");
            card.rectTransform.anchorMin = new Vector2(0.5f, 1); card.rectTransform.anchorMax = new Vector2(0.5f, 1); card.rectTransform.pivot = new Vector2(0.5f, 1);
            card.rectTransform.sizeDelta = new Vector2(1640, 260); card.rectTransform.anchoredPosition = new Vector2(0, -200);
            _question = UIFactory.Text(card.transform, "", UITheme.HeadingSize - 2, UITheme.Text, TextAnchor.MiddleCenter, FontStyle.Bold, "Text");
            _question.rectTransform.Stretch(50, 50, 20, 20);
            _question.resizeTextForBestFit = true; _question.resizeTextMinSize = 24; _question.resizeTextMaxSize = UITheme.HeadingSize - 2;
            _question.verticalOverflow = VerticalWrapMode.Truncate;

            // Answers 2x2
            var grid = UIFactory.Rect("Answers", Root);
            grid.anchorMin = new Vector2(0.5f, 1); grid.anchorMax = new Vector2(0.5f, 1); grid.pivot = new Vector2(0.5f, 1);
            grid.sizeDelta = new Vector2(1640, 400); grid.anchoredPosition = new Vector2(0, -490);
            var gl = grid.gameObject.AddComponent<GridLayoutGroup>();
            gl.cellSize = new Vector2(810, 185); gl.spacing = new Vector2(20, 22);
            gl.constraint = GridLayoutGroup.Constraint.FixedColumnCount; gl.constraintCount = 2;
            for (int i = 0; i < 4; i++)
            {
                int index = i;
                var b = UIFactory.Button(grid, "", () => Answer(index), ButtonStyle.Secondary, null, UITheme.BodySize, "Answer" + i);
                ScreenKit.Clear(b.transform);
                var letter = UIFactory.Image(b.transform, UITheme.Gold, UISprites.Circle, "Letter");
                letter.rectTransform.Anchor(new Vector2(0, 0.5f), new Vector2(78, 78), new Vector2(64, 0));
                var lt = UIFactory.Text(letter.transform, ((char)('A' + i)).ToString(), UITheme.BodySize, UITheme.TextDark, TextAnchor.MiddleCenter, FontStyle.Bold);
                lt.rectTransform.Stretch();
                var t = UIFactory.Text(b.transform, "", UITheme.BodySize - 2, UITheme.Text, TextAnchor.MiddleLeft, FontStyle.Normal, "Label");
                t.rectTransform.Stretch(122, 30, 12, 12);
                t.resizeTextForBestFit = true; t.resizeTextMinSize = 20; t.resizeTextMaxSize = UITheme.BodySize - 2;
                t.verticalOverflow = VerticalWrapMode.Truncate;
                _answers[i] = b; _answerTexts[i] = t; _answerBgs[i] = b.GetComponent<Image>();
            }

            // Feedback panel
            var fb = UIFactory.Panel(Root, new Color(0.06f, 0.08f, 0.16f, 0.97f), "Feedback");
            _feedback = fb.rectTransform;
            _feedback.anchorMin = new Vector2(0.5f, 0); _feedback.anchorMax = new Vector2(0.5f, 0); _feedback.pivot = new Vector2(0.5f, 0);
            _feedback.sizeDelta = new Vector2(1640, 230); _feedback.anchoredPosition = new Vector2(0, 30);
            _feedbackTitle = UIFactory.Text(_feedback, "", UITheme.HeadingSize - 4, UITheme.Success, TextAnchor.UpperLeft, FontStyle.Bold, "Title");
            _feedbackTitle.rectTransform.Stretch(40, 440, 22, 150);
            _explanation = UIFactory.Text(_feedback, "", UITheme.SmallSize, UITheme.Text, TextAnchor.UpperLeft, FontStyle.Normal, "Explanation");
            _explanation.rectTransform.Stretch(40, 440, 82, 16);
            _explanation.resizeTextForBestFit = true; _explanation.resizeTextMinSize = 18; _explanation.resizeTextMaxSize = UITheme.SmallSize;
            _explanation.verticalOverflow = VerticalWrapMode.Truncate;
            _next = UIFactory.Button(_feedback, "Next", Next, ButtonStyle.Primary, Icon.Play);
            _next.GetComponent<RectTransform>().Anchor(new Vector2(1, 0.5f), new Vector2(360, 120), new Vector2(-40, 0), new Vector2(1, 0.5f));
        }

        protected override void OnShow()
        {
            _finishing = false;
            ShowQuestion();
        }

        private void ShowQuestion()
        {
            if (_session == null || _session.CurrentQuestion == null) return;
            _missionTitle.text = (_session.Mission.IsFinalChallenge ? "FINAL CHALLENGE: " : "") + _session.Mission.Title;
            _counter.text = $"Question {_session.CurrentIndex + 1} of {_session.QuestionCount}  •  {_session.CorrectCount} correct";
            _progress.Value = (float)_session.CurrentIndex / _session.QuestionCount;
            _xp.text = _session.RunningXp + " XP";
            _question.text = _session.CurrentQuestion.Text;
            var options = _session.CurrentOptions();
            for (int i = 0; i < 4; i++)
            {
                _answerTexts[i].text = i < options.Count ? options[i] : "";
                _answers[i].interactable = true;
                _answerBgs[i].color = UITheme.PanelLight;
                _answers[i].gameObject.SetActive(i < options.Count);
            }
            _feedback.gameObject.SetActive(false);
        }

        private void Answer(int index)
        {
            if (_session == null || _session.State != QuestSessionState.AwaitingAnswer) return;
            var f = _session.SubmitAnswer(index);
            for (int i = 0; i < 4; i++)
            {
                _answers[i].interactable = false;
                var c = UITheme.PanelLight * 0.8f;
                if (i == f.CorrectDisplayIndex) c = UITheme.Success;
                else if (i == f.SelectedDisplayIndex) c = UITheme.Danger;
                _answerBgs[i].color = c;
            }
            // Keep colors visible on disabled buttons.
            foreach (var b in _answers) { var cs = b.colors; cs.disabledColor = Color.white; b.colors = cs; }
            AudioManager.Instance?.PlayUi(f.IsCorrect ? Sfx.Correct : Sfx.Wrong);
            _feedbackTitle.text = f.IsCorrect ? $"Correct!  +{f.XpForQuestion} XP" : "Not quite.";
            _feedbackTitle.color = f.IsCorrect ? UITheme.Success : UITheme.Danger;
            _explanation.text = f.Explanation;
            _next.SetLabel(_session.IsLastQuestion ? "See Results" : "Next");
            _xp.text = _session.RunningXp + " XP";
            _counter.text = $"Question {_session.CurrentIndex + 1} of {_session.QuestionCount}  •  {_session.CorrectCount} correct";
            _progress.Value = (float)(_session.CurrentIndex + 1) / _session.QuestionCount;
            _feedback.gameObject.SetActive(true);
        }

        private void Next()
        {
            if (_session == null || _finishing) return;
            if (_session.Next()) { ShowQuestion(); return; }
            _finishing = true;
            var outcome = Game.Instance.Quests.CompleteMission();
            if (outcome == null) { Game.Instance.Quests.AbandonMission(); return; }
            UI.ShowResults(_session, outcome);
        }

        public override void OnBack()
        {
            UI.Confirm("Leave this mission?", "Your answers so far will not be counted.", "Leave", () => Game.Instance.Quests.AbandonMission(), true, "Keep Playing");
        }
    }

    // ====================================================================== RESULTS
    public sealed class ResultsScreen : UIScreen
    {
        private QuestSession _session;
        private MissionOutcome _outcome;
        private RectTransform _list;
        private ScrollRect _scroll;

        public void Set(QuestSession session, MissionOutcome outcome) { _session = session; _outcome = outcome; }

        protected override void Build()
        {
            ScreenKit.Backdrop(Root, 0.9f);
            _list = ScreenKit.Body(Root, out _scroll, 1400, 40, 40);
        }

        protected override void OnShow()
        {
            ScreenKit.Clear(_list);
            if (_session == null || _outcome == null) return;
            var a = _outcome.Attempt; var w = _outcome.Awarded;
            int stars = ProgressionRules.StarsFor(a.Correct, a.Total);
            AudioManager.Instance?.PlayUi(a.Passed ? Sfx.Reward : Sfx.Wrong);
            if (a.Passed) Game.Instance.Player?.Animator?.Celebrate();

            var head = ScreenKit.Card(_list, UITheme.Panel, 40, 14);
            head.GetComponent<VerticalLayoutGroup>().childAlignment = TextAnchor.UpperCenter;
            var starRow = UIFactory.HStack(head.transform, 18, null, TextAnchor.MiddleCenter);
            for (int i = 0; i < 3; i++)
                UIFactory.IconImage(starRow.transform, Icon.Star, i < stars ? UITheme.Gold : new Color(1, 1, 1, 0.15f), 110).Layout(preferredWidth: 110, preferredHeight: 110);
            UIFactory.Text(head.transform, a.Passed ? (a.Perfect ? "Perfect!" : "Mission Complete!") : "Mission Failed", UITheme.TitleSize,
                a.Passed ? UITheme.Gold : UITheme.Danger, TextAnchor.MiddleCenter, FontStyle.Bold);
            UIFactory.Text(head.transform, _session.Mission.Title, UITheme.BodySize, UITheme.TextDim, TextAnchor.MiddleCenter);
            int pct = a.Total == 0 ? 0 : Mathf.RoundToInt(100f * a.Correct / a.Total);
            UIFactory.Text(head.transform, $"{a.Correct} / {a.Total} correct  ({pct}%)", UITheme.HeadingSize, UITheme.Text, TextAnchor.MiddleCenter, FontStyle.Bold);
            if (!a.Passed)
                UIFactory.Text(head.transform, $"You need {(_session.Mission.IsFinalChallenge ? 70 : 60)}% to pass. Read the explanations below and try again!",
                    UITheme.SmallSize, UITheme.Warning, TextAnchor.MiddleCenter);

            var rewards = UIFactory.HStack(head.transform, 30, null, TextAnchor.MiddleCenter);
            ScreenKit.Stat(rewards.transform, Icon.Star, UITheme.Xp, $"+{w.Xp} XP", 84);
            ScreenKit.Stat(rewards.transform, Icon.Coin, UITheme.Coin, $"+{w.Coins} coins", 84);
            if (w.Xp < a.Xp || w.Coins < a.Coins)
                UIFactory.Text(head.transform, $"Replay: this attempt scored {a.Xp} XP; only the improvement over your best is awarded.", UITheme.TinySize, UITheme.TextDim, TextAnchor.MiddleCenter);
            var s = Game.Instance.Save;
            var bar = UIFactory.ProgressBar(head.transform, UITheme.Xp, 22);
            bar.Layout(minHeight: 22, preferredHeight: 22);
            bar.SetInstant(0);
            bar.Value = ProgressionRules.LevelProgress(s.TotalXp);
            UIFactory.Text(head.transform, $"Level {s.PlayerLevel}  •  {ScreenKit.XpLine(s)}", UITheme.SmallSize, UITheme.TextDim, TextAnchor.MiddleCenter);

            var notes = new List<string>();
            if (_outcome.LeveledUp) notes.Add($"Level up! You are now level {_outcome.LevelAfter}.");
            if (_outcome.LevelCompleted) notes.Add("Level complete! The next level's missions are now open.");
            foreach (var r in _outcome.RegionsUnlocked) notes.Add($"{WorldLayout.Regions[r].Name} is unlocked - its seal has faded!");
            if (_outcome.AdventureCompleted) notes.Add("Adventure mastered! Every region of the realm is open to you.");
            foreach (var ach in _outcome.NewAchievements) notes.Add("Achievement: " + ach.Title);
            if (_outcome.DailyChallengeNowComplete) notes.Add("Daily challenge complete - claim it from the main menu or your profile!");
            if (notes.Count > 0)
            {
                var nc = ScreenKit.Card(_list, new Color(0.2f, 0.17f, 0.38f, 0.95f), 30, 8);
                foreach (var n in notes) ScreenKit.Label(nc.transform, "•  " + n, UITheme.SmallSize, UITheme.Text);
            }

            var buttons = UIFactory.HStack(_list, 20, null, TextAnchor.MiddleCenter);
            buttons.childForceExpandWidth = true;
            if (!a.Perfect)
                UIFactory.Button(buttons.transform, a.Passed ? "Retry for 3 stars" : "Try Again", () => Game.Instance.Quests.RetryMission(), ButtonStyle.Secondary, Icon.Refresh)
                    .Layout(flexibleWidth: 1, minHeight: 110, preferredHeight: 110);
            UIFactory.Button(buttons.transform, "Continue", () => Game.Instance.Quests.FinishResults(), ButtonStyle.Primary, Icon.Play)
                .Layout(flexibleWidth: 1, minHeight: 110, preferredHeight: 110);

            ScreenKit.Label(_list, "REVIEW", UITheme.SmallSize, UITheme.Gold, FontStyle.Bold).Layout(minHeight: 60, preferredHeight: 60);
            int idx = 1;
            foreach (var (q, answered, correct) in _session.Review())
            {
                var c = ScreenKit.Card(_list, new Color(1, 1, 1, 0.05f), 28, 6);
                ScreenKit.Label(c.transform, $"{idx++}. {q.Text}", UITheme.SmallSize + 2, UITheme.Text, FontStyle.Bold);
                string yours = answered >= 0 && answered < q.Options.Count ? q.Options[answered] : "-";
                // Whole-label colours (not rich-text tags) so Arabic answers keep their colour too.
                var good = new Color(0.49f, 0.90f, 0.63f); var bad = new Color(0.94f, 0.50f, 0.50f);
                ScreenKit.Label(c.transform, "Your answer: " + Escape(yours), UITheme.SmallSize, correct ? good : bad);
                if (!correct) ScreenKit.Label(c.transform, "Correct answer: " + Escape(q.Options[q.CorrectAnswerIndex]), UITheme.SmallSize, good);
                ScreenKit.Label(c.transform, Escape(q.Explanation), UITheme.TinySize + 2, UITheme.TextDim);
            }
            _scroll.verticalNormalizedPosition = 1;
        }

        /// <summary>AI text is shown in rich-text labels; neutralize tags so it can never inject markup.</summary>
        private static string Escape(string s) => (s ?? "").Replace("<", "‹").Replace(">", "›");

        public override void OnBack() => Game.Instance.Quests.FinishResults();
    }

    // ====================================================================== PAUSE
    public sealed class PauseScreen : UIScreen
    {
        protected override void Build()
        {
            ScreenKit.Backdrop(Root, 0.7f);
            var card = ScreenKit.Card(Root, UITheme.Panel, 50, 18);
            card.rectTransform.Anchor(new Vector2(0.5f, 0.5f), new Vector2(760, 0), Vector2.zero);
            card.FitHeight();
            UIFactory.Text(card.transform, "Paused", UITheme.TitleSize, UITheme.Gold, TextAnchor.MiddleCenter, FontStyle.Bold);
            UIFactory.Button(card.transform, "Resume", () => Game.Instance.ResumeGameplay(), ButtonStyle.Primary, Icon.Play);
            UIFactory.Button(card.transform, "World Map", () => UI.ShowMap(), ButtonStyle.Secondary, Icon.Map);
            UIFactory.Button(card.transform, "Player Profile", () => UI.ShowProfile(), ButtonStyle.Secondary, Icon.User);
            UIFactory.Button(card.transform, "Settings", () => UI.ShowSettings(), ButtonStyle.Secondary, Icon.Gear);
            UIFactory.Button(card.transform, "Main Menu", () => Game.Instance.ShowMainMenu(), ButtonStyle.Ghost, Icon.Back);
        }

        public override void OnBack() => Game.Instance.ResumeGameplay();
    }

    // ====================================================================== WORLD MAP
    public sealed class MapScreen : UIScreen
    {
        private RectTransform _map, _player, _objective, _markers, _list;
        private Button _enter;
        private bool _exploreMode;
        private const float MapSize = 860f;

        public void OpenForExplore()
        {
            _exploreMode = true;
            UI.Open<MapScreen>(false);
        }

        protected override void Build()
        {
            ScreenKit.Backdrop(Root, 0.9f);
            ScreenKit.Header(Root, "World Map", () => OnBack(), "Regions open only by completing their required levels - not by visiting.");
            var frame = UIFactory.Panel(Root, new Color(0.05f, 0.06f, 0.14f, 1f), "Frame");
            frame.rectTransform.Anchor(new Vector2(0, 0.5f), new Vector2(MapSize + 30, MapSize + 30), new Vector2(70, -60), new Vector2(0, 0.5f));
            var raw = UIFactory.Rect("Map", frame.transform);
            raw.Anchor(new Vector2(0.5f, 0.5f), new Vector2(MapSize, MapSize), Vector2.zero);
            var ri = raw.gameObject.AddComponent<RawImage>();
            ri.texture = Minimap.MapTexture(Game.Instance.World.Model);
            ri.raycastTarget = false;
            _map = raw;
            _markers = UIFactory.Rect("Markers", raw);
            _markers.Stretch();
            foreach (var r in WorldLayout.Regions)
            {
                var ring = UIFactory.Image(_markers, new Color(r.MapColor.R, r.MapColor.G, r.MapColor.B, 0.35f), UISprites.Ring, "Region_" + r.Id);
                float d = r.Radius * 2 * MapSize / (WorldLayout.HalfSize * 2);
                ring.rectTransform.Anchor(new Vector2(0.5f, 0.5f), new Vector2(d, d), ToMap(r.CenterX, r.CenterZ));
                var label = UIFactory.Text(_markers, r.Name, UITheme.SmallSize, UITheme.Text, TextAnchor.MiddleCenter, FontStyle.Bold, "Label_" + r.Id);
                label.rectTransform.Anchor(new Vector2(0.5f, 0.5f), new Vector2(360, 50), ToMap(r.CenterX, r.CenterZ) + new Vector2(0, 26));
                label.Outline(new Color(0, 0, 0, 0.8f), 2);
                var lockIcon = UIFactory.IconImage(_markers, Icon.Lock, UITheme.Warning, 44, "Lock_" + r.Id);
                lockIcon.rectTransform.Anchor(new Vector2(0.5f, 0.5f), new Vector2(44, 44), ToMap(r.CenterX, r.CenterZ) - new Vector2(0, 18));
            }
            _objective = UIFactory.IconImage(_markers, Icon.Star, UITheme.Gold, 52, "Objective").rectTransform;
            _objective.anchorMin = _objective.anchorMax = new Vector2(0.5f, 0.5f);
            _player = UIFactory.IconImage(_markers, Icon.Play, Color.white, 46, "Player").rectTransform;
            _player.anchorMin = _player.anchorMax = new Vector2(0.5f, 0.5f);

            var side = UIFactory.Rect("Side", Root);
            side.anchorMin = new Vector2(0, 0); side.anchorMax = new Vector2(1, 1);
            side.offsetMin = new Vector2(MapSize + 140, 190); side.offsetMax = new Vector2(-60, -170);
            _list = UIFactory.ScrollList(side, out var scroll, 16);
            ((RectTransform)scroll.transform).Stretch();
            _enter = UIFactory.Button(Root, "Enter the World", () => Game.Instance.EnterWorld(), ButtonStyle.Primary, Icon.Play);
            var ert = _enter.GetComponent<RectTransform>();
            ert.anchorMin = new Vector2(1, 0); ert.anchorMax = new Vector2(1, 0); ert.pivot = new Vector2(1, 0);
            ert.sizeDelta = new Vector2(560, 120); ert.anchoredPosition = new Vector2(-60, 50);
        }

        private static Vector2 ToMap(float x, float z) => new Vector2(x, z) * (MapSize / (WorldLayout.HalfSize * 2));

        protected override void OnShow()
        {
            var g = Game.Instance;
            _enter.gameObject.SetActive(_exploreMode || g.State == GameState.Menu);
            _exploreMode = false;
            var p = g.Progress;
            foreach (var r in WorldLayout.Regions)
                _markers.Find("Lock_" + r.Id).gameObject.SetActive(p != null && !p.IsRegionUnlocked(r.Index));

            ScreenKit.Clear(_list);
            foreach (var r in WorldLayout.Regions)
            {
                bool open = p == null || p.IsRegionUnlocked(r.Index);
                var card = ScreenKit.Card(_list, open ? UITheme.Panel : new Color(0.12f, 0.1f, 0.14f, 0.92f), 26, 6);
                var head = UIFactory.HStack(card.transform, 12, null, TextAnchor.MiddleLeft);
                UIFactory.Image(head.transform, new Color(r.MapColor.R, r.MapColor.G, r.MapColor.B), UISprites.Circle).Layout(preferredWidth: 30, preferredHeight: 30);
                UIFactory.Text(head.transform, r.Name, UITheme.BodySize, open ? UITheme.Text : UITheme.TextDim, TextAnchor.MiddleLeft, FontStyle.Bold).Layout(flexibleWidth: 1);
                ScreenKit.Chip(head.transform, open ? "OPEN" : "SEALED", open ? UITheme.Success : UITheme.Warning);
                ScreenKit.Label(card.transform, r.Description, UITheme.TinySize + 2, UITheme.TextDim);
                if (p != null)
                {
                    var levels = p.LevelsInRegion(r.Index);
                    if (levels.Count > 0)
                    {
                        var names = new List<string>();
                        foreach (var li in levels) names.Add($"Level {li + 1}: {p.Adventure.Levels[li].Title}" + (p.IsLevelComplete(p.Adventure.Levels[li]) ? " (done)" : ""));
                        ScreenKit.Label(card.transform, string.Join("\n", names), UITheme.TinySize + 2, UITheme.Text);
                    }
                    if (!open)
                    {
                        var block = p.BlockingLevelForRegion(r.Index);
                        ScreenKit.Label(card.transform, block != null ? $"To unlock: complete \"{block.Title}\" and its final challenge." : "To unlock: master the whole adventure.",
                            UITheme.TinySize + 2, UITheme.Warning);
                    }
                }
            }
        }

        private void LateUpdate()
        {
            var g = Game.Instance;
            if (g == null || g.Player == null) return;
            var pos = g.Player.transform.position;
            _player.anchoredPosition = ToMap(pos.x, pos.z);
            _player.localRotation = Quaternion.Euler(0, 0, 90 - g.Player.transform.eulerAngles.y);
            var npc = g.Quests.ObjectiveNpc(g.Progress);
            _objective.gameObject.SetActive(npc != null);
            if (npc != null)
            {
                var np = npc.transform.position;
                _objective.anchoredPosition = ToMap(np.x, np.z);
                float s = 1f + Mathf.Sin(Time.unscaledTime * 4f) * 0.12f;
                _objective.localScale = new Vector3(s, s, 1);
            }
        }

        public override void OnBack() => UI.Back();
    }
}
