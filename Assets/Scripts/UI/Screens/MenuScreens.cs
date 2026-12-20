using System;
using System.Collections.Generic;
using Knowverse.Core.Progression;
using Knowverse.Core.World;
using Knowverse.Data;
using UnityEngine;
using UnityEngine.SceneManagement;
using UnityEngine.UI;

namespace Knowverse.UI
{
    // ====================================================================== SPLASH
    public sealed class SplashScreen : UIScreen
    {
        private ProgressBar _bar;
        private Text _label, _error;
        private RectTransform _errorRow;

        protected override void Build()
        {
            var bg = UIFactory.Image(Root, new Color(0.04f, 0.05f, 0.12f, 1f), null, "Bg", true);
            bg.rectTransform.Stretch();
            var glow = UIFactory.Image(Root, new Color(0.45f, 0.3f, 0.9f, 0.35f), UISprites.VerticalGradient, "Glow");
            glow.rectTransform.Stretch();
            var orb = UIFactory.Image(Root, new Color(1f, 0.8f, 0.35f, 0.12f), UISprites.Circle, "Orb");
            orb.rectTransform.Anchor(new Vector2(0.5f, 0.58f), new Vector2(900, 900), Vector2.zero);
            var star = UIFactory.IconImage(Root, Icon.Sparkle, UITheme.Gold, 150);
            star.rectTransform.Anchor(new Vector2(0.5f, 0.74f), new Vector2(150, 150), Vector2.zero);
            star.gameObject.AddComponent<Spin>();
            var title = UIFactory.Text(Root, "KNOWVERSE", 150, UITheme.Gold, TextAnchor.MiddleCenter, FontStyle.Bold, "Title");
            title.rectTransform.Anchor(new Vector2(0.5f, 0.56f), new Vector2(1600, 200), Vector2.zero);
            title.Outline(new Color(0.3f, 0.15f, 0f, 0.8f), 5);
            var tag = UIFactory.Text(Root, "Learn  •  Explore  •  Level Up", UITheme.HeadingSize, UITheme.Text, TextAnchor.MiddleCenter, FontStyle.Normal, "Tagline");
            tag.rectTransform.Anchor(new Vector2(0.5f, 0.45f), new Vector2(1400, 80), Vector2.zero);
            _bar = UIFactory.ProgressBar(Root, UITheme.Gold, 24);
            _bar.GetComponent<RectTransform>().Anchor(new Vector2(0.5f, 0.24f), new Vector2(900, 24), Vector2.zero);
            _label = UIFactory.Text(Root, "Loading…", UITheme.SmallSize, UITheme.TextDim, TextAnchor.MiddleCenter, FontStyle.Normal, "Label");
            _label.rectTransform.Anchor(new Vector2(0.5f, 0.24f), new Vector2(1200, 60), new Vector2(0, -56));
            var ver = UIFactory.Text(Root, "v" + Application.version + "  •  prototype (placeholder art & audio)", UITheme.TinySize, new Color(1, 1, 1, 0.35f), TextAnchor.LowerRight);
            ver.rectTransform.Stretch(40, 40, 40, 30);

            _errorRow = UIFactory.VStack(Root, 24, null, TextAnchor.MiddleCenter, "Error").GetComponent<RectTransform>();
            _errorRow.Anchor(new Vector2(0.5f, 0.22f), new Vector2(1300, 320), Vector2.zero);
            _error = UIFactory.Text(_errorRow, "", UITheme.BodySize, UITheme.Danger, TextAnchor.MiddleCenter);
            UIFactory.Button(_errorRow, "Restart", () =>
            {
                Destroy(Game.Instance.gameObject);
                SceneManager.LoadScene(SceneManager.GetActiveScene().buildIndex);
            }, ButtonStyle.Primary, Icon.Refresh).Layout(minHeight: 100, preferredHeight: 100);
            _errorRow.gameObject.SetActive(false);
        }

        public void SetProgress(float p, string label)
        {
            if (_bar == null) return;
            _bar.Value = p;
            _label.text = label;
        }

        public void ShowError(string message)
        {
            _bar.gameObject.SetActive(false); _label.gameObject.SetActive(false);
            _errorRow.gameObject.SetActive(true);
            _error.text = message;
        }

        public override void OnBack() { }
    }

    public sealed class Spin : MonoBehaviour
    {
        public float Speed = 25f;
        private void Update() => transform.Rotate(0, 0, -Speed * Time.unscaledDeltaTime);
    }

    // ====================================================================== AUTH
    public sealed class AuthScreen : UIScreen
    {
        public bool FirstRun;
        private InputField _email, _password, _username;
        private Text _status, _title, _hint;
        private Button _signIn, _signUp, _guest, _offline, _upgrade, _close;
        private bool _busy;

        protected override void Build()
        {
            ScreenKit.Backdrop(Root, 0.7f);
            var panel = UIFactory.Panel(Root, UITheme.Panel, "Panel");
            panel.rectTransform.Anchor(new Vector2(0.5f, 0.5f), new Vector2(1100, 0), Vector2.zero);
            var col = panel.gameObject.AddComponent<VerticalLayoutGroup>();
            col.padding = new RectOffset(64, 64, 52, 52); col.spacing = 22;
            col.childControlWidth = true; col.childControlHeight = true; col.childForceExpandHeight = false;
            panel.FitHeight();
            _title = UIFactory.Text(panel.transform, "Save your journey", UITheme.TitleSize - 10, UITheme.Gold, TextAnchor.MiddleCenter, FontStyle.Bold);
            _hint = UIFactory.Text(panel.transform, "Sign in to keep your progress and AI adventures safe in the cloud, or start right away as a guest.",
                UITheme.SmallSize, UITheme.TextDim, TextAnchor.MiddleCenter);
            _email = UIFactory.Input(panel.transform, "Email");
            _email.contentType = InputField.ContentType.EmailAddress;
            _password = UIFactory.Input(panel.transform, "Password (min. 6 characters)");
            _password.contentType = InputField.ContentType.Password;
            _username = UIFactory.Input(panel.transform, "Explorer name (for new accounts)");
            _username.characterLimit = 20;
            var row = UIFactory.HStack(panel.transform, 20, null, TextAnchor.MiddleCenter);
            row.childForceExpandWidth = true; row.childControlWidth = true;
            _signIn = UIFactory.Button(row.transform, "Sign In", () => Run(SignIn), ButtonStyle.Primary, Icon.User);
            _signUp = UIFactory.Button(row.transform, "Create Account", () => Run(SignUp), ButtonStyle.Secondary, Icon.Plus);
            _upgrade = UIFactory.Button(panel.transform, "Save Guest Progress to this Email", () => Run(Upgrade), ButtonStyle.Primary, Icon.Cloud);
            _guest = UIFactory.Button(panel.transform, "Play as Guest", () => Run(Guest), ButtonStyle.Ghost, Icon.Play);
            _offline = UIFactory.Button(panel.transform, "Play Offline (starter adventure only)", () =>
            {
                PlayerPrefs.SetInt("kv_offline_ok", 1);
                Done();
            }, ButtonStyle.Ghost);
            _status = UIFactory.Text(panel.transform, "", UITheme.SmallSize, UITheme.Warning, TextAnchor.MiddleCenter);
            _close = UIFactory.IconButton(Root, Icon.Close, () => UI.Back(), 96, UITheme.PanelLight, UITheme.Gold);
            _close.GetComponent<RectTransform>().Anchor(new Vector2(1, 1), new Vector2(96, 96), new Vector2(-48, -48), new Vector2(1, 1));
        }

        protected override void OnShow()
        {
            var g = Game.Instance;
            bool guest = g.Auth.IsGuest;
            _upgrade.gameObject.SetActive(guest);
            _signUp.gameObject.SetActive(!guest);
            _username.gameObject.SetActive(!guest);
            _guest.gameObject.SetActive(!g.Auth.SignedIn);
            _offline.gameObject.SetActive(FirstRun);
            _close.gameObject.SetActive(!FirstRun);
            _title.text = guest ? "Keep your progress" : "Save your journey";
            _hint.text = guest
                ? "You are playing as a guest. Add an email and password to keep everything you have earned."
                : "Sign in to keep your progress and AI adventures safe in the cloud, or start right away as a guest.";
            _status.text = "";
        }

        private async void Run(Func<System.Threading.Tasks.Task> action)
        {
            if (_busy) return;
            _busy = true;
            SetButtons(false);
            _status.color = UITheme.TextDim;
            _status.text = "Please wait…";
            try { await action(); }
            catch (Exception e) { _status.color = UITheme.Danger; _status.text = e.Message; }
            finally { _busy = false; SetButtons(true); }
        }

        private void SetButtons(bool on)
        {
            foreach (var b in new[] { _signIn, _signUp, _guest, _offline, _upgrade }) ScreenKit.SetInteractable(b, on);
        }

        private bool ValidCredentials()
        {
            string email = _email.text.Trim();
            if (email.Length < 5 || !email.Contains("@") || !email.Contains(".")) { Fail("Please enter a valid email address."); return false; }
            if (_password.text.Length < 6) { Fail("The password needs at least 6 characters."); return false; }
            return true;
        }

        private void Fail(string msg) { _status.color = UITheme.Danger; _status.text = msg; }

        private async System.Threading.Tasks.Task SignIn()
        {
            if (!ValidCredentials()) return;
            var r = await Game.Instance.Auth.SignInAsync(_email.text, _password.text);
            if (r.Success) Done(); else Fail(r.Message);
        }

        private async System.Threading.Tasks.Task SignUp()
        {
            if (!ValidCredentials()) return;
            string name = _username.text.Trim();
            var r = await Game.Instance.Auth.SignUpAsync(_email.text, _password.text, name);
            if (r.Success)
            {
                if (name.Length >= 2) Game.Instance.Save.Username = name;
                Done();
            }
            else if (r.NeedsEmailConfirmation) { _status.color = UITheme.Success; _status.text = r.Message; }
            else Fail(r.Message);
        }

        private async System.Threading.Tasks.Task Upgrade()
        {
            if (!ValidCredentials()) return;
            var r = await Game.Instance.Auth.UpgradeGuestAsync(_email.text, _password.text);
            if (r.Success) { _status.color = UITheme.Success; _status.text = r.Message; }
            else Fail(r.Message);
        }

        private async System.Threading.Tasks.Task Guest()
        {
            var r = await Game.Instance.Auth.SignInAnonymouslyAsync();
            if (r.Success) Done(); else Fail(r.Message);
        }

        private void Done()
        {
            var g = Game.Instance;
            g.Sync.MarkProfileDirty();
            g.Sync.Request();
            if (FirstRun) g.ContinueAfterAuth();
            else { UI.Back(); GameEvents.RaiseToast("Account updated.", ToastKind.Success); }
        }

        public override void OnBack()
        {
            if (!FirstRun) UI.Back();
        }
    }

    // ====================================================================== CHARACTER SELECT
    public sealed class CharacterSelectScreen : UIScreen
    {
        public bool FirstTime;
        private string _selected;
        private InputField _name;
        private Text _desc, _status;
        private Button _confirm, _back;
        private readonly List<(string id, Image bg)> _cards = new List<(string, Image)>();

        protected override void Build()
        {
            var shade = UIFactory.Image(Root, new Color(0.03f, 0.04f, 0.1f, 0.55f), UISprites.VerticalGradient, "Shade", true);
            shade.rectTransform.anchorMin = Vector2.zero; shade.rectTransform.anchorMax = new Vector2(0.5f, 1); shade.rectTransform.offsetMin = shade.rectTransform.offsetMax = Vector2.zero;
            var header = ScreenKit.Header(Root, "Choose your hero", () => OnBack(), "Every hero learns the same way: by exploring and answering.");
            _back = header.Find("Back").GetComponent<Button>();
            var col = UIFactory.VStack(Root, 18, null, TextAnchor.UpperLeft, "Column");
            var crt = col.GetComponent<RectTransform>();
            crt.anchorMin = new Vector2(0, 0); crt.anchorMax = new Vector2(0, 1); crt.pivot = new Vector2(0, 1);
            crt.sizeDelta = new Vector2(860, -200); crt.anchoredPosition = new Vector2(60, -170);
            foreach (var hero in CharacterMeshes.Heroes)
            {
                var h = hero;
                var card = UIFactory.Panel(col.transform, UITheme.Panel, "Hero_" + h.Id, false);
                var btn = card.gameObject.AddComponent<Button>();
                btn.targetGraphic = card;
                btn.onClick.AddListener(() => Select(h.Id));
                card.gameObject.AddComponent<PressScale>();
                var row = UIFactory.HStack(card.transform, 22, new RectOffset(24, 24, 14, 14), TextAnchor.MiddleLeft);
                row.GetComponent<RectTransform>().Stretch();
                var sw = UIFactory.Image(row.transform, new Color(h.Tunic.R, h.Tunic.G, h.Tunic.B), UISprites.Circle, "Swatch");
                sw.Layout(preferredWidth: 70, preferredHeight: 70);
                var texts = UIFactory.VStack(row.transform, 2, null, TextAnchor.MiddleLeft);
                texts.Layout(flexibleWidth: 1);
                UIFactory.Text(texts.transform, h.Name, UITheme.HeadingSize - 4, UITheme.Gold, TextAnchor.MiddleLeft, FontStyle.Bold);
                UIFactory.Text(texts.transform, h.Title, UITheme.SmallSize, UITheme.TextDim, TextAnchor.MiddleLeft);
                card.Layout(minHeight: 128, preferredHeight: 128);
                _cards.Add((h.Id, card));
            }
            _desc = UIFactory.Text(col.transform, "", UITheme.SmallSize, UITheme.Text, TextAnchor.UpperLeft);
            _name = UIFactory.Input(col.transform, "Your explorer name");
            _name.characterLimit = 20;
            _status = UIFactory.Text(col.transform, "", UITheme.SmallSize, UITheme.Danger, TextAnchor.MiddleLeft);
            _confirm = UIFactory.Button(col.transform, "Begin the Journey", Confirm, ButtonStyle.Primary, Icon.Play);
        }

        protected override void OnShow()
        {
            var g = Game.Instance;
            _selected = string.IsNullOrEmpty(g.Save.CharacterId) ? "aria" : g.Save.CharacterId;
            _name.text = g.Save.Username;
            _status.text = "";
            if (FirstTime) g.SetState(GameState.Menu);
            Select(_selected);
            _confirm.SetLabel(FirstTime ? "Begin the Journey" : "Save Hero");
            _back.gameObject.SetActive(!FirstTime);
        }

        private void Select(string id)
        {
            _selected = id;
            var g = Game.Instance;
            g.Player.SetHero(id);
            g.Cameras.ShowPreview(g.Player.transform);
            var hero = CharacterMeshes.Hero(id);
            _desc.text = hero.Description;
            foreach (var (cid, bg) in _cards) bg.color = cid == id ? new Color(0.30f, 0.24f, 0.55f, 0.95f) : UITheme.Panel;
        }

        private void Confirm()
        {
            string name = _name.text.Trim();
            if (name.Length < 2) { _status.text = "Please enter a name (2-20 characters)."; return; }
            var g = Game.Instance;
            g.ChangeHero(_selected, name);
            if (FirstTime) g.ShowMainMenu();
            else { UI.Back(); RestoreCamera(); }
        }

        public override void OnBack()
        {
            if (FirstTime) return;
            var g = Game.Instance;
            g.Player.SetHero(string.IsNullOrEmpty(g.Save.CharacterId) ? "aria" : g.Save.CharacterId);
            UI.Back();
            RestoreCamera();
        }

        private static void RestoreCamera()
        {
            var g = Game.Instance;
            if (g.State == GameState.Menu) g.Cameras.ShowMenu(new Vector3(0, g.World.HeightAt(0, 0), 0));
            else g.Cameras.ShowGameplay();
        }
    }

    // ====================================================================== MAIN MENU
    public sealed class MainMenuScreen : UIScreen
    {
        private Text _name, _level, _xp, _coins, _streak, _continueSub, _account, _dailyTitle, _dailyProgress;
        private ProgressBar _xpBar, _dailyBar;
        private Button _dailyClaim;

        protected override void Build()
        {
            var shade = UIFactory.Image(Root, new Color(0.03f, 0.04f, 0.1f, 0.72f), null, "Shade", true);
            shade.rectTransform.anchorMin = Vector2.zero; shade.rectTransform.anchorMax = new Vector2(0, 1); shade.rectTransform.pivot = new Vector2(0, 0.5f);
            shade.rectTransform.sizeDelta = new Vector2(820, 0); shade.rectTransform.anchoredPosition = Vector2.zero;

            var col = UIFactory.VStack(Root, 16, new RectOffset(70, 60, 50, 40), TextAnchor.UpperLeft, "Menu");
            var crt = col.GetComponent<RectTransform>();
            crt.anchorMin = Vector2.zero; crt.anchorMax = new Vector2(0, 1); crt.pivot = new Vector2(0, 0.5f);
            crt.sizeDelta = new Vector2(820, 0); crt.anchoredPosition = Vector2.zero;
            var title = UIFactory.Text(col.transform, "KNOWVERSE", 96, UITheme.Gold, TextAnchor.MiddleLeft, FontStyle.Bold, "Logo");
            title.Outline(new Color(0.3f, 0.15f, 0f, 0.8f), 4);
            title.Layout(preferredHeight: 120);

            // Player summary
            var card = ScreenKit.Card(col.transform, new Color(1, 1, 1, 0.06f), 24, 8);
            var top = UIFactory.HStack(card.transform, 16, null, TextAnchor.MiddleLeft);
            _name = UIFactory.Text(top.transform, "", UITheme.HeadingSize - 6, UITheme.Text, TextAnchor.MiddleLeft, FontStyle.Bold);
            _name.Layout(flexibleWidth: 1);
            _level = UIFactory.Text(top.transform, "", UITheme.BodySize, UITheme.Gold, TextAnchor.MiddleRight, FontStyle.Bold);
            _xpBar = UIFactory.ProgressBar(card.transform, UITheme.Xp, 18);
            _xpBar.Layout(minHeight: 18, preferredHeight: 18);
            var stats = UIFactory.HStack(card.transform, 14, null, TextAnchor.MiddleLeft);
            _xp = UIFactory.Text(stats.transform, "", UITheme.TinySize, UITheme.TextDim, TextAnchor.MiddleLeft);
            _xp.Layout(flexibleWidth: 1);
            _coins = ScreenKit.Stat(stats.transform, Icon.Coin, UITheme.Coin, "0", 56);
            _streak = ScreenKit.Stat(stats.transform, Icon.Flame, UITheme.Warning, "0", 56);

            var cont = UIFactory.Button(col.transform, "Continue Adventure", () => Game.Instance.EnterWorld(), ButtonStyle.Primary, Icon.Play, UITheme.HeadingSize - 6);
            _continueSub = UIFactory.Text(col.transform, "", UITheme.TinySize, UITheme.TextDim, TextAnchor.MiddleLeft);
            UIFactory.Button(col.transform, "Create My Adventure", () => UI.ShowCreator(), ButtonStyle.Secondary, Icon.Sparkle);
            UIFactory.Button(col.transform, "Explore World", () => UI.Get<MapScreen>().OpenForExplore(), ButtonStyle.Secondary, Icon.Map);
            var row = UIFactory.HStack(col.transform, 14, null, TextAnchor.MiddleCenter);
            row.childForceExpandWidth = true;
            UIFactory.Button(row.transform, "My Adventures", () => UI.ShowLibrary(), ButtonStyle.Ghost, Icon.Book, UITheme.SmallSize).Layout(flexibleWidth: 1, minHeight: 92, preferredHeight: 92);
            UIFactory.Button(row.transform, "Profile", () => UI.ShowProfile(), ButtonStyle.Ghost, Icon.User, UITheme.SmallSize).Layout(flexibleWidth: 1, minHeight: 92, preferredHeight: 92);
            UIFactory.Button(row.transform, "Settings", () => UI.ShowSettings(), ButtonStyle.Ghost, Icon.Gear, UITheme.SmallSize).Layout(flexibleWidth: 1, minHeight: 92, preferredHeight: 92);
            _account = UIFactory.Text(col.transform, "", UITheme.TinySize, UITheme.TextDim, TextAnchor.MiddleLeft);

            // Daily challenge (right side)
            var daily = ScreenKit.Card(Root, UITheme.Panel, 30, 12, "Daily");
            var drt = daily.rectTransform;
            drt.Anchor(new Vector2(1, 1), new Vector2(560, 0), new Vector2(-50, -50), new Vector2(1, 1));
            daily.FitHeight();
            var head = UIFactory.HStack(daily.transform, 12, null, TextAnchor.MiddleLeft);
            UIFactory.IconImage(head.transform, Icon.Bolt, UITheme.Gold, 44).Layout(preferredWidth: 44, preferredHeight: 44);
            UIFactory.Text(head.transform, "DAILY CHALLENGE", UITheme.SmallSize, UITheme.Gold, TextAnchor.MiddleLeft, FontStyle.Bold).Layout(flexibleWidth: 1);
            _dailyTitle = UIFactory.Text(daily.transform, "", UITheme.BodySize - 2, UITheme.Text, TextAnchor.UpperLeft);
            _dailyBar = UIFactory.ProgressBar(daily.transform, UITheme.Gold, 16);
            _dailyBar.Layout(minHeight: 16, preferredHeight: 16);
            _dailyProgress = UIFactory.Text(daily.transform, "", UITheme.TinySize, UITheme.TextDim, TextAnchor.MiddleLeft);
            _dailyClaim = UIFactory.Button(daily.transform, "Claim Reward", () => { if (Game.Instance.ClaimDailyChallenge()) Refresh(); }, ButtonStyle.Success, Icon.Chest, UITheme.SmallSize);
            _dailyClaim.Layout(minHeight: 84, preferredHeight: 84);
        }

        protected override void OnShow()
        {
            GameEvents.ProfileChanged += Refresh;
            GameEvents.AuthChanged += Refresh;
            Refresh();
        }

        protected override void OnHide()
        {
            GameEvents.ProfileChanged -= Refresh;
            GameEvents.AuthChanged -= Refresh;
        }

        private void Refresh()
        {
            var g = Game.Instance;
            var s = g.Save;
            _name.text = string.IsNullOrEmpty(s.Username) ? "Explorer" : s.Username;
            _level.text = "Level " + s.PlayerLevel;
            _xpBar.Value = ProgressionRules.LevelProgress(s.TotalXp);
            _xp.text = ScreenKit.XpLine(s);
            _coins.text = s.Coins.ToString();
            _streak.text = LearningRules.VisibleStreak(s, DateTime.UtcNow) + " day streak";
            var adv = g.ActiveAdventure;
            _continueSub.text = adv == null ? "" : $"{adv.Title}  •  {ScreenKit.Percent(g.Progress.CompletionRatio)} complete";
            if (!g.Supabase.Configured) _account.text = "Offline build: cloud saves and AI creation are disabled.";
            else if (!g.Auth.SignedIn) _account.text = "Not signed in: progress is saved on this device only.";
            else if (g.Auth.IsGuest) _account.text = "Guest account: link an email in Settings to keep your progress.";
            else _account.text = "Signed in as " + g.Auth.Session.Email;

            var now = DateTime.UtcNow;
            LearningRules.EnsureToday(s, now);
            var ch = LearningRules.ChallengeFor(now);
            int cur = Math.Min(ch.CurrentValue(s.Today), ch.Target);
            bool claimed = s.ClaimedRewards.Contains(ch.RewardKey);
            _dailyTitle.text = ch.Title;
            _dailyBar.Value = (float)cur / ch.Target;
            _dailyProgress.text = claimed ? "Completed today - come back tomorrow!" : $"{cur} / {ch.Target}  •  Reward: {ch.RewardXp} XP + {ch.RewardCoins} coins";
            _dailyClaim.gameObject.SetActive(!claimed && cur >= ch.Target);
        }

        public override void OnBack() =>
            UI.Confirm("Leave KNOWVERSE?", "Your progress is saved.", "Quit", () => Application.Quit());
    }

    // ====================================================================== LIBRARY
    public sealed class LibraryScreen : UIScreen
    {
        private RectTransform _list;
        private ScrollRect _scroll;

        protected override void Build()
        {
            ScreenKit.Backdrop(Root);
            var header = ScreenKit.Header(Root, "My Adventures", () => UI.Back(), "Every adventure is stored on this device and plays offline.");
            var create = UIFactory.Button(header, "New", () => UI.ShowCreator(), ButtonStyle.Primary, Icon.Plus, UITheme.SmallSize);
            create.GetComponent<RectTransform>().Anchor(new Vector2(1, 0.5f), new Vector2(220, 96), new Vector2(-60, 0), new Vector2(1, 0.5f));
            _list = ScreenKit.Body(Root, out _scroll, 1500);
        }

        protected override void OnShow() => Rebuild();

        private void Rebuild()
        {
            ScreenKit.Clear(_list);
            var g = Game.Instance;
            foreach (var sum in g.Library.List())
            {
                var adv = g.Library.Get(sum.Id);
                if (adv == null) continue;
                var progress = new Core.Quests.AdventureProgress(adv, g.Save.ProgressFor(adv.Id), WorldLayout.RegionCount);
                bool active = g.Save.ActiveAdventureId == adv.Id;
                var card = ScreenKit.Card(_list, active ? new Color(0.22f, 0.18f, 0.42f, 0.95f) : UITheme.Panel, 30, 10);
                var head = UIFactory.HStack(card.transform, 14, null, TextAnchor.MiddleLeft);
                UIFactory.Text(head.transform, adv.Title, UITheme.HeadingSize - 6, UITheme.Gold, TextAnchor.MiddleLeft, FontStyle.Bold).Layout(flexibleWidth: 1);
                if (active) ScreenKit.Chip(head.transform, "ACTIVE", UITheme.Success);
                if (sum.Source == "starter") ScreenKit.Chip(head.transform, "STARTER", UITheme.Accent);
                if (sum.Source == "mock") ScreenKit.Chip(head.transform, "DEV MOCK", UITheme.Warning);
                ScreenKit.Label(card.transform, $"{adv.Subject}  •  {adv.Difficulty}  •  {adv.Levels.Count} levels  •  {adv.TotalQuestions} questions", UITheme.SmallSize, UITheme.TextDim);
                var bar = UIFactory.ProgressBar(card.transform, UITheme.Success, 16);
                bar.Layout(minHeight: 16, preferredHeight: 16);
                bar.SetInstant(progress.CompletionRatio);
                ScreenKit.Label(card.transform, ScreenKit.Percent(progress.CompletionRatio) + " complete" + (progress.IsAdventureComplete ? "  •  MASTERED" : ""), UITheme.TinySize, UITheme.TextDim);
                var row = UIFactory.HStack(card.transform, 16, null, TextAnchor.MiddleRight);
                row.childForceExpandWidth = false;
                string id = adv.Id;
                var a = adv;
                if (id != AdventureLibrary.StarterId)
                    UIFactory.Button(row.transform, "Delete", () => UI.Confirm("Delete adventure?", $"\"{a.Title}\" and its local progress will be removed from this device.", "Delete", () =>
                    {
                        g.DeleteAdventure(id);
                        Rebuild();
                    }, true), ButtonStyle.Ghost, Icon.Trash, UITheme.SmallSize).Layout(preferredWidth: 240, minHeight: 88, preferredHeight: 88);
                UIFactory.Button(row.transform, "Details", () => UI.ShowPreview(a, false), ButtonStyle.Secondary, Icon.Book, UITheme.SmallSize)
                    .Layout(preferredWidth: 260, minHeight: 88, preferredHeight: 88);
                UIFactory.Button(row.transform, active ? "Play" : "Make Active & Play", () =>
                {
                    g.SetActiveAdventure(id);
                    g.EnterWorld();
                }, ButtonStyle.Primary, Icon.Play, UITheme.SmallSize).Layout(preferredWidth: 420, minHeight: 88, preferredHeight: 88);
            }
            _scroll.verticalNormalizedPosition = 1;
        }
    }

    // ====================================================================== SETTINGS
    public sealed class SettingsScreen : UIScreen
    {
        private Text _account;
        private Button _signIn, _signOut;

        protected override void Build()
        {
            ScreenKit.Backdrop(Root);
            ScreenKit.Header(Root, "Settings", () => UI.Back());
            var list = ScreenKit.Body(Root, out _, 1300);
            var s = Game.Instance.Save.Settings;

            Section(list, "Graphics");
            UIFactory.Stepper(list, "Quality", Settings.QualityManager.TierNames, s.Quality + 1, i => { s.Quality = i - 1; Apply(); });
            UIFactory.Stepper(list, "Frame rate", new[] { "30 FPS (battery saver)", "60 FPS" }, s.TargetFps >= 60 ? 1 : 0, i => { s.TargetFps = i == 1 ? 60 : 30; Apply(); });
            UIFactory.Stepper(list, "Shadows", new[] { "Off", "On" }, s.Shadows ? 1 : 0, i => { s.Shadows = i == 1; Apply(); });
            SliderRow(list, "View distance", 0.5f, 1.5f, s.ViewDistance, v => { s.ViewDistance = v; Apply(); });
            UIFactory.Stepper(list, "FPS counter", new[] { "Hidden", "Visible" }, s.ShowFps ? 1 : 0, i => { s.ShowFps = i == 1; Apply(); });

            Section(list, "Audio");
            SliderRow(list, "Music", 0, 1, s.MusicVolume, v => { s.MusicVolume = v; Apply(); });
            SliderRow(list, "Sound effects", 0, 1, s.SfxVolume, v => { s.SfxVolume = v; Apply(); });

            Section(list, "Controls");
            SliderRow(list, "Camera sensitivity", 0.3f, 2.5f, s.CameraSensitivity, v => { s.CameraSensitivity = v; Apply(); });
            UIFactory.Stepper(list, "Invert camera Y", new[] { "Off", "On" }, s.InvertY ? 1 : 0, i => { s.InvertY = i == 1; Apply(); });

            Section(list, "Account");
            _account = ScreenKit.Label(list, "", UITheme.SmallSize, UITheme.TextDim);
            var row = UIFactory.HStack(list, 16, null, TextAnchor.MiddleLeft);
            row.childForceExpandWidth = true;
            _signIn = UIFactory.Button(row.transform, "Sign In / Link Email", () => UI.ShowAuth(false), ButtonStyle.Secondary, Icon.User, UITheme.SmallSize);
            _signOut = UIFactory.Button(row.transform, "Sign Out", () => UI.Confirm("Sign out?", "Local progress stays on this device. Sign in again to sync.", "Sign Out", async () =>
            {
                await Game.Instance.Auth.SignOutAsync();
                RefreshAccount();
            }), ButtonStyle.Ghost, Icon.Back, UITheme.SmallSize);
            UIFactory.Button(list, "Change Hero & Name", () => UI.ShowCharacterSelect(false), ButtonStyle.Secondary, Icon.User, UITheme.SmallSize);

            if (AI.MockAdventureGenerator.Available)
            {
                Section(list, "Developer (not in release builds)");
                UIFactory.Stepper(list, "Offline mock AI generator", new[] { "Off", "On" }, s.DevMockGenerator ? 1 : 0, i => { s.DevMockGenerator = i == 1; Apply(); });
            }

            Section(list, "Data");
            UIFactory.Button(list, "Reset all progress", () => UI.Confirm("Reset progress?",
                "XP, coins, achievements and mission progress on this device will be erased. Your adventures stay in the library. This cannot be undone.",
                "Reset", () => Game.Instance.ResetProgress(), true), ButtonStyle.Danger, Icon.Trash, UITheme.SmallSize);

            Section(list, "About");
            ScreenKit.Label(list, "KNOWVERSE prototype. All 3D models, textures, music and sounds are procedurally generated placeholders. " +
                "AI adventures are created by Claude (Anthropic) through a secure server; AI can make mistakes, so explanations are worth double-checking.",
                UITheme.TinySize, UITheme.TextDim);
        }

        private static void Section(Transform parent, string title)
        {
            var t = UIFactory.Text(parent, title.ToUpperInvariant(), UITheme.SmallSize, UITheme.Gold, TextAnchor.LowerLeft, FontStyle.Bold, "Section");
            t.Layout(minHeight: 70, preferredHeight: 70);
        }

        private static void SliderRow(Transform parent, string label, float min, float max, float value, Action<float> onChange)
        {
            var row = UIFactory.HStack(parent, 20, new RectOffset(24, 24, 6, 6), TextAnchor.MiddleLeft, "Slider_" + label);
            var bg = row.gameObject.AddComponent<Image>(); bg.sprite = UISprites.RoundedSmall; bg.type = Image.Type.Sliced; bg.color = UITheme.PanelSoft;
            UIFactory.Text(row.transform, label, UITheme.SmallSize, UITheme.TextDim, TextAnchor.MiddleLeft).Layout(preferredWidth: 300);
            UIFactory.Slider(row.transform, min, max, value, v => onChange(v));
            row.Layout(minHeight: 88, preferredHeight: 88);
        }

        private static void Apply()
        {
            var g = Game.Instance;
            g.ApplySettings();
            g.SaveSystem.MarkDirty();
            g.UI.Hud.ApplySettings();
        }

        protected override void OnShow()
        {
            GameEvents.AuthChanged += RefreshAccount;
            RefreshAccount();
        }

        protected override void OnHide()
        {
            GameEvents.AuthChanged -= RefreshAccount;
            Game.Instance.SaveSystem.SaveNow();
        }

        private void RefreshAccount()
        {
            var g = Game.Instance;
            if (!g.Supabase.Configured)
            {
                _account.text = "This build has no server configured (offline mode). See Documentation/SETUP.md.";
                _signIn.gameObject.SetActive(false); _signOut.gameObject.SetActive(false);
                return;
            }
            _signIn.gameObject.SetActive(!g.Auth.SignedIn || g.Auth.IsGuest);
            _signOut.gameObject.SetActive(g.Auth.SignedIn);
            _account.text = !g.Auth.SignedIn ? "Not signed in." : g.Auth.IsGuest ? "Guest account (link an email to keep progress across devices)." : "Signed in as " + g.Auth.Session.Email;
            if (g.Sync.LastError != null) _account.text += "\nLast sync problem: " + g.Sync.LastError;
        }
    }

    // ====================================================================== PROFILE
    public sealed class ProfileScreen : UIScreen
    {
        private RectTransform _list;

        protected override void Build()
        {
            ScreenKit.Backdrop(Root);
            ScreenKit.Header(Root, "Player Profile", () => UI.Back());
            _list = ScreenKit.Body(Root, out _, 1500);
        }

        protected override void OnShow()
        {
            GameEvents.ProfileChanged += Rebuild;
            Rebuild();
        }

        protected override void OnHide() => GameEvents.ProfileChanged -= Rebuild;

        private void Rebuild()
        {
            ScreenKit.Clear(_list);
            var g = Game.Instance;
            var s = g.Save;
            var hero = CharacterMeshes.Hero(s.CharacterId);

            var top = ScreenKit.Card(_list, UITheme.Panel, 34, 12);
            var row = UIFactory.HStack(top.transform, 26, null, TextAnchor.MiddleLeft);
            var badge = UIFactory.Image(row.transform, UITheme.Gold, UISprites.Circle, "Badge");
            badge.Layout(preferredWidth: 150, preferredHeight: 150);
            var lvl = UIFactory.Text(badge.transform, s.PlayerLevel.ToString(), 64, UITheme.TextDark, TextAnchor.MiddleCenter, FontStyle.Bold);
            lvl.rectTransform.Stretch();
            var info = UIFactory.VStack(row.transform, 6, null, TextAnchor.MiddleLeft);
            info.Layout(flexibleWidth: 1);
            UIFactory.Text(info.transform, string.IsNullOrEmpty(s.Username) ? "Explorer" : s.Username, UITheme.TitleSize - 12, UITheme.Text, TextAnchor.MiddleLeft, FontStyle.Bold);
            UIFactory.Text(info.transform, $"{hero.Name}, {hero.Title}  •  Level {s.PlayerLevel}", UITheme.SmallSize, UITheme.TextDim, TextAnchor.MiddleLeft);
            var bar = UIFactory.ProgressBar(info.transform, UITheme.Xp, 20);
            bar.Layout(minHeight: 20, preferredHeight: 20);
            bar.SetInstant(ProgressionRules.LevelProgress(s.TotalXp));
            UIFactory.Text(info.transform, ScreenKit.XpLine(s) + $"  •  {s.TotalXp} XP total", UITheme.TinySize, UITheme.TextDim, TextAnchor.MiddleLeft);

            var statsRow = UIFactory.HStack(_list, 16, null, TextAnchor.MiddleCenter);
            statsRow.childForceExpandWidth = true;
            Stat(statsRow.transform, Icon.Coin, UITheme.Coin, s.Coins.ToString(), "Coins");
            Stat(statsRow.transform, Icon.Flame, UITheme.Warning, LearningRules.VisibleStreak(s, DateTime.UtcNow) + $" (best {s.BestStreak})", "Day streak");
            Stat(statsRow.transform, Icon.Check, UITheme.Success, s.CompletedMissionCount.ToString(), "Missions passed");
            var statsRow2 = UIFactory.HStack(_list, 16, null, TextAnchor.MiddleCenter);
            statsRow2.childForceExpandWidth = true;
            Stat(statsRow2.transform, Icon.Star, UITheme.Xp, s.TotalCorrectAnswers.ToString(), "Correct answers");
            Stat(statsRow2.transform, Icon.Trophy, UITheme.Gold, s.CompletedAdventures.Count.ToString(), "Adventures mastered");
            Stat(statsRow2.transform, Icon.Sparkle, UITheme.Violet, s.AdventuresCreated.ToString(), "Adventures created");

            var header = UIFactory.Text(_list, $"ACHIEVEMENTS  ({s.Achievements.Count} / {AchievementCatalog.All.Count})", UITheme.SmallSize, UITheme.Gold, TextAnchor.LowerLeft, FontStyle.Bold);
            header.Layout(minHeight: 70, preferredHeight: 70);
            var grid = UIFactory.Rect("Achievements", _list);
            var gl = grid.gameObject.AddComponent<GridLayoutGroup>();
            gl.cellSize = new Vector2(480, 150); gl.spacing = new Vector2(18, 18);
            gl.constraint = GridLayoutGroup.Constraint.FixedColumnCount; gl.constraintCount = 3;
            grid.FitHeight();
            foreach (var a in AchievementCatalog.All)
            {
                bool got = s.Achievements.ContainsKey(a.Id);
                var c = UIFactory.Panel(grid, got ? new Color(0.25f, 0.2f, 0.45f, 0.95f) : new Color(1, 1, 1, 0.05f), a.Id, false, false);
                var ic = UIFactory.IconImage(c.transform, got ? Icon.Trophy : Icon.Lock, got ? UITheme.Gold : new Color(1, 1, 1, 0.3f), 64);
                ic.rectTransform.Anchor(new Vector2(0, 0.5f), new Vector2(64, 64), new Vector2(62, 0));
                var t = UIFactory.Text(c.transform, a.Title, UITheme.SmallSize, got ? UITheme.Text : UITheme.TextDim, TextAnchor.LowerLeft, FontStyle.Bold);
                t.rectTransform.Stretch(116, 16, 18, 76);
                var d = UIFactory.Text(c.transform, a.Description, UITheme.TinySize - 2, UITheme.TextDim, TextAnchor.UpperLeft);
                d.rectTransform.Stretch(116, 16, 78, 10);
            }

            var buttons = UIFactory.HStack(_list, 16, null, TextAnchor.MiddleCenter);
            buttons.childForceExpandWidth = true;
            UIFactory.Button(buttons.transform, "Change Hero", () => UI.ShowCharacterSelect(false), ButtonStyle.Secondary, Icon.User, UITheme.SmallSize).Layout(flexibleWidth: 1, minHeight: 96, preferredHeight: 96);
            UIFactory.Button(buttons.transform, "My Adventures", () => UI.ShowLibrary(), ButtonStyle.Secondary, Icon.Book, UITheme.SmallSize).Layout(flexibleWidth: 1, minHeight: 96, preferredHeight: 96);
        }

        private static void Stat(Transform parent, Icon icon, Color color, string value, string label)
        {
            var card = ScreenKit.Card(parent, UITheme.Panel, 22, 4);
            card.Layout(flexibleWidth: 1);
            var r = UIFactory.HStack(card.transform, 14, null, TextAnchor.MiddleLeft);
            UIFactory.IconImage(r.transform, icon, color, 52).Layout(preferredWidth: 52, preferredHeight: 52);
            UIFactory.Text(r.transform, value, UITheme.HeadingSize - 8, UITheme.Text, TextAnchor.MiddleLeft, FontStyle.Bold).Layout(flexibleWidth: 1);
            UIFactory.Text(card.transform, label, UITheme.TinySize, UITheme.TextDim, TextAnchor.MiddleLeft);
        }
    }
}
