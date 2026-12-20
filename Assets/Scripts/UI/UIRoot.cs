using System;
using System.Collections;
using System.Collections.Generic;
using Knowverse.Audio;
using Knowverse.Core.Data;
using Knowverse.Core.Progression;
using Knowverse.Core.Quests;
using Knowverse.Core.World;
using Knowverse.NPC;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;
#if KNOWVERSE_INPUTSYSTEM
using UnityEngine.InputSystem.UI;
#endif

namespace Knowverse.UI
{
    /// <summary>Base class for code-built screens. Build() runs once, on first show.</summary>
    public abstract class UIScreen : MonoBehaviour
    {
        protected UIRoot UI { get; private set; }
        protected RectTransform Root { get; private set; }
        private CanvasGroup _group;
        private bool _built;
        public bool IsOpen => gameObject.activeSelf;

        internal void Init(UIRoot ui)
        {
            UI = ui;
            Root = (RectTransform)transform;
            Root.Stretch();
            _group = gameObject.AddComponent<CanvasGroup>();
            gameObject.SetActive(false);
        }

        public void Show()
        {
            if (!_built) { Build(); _built = true; }
            gameObject.SetActive(true);
            transform.SetAsLastSibling();
            OnShow();
            StopAllCoroutines();
            StartCoroutine(FadeIn());
        }

        public void Hide()
        {
            if (!gameObject.activeSelf) return;
            OnHide();
            gameObject.SetActive(false);
        }

        private IEnumerator FadeIn()
        {
            float t = 0;
            while (t < 1)
            {
                t = Mathf.Min(1, t + Time.unscaledDeltaTime / 0.18f);
                _group.alpha = t;
                yield return null;
            }
        }

        protected abstract void Build();
        protected virtual void OnShow() { }
        protected virtual void OnHide() { }
        /// <summary>Android back / Escape. Default: close this screen.</summary>
        public virtual void OnBack() => UI.Back();
    }

    /// <summary>
    /// Owns the canvas, screen stack, HUD, popups and toasts. All game UI is built from code (UIFactory),
    /// scaled from a 1920×1080 reference and kept inside the device safe area.
    /// </summary>
    public sealed class UIRoot : MonoBehaviour
    {
        public Canvas Canvas { get; private set; }
        public RectTransform ScreenLayer { get; private set; }
        public RectTransform PopupLayer { get; private set; }
        private RectTransform _hudLayer, _toastLayer;
        private readonly Dictionary<Type, UIScreen> _screens = new Dictionary<Type, UIScreen>();
        private readonly List<UIScreen> _stack = new List<UIScreen>();
        private readonly Queue<(string text, ToastKind kind)> _toasts = new Queue<(string, ToastKind)>();
        private readonly List<GameObject> _popups = new List<GameObject>();
        private float _toastCooldown;
        public HudScreen Hud { get; private set; }

        public static UIRoot Create(Transform parent)
        {
            var go = new GameObject("UI", typeof(RectTransform)) { layer = 5 };
            go.transform.SetParent(parent, false);
            var canvas = go.AddComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;
            canvas.sortingOrder = 10;
            canvas.pixelPerfect = false;
            var scaler = go.AddComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1920, 1080);
            scaler.screenMatchMode = CanvasScaler.ScreenMatchMode.MatchWidthOrHeight;
            scaler.matchWidthOrHeight = 0.6f;
            go.AddComponent<GraphicRaycaster>();
            var root = go.AddComponent<UIRoot>();
            root.Canvas = canvas;
            root.Init();
            return root;
        }

        private void Init()
        {
            if (FindAnyObjectByType<EventSystem>() == null)
            {
                var es = new GameObject("EventSystem");
                es.transform.SetParent(transform.parent, false);
                es.AddComponent<EventSystem>();
#if KNOWVERSE_INPUTSYSTEM
                es.AddComponent<InputSystemUIInputModule>();
#else
                es.AddComponent<StandaloneInputModule>();
#endif
            }
            _hudLayer = Layer("HUD");
            ScreenLayer = Layer("Screens");
            PopupLayer = Layer("Popups");
            _toastLayer = Layer("Toasts");
            Hud = Get<HudScreen>(_hudLayer);

            GameEvents.Toast += OnToast;
            GameEvents.LevelUp += OnLevelUp;
            GameEvents.AchievementUnlocked += OnAchievement;
            GameEvents.RegionUnlocked += OnRegionUnlocked;
        }

        private void OnDestroy()
        {
            GameEvents.Toast -= OnToast;
            GameEvents.LevelUp -= OnLevelUp;
            GameEvents.AchievementUnlocked -= OnAchievement;
            GameEvents.RegionUnlocked -= OnRegionUnlocked;
        }

        private RectTransform Layer(string name)
        {
            var rt = UIFactory.Rect(name, transform).Stretch();
            rt.gameObject.AddComponent<SafeArea>();
            return rt;
        }

        // ------------------------------------------------------------------ screens
        public T Get<T>(RectTransform layer = null) where T : UIScreen
        {
            if (_screens.TryGetValue(typeof(T), out var s)) return (T)s;
            var rt = UIFactory.Rect(typeof(T).Name, layer ?? ScreenLayer);
            var screen = rt.gameObject.AddComponent<T>();
            screen.Init(this);
            _screens[typeof(T)] = screen;
            return screen;
        }

        /// <summary>Opens a screen. With <paramref name="clear"/>, every other screen (and the HUD) closes first.</summary>
        public T Open<T>(bool clear = true) where T : UIScreen
        {
            var s = Get<T>();
            if (clear) CloseAll();
            else if (Top != null && Top != s) Top.Hide();   // screens are full-screen; hide the one below
            Hud.Hide();
            _stack.Remove(s);
            _stack.Add(s);
            s.Show();
            return s;
        }

        public void Close(UIScreen s)
        {
            _stack.Remove(s);
            s.Hide();
            if (_stack.Count > 0) _stack[_stack.Count - 1].Show();
        }

        public void CloseAll()
        {
            foreach (var s in _stack) s.Hide();
            _stack.Clear();
            ClosePopups();
        }

        public UIScreen Top => _stack.Count > 0 ? _stack[_stack.Count - 1] : null;

        /// <summary>Close the top screen and reveal the one below.</summary>
        public void Back()
        {
            var top = Top;
            if (top == null) return;
            Close(top);
            if (_stack.Count == 0) RestoreBase();
        }

        /// <summary>When the stack empties, return to whatever the game state shows underneath.</summary>
        private void RestoreBase()
        {
            var g = Game.Instance;
            if (g == null) return;
            if (g.State == GameState.Paused) g.ResumeGameplay();
            else if (g.State == GameState.Playing) ShowHud();
            else if (g.State == GameState.Menu) ShowMainMenu();
        }

        public void HandleBack()
        {
            if (_popups.Count > 0) { ClosePopup(_popups[_popups.Count - 1]); return; }
            var top = Top;
            if (top != null) { top.OnBack(); return; }
            var g = Game.Instance;
            if (g != null && g.State == GameState.Playing) g.Pause();
        }

        // ------------------------------------------------------------------ convenience
        public void ShowSplash() => Open<SplashScreen>();
        public void SetSplashProgress(float p, string label) => Get<SplashScreen>().SetProgress(p, label);
        public void ShowFatal(string message) { Open<SplashScreen>().ShowError(message); }
        public void ShowAuth(bool firstRun) { var s = Get<AuthScreen>(); s.FirstRun = firstRun; Open<AuthScreen>(firstRun); }
        public void ShowCharacterSelect(bool firstTime) { var s = Get<CharacterSelectScreen>(); s.FirstTime = firstTime; Open<CharacterSelectScreen>(firstTime); }
        public void ShowMainMenu() => Open<MainMenuScreen>();
        public void ShowCreator() => Open<CreatorScreen>(false);
        public void ShowLibrary() => Open<LibraryScreen>(false);
        public void ShowPreview(Adventure adv, bool justCreated) { var s = Get<PreviewScreen>(); s.Set(adv, justCreated); Open<PreviewScreen>(false); }
        public void ShowProfile() => Open<ProfileScreen>(false);
        public void ShowMap() => Open<MapScreen>(false);
        public void ShowSettings() => Open<SettingsScreen>(false);
        public void ShowPause() => Open<PauseScreen>();

        public void ShowHud()
        {
            CloseAll();
            Hud.Show();
        }

        public void ShowDialogue(NpcController npc)
        {
            var s = Get<DialogueScreen>();
            s.Set(npc);
            Open<DialogueScreen>();
        }

        public void ShowQuiz(QuestSession session)
        {
            var s = Get<QuizScreen>();
            s.Set(session);
            Open<QuizScreen>();
        }

        public void ShowResults(QuestSession session, MissionOutcome outcome)
        {
            var s = Get<ResultsScreen>();
            s.Set(session, outcome);
            Open<ResultsScreen>();
        }

        // ------------------------------------------------------------------ popups
        public void ShowInfo(string title, string body, Icon icon = Icon.Book, string button = "Close", Action onClose = null)
        {
            var (panel, content) = PopupFrame(title, icon);
            var t = UIFactory.Text(content, body, UITheme.BodySize, UITheme.Text, TextAnchor.UpperLeft, FontStyle.Normal, "Body", true);
            t.FitHeight();
            var row = UIFactory.HStack(content, 16, null, TextAnchor.MiddleCenter);
            UIFactory.Button(row.transform, button, () => { ClosePopup(panel); onClose?.Invoke(); }, ButtonStyle.Primary)
                .Layout(minHeight: 96, preferredHeight: 96, preferredWidth: 360);
        }

        public void Confirm(string title, string body, string confirmLabel, Action onConfirm, bool danger = false, string cancelLabel = "Cancel")
        {
            var (panel, content) = PopupFrame(title, danger ? Icon.Trash : Icon.Sparkle);
            UIFactory.Text(content, body, UITheme.BodySize, UITheme.Text, TextAnchor.UpperLeft, FontStyle.Normal, "Body", true).FitHeight();
            var row = UIFactory.HStack(content, 20, null, TextAnchor.MiddleCenter);
            UIFactory.Button(row.transform, cancelLabel, () => ClosePopup(panel), ButtonStyle.Secondary).Layout(minHeight: 96, preferredHeight: 96, preferredWidth: 300);
            UIFactory.Button(row.transform, confirmLabel, () => { ClosePopup(panel); onConfirm?.Invoke(); }, danger ? ButtonStyle.Danger : ButtonStyle.Primary)
                .Layout(minHeight: 96, preferredHeight: 96, preferredWidth: 300);
        }

        /// <summary>Modal frame: dim backdrop + centered panel; returns the content column.</summary>
        public (GameObject panel, Transform content) PopupFrame(string title, Icon icon, float width = 1000)
        {
            var dim = UIFactory.Image(PopupLayer, UITheme.Overlay, null, "Popup", true);
            dim.rectTransform.Stretch();
            var panel = UIFactory.Panel(dim.transform, UITheme.Panel, "Panel");
            panel.rectTransform.Anchor(new Vector2(0.5f, 0.5f), new Vector2(width, 0), Vector2.zero);
            var col = panel.gameObject.AddComponent<VerticalLayoutGroup>();
            col.padding = new RectOffset(56, 56, 48, 48); col.spacing = 28;
            col.childControlWidth = true; col.childControlHeight = true; col.childForceExpandHeight = false; col.childForceExpandWidth = true;
            panel.FitHeight();
            var header = UIFactory.HStack(panel.transform, 18, null, TextAnchor.MiddleLeft, "Header");
            UIFactory.IconImage(header.transform, icon, UITheme.Gold, 56).Layout(preferredWidth: 56, preferredHeight: 56);
            UIFactory.Text(header.transform, title, UITheme.HeadingSize, UITheme.Gold, TextAnchor.MiddleLeft, FontStyle.Bold, "Title").Layout(flexibleWidth: 1);
            _popups.Add(dim.gameObject);
            dim.gameObject.AddComponent<PopIn>();
            AudioManager.Instance?.PlayUi(Sfx.Whoosh, 0.4f);
            return (dim.gameObject, panel.transform);
        }

        public void ClosePopup(GameObject popup)
        {
            _popups.Remove(popup);
            if (popup) Destroy(popup);
        }

        public void ClosePopups()
        {
            foreach (var p in _popups) if (p) Destroy(p);
            _popups.Clear();
        }

        public bool HasPopup => _popups.Count > 0;

        // ------------------------------------------------------------------ notifications
        private void OnToast(string text, ToastKind kind) => _toasts.Enqueue((text, kind));

        private void OnLevelUp(int level)
        {
            AudioManager.Instance?.PlayUi(Sfx.LevelUp);
            Banner($"LEVEL {level}!", "You reached a new level. Keep learning!", Icon.Star, UITheme.Gold, 3.2f);
            Game.Instance?.Player?.Animator?.Celebrate();
        }

        private void OnAchievement(AchievementDef a)
        {
            AudioManager.Instance?.PlayUi(Sfx.Reward);
            Banner("Achievement unlocked", a.Title + " - " + a.Description, Icon.Trophy, UITheme.Violet, 3.2f);
        }

        private void OnRegionUnlocked(int region)
        {
            var r = WorldLayout.Regions[region];
            Banner("New area unlocked!", r.Name + " is now open. " + r.Description, Icon.Sparkle, UITheme.Accent, 4f);
        }

        private readonly Queue<Action> _banners = new Queue<Action>();
        private bool _bannerActive;

        /// <summary>Large animated notification at the top of the screen (queued).</summary>
        public void Banner(string title, string subtitle, Icon icon, Color color, float seconds)
        {
            _banners.Enqueue(() => StartCoroutine(BannerRoutine(title, subtitle, icon, color, seconds)));
            if (!_bannerActive) _banners.Dequeue()();
        }

        private IEnumerator BannerRoutine(string title, string subtitle, Icon icon, Color color, float seconds)
        {
            _bannerActive = true;
            var panel = UIFactory.Panel(_toastLayer, new Color(0.06f, 0.07f, 0.16f, 0.95f), "Banner", true, false);
            var rt = panel.rectTransform;
            rt.Anchor(new Vector2(0.5f, 1f), new Vector2(1100, 170), new Vector2(0, 200), new Vector2(0.5f, 1f));
            var stripe = UIFactory.Image(rt, color, UISprites.Rounded, "Stripe");
            stripe.rectTransform.Anchor(new Vector2(0, 0.5f), new Vector2(14, 130), new Vector2(26, 0));
            var ic = UIFactory.IconImage(rt, icon, color, 96);
            ic.rectTransform.Anchor(new Vector2(0, 0.5f), new Vector2(96, 96), new Vector2(110, 0));
            var t = UIFactory.Text(rt, title, UITheme.HeadingSize, color, TextAnchor.LowerLeft, FontStyle.Bold, "Title");
            t.rectTransform.Stretch(190, 30, 18, 86);
            var s = UIFactory.Text(rt, subtitle, UITheme.SmallSize, UITheme.Text, TextAnchor.UpperLeft, FontStyle.Normal, "Sub");
            s.rectTransform.Stretch(190, 30, 90, 12);
            float y0 = 200, y1 = -24;
            for (float a = 0; a < 1; a += Time.unscaledDeltaTime / 0.35f)
            {
                rt.anchoredPosition = new Vector2(0, Mathf.Lerp(y0, y1, 1 - (1 - a) * (1 - a)));
                yield return null;
            }
            rt.anchoredPosition = new Vector2(0, y1);
            yield return new WaitForSecondsRealtime(seconds);
            for (float a = 0; a < 1; a += Time.unscaledDeltaTime / 0.3f)
            {
                rt.anchoredPosition = new Vector2(0, Mathf.Lerp(y1, y0, a * a));
                yield return null;
            }
            Destroy(panel.gameObject);
            _bannerActive = false;
            if (_banners.Count > 0) _banners.Dequeue()();
        }

        private void Update()
        {
            _toastCooldown -= Time.unscaledDeltaTime;
            if (_toasts.Count > 0 && _toastCooldown <= 0)
            {
                var (text, kind) = _toasts.Dequeue();
                StartCoroutine(ToastRoutine(text, kind));
                _toastCooldown = 0.6f;
            }
        }

        private IEnumerator ToastRoutine(string text, ToastKind kind)
        {
            Color c; Icon icon;
            switch (kind)
            {
                case ToastKind.Success: c = UITheme.Success; icon = Icon.Check; break;
                case ToastKind.Warning: c = UITheme.Warning; icon = Icon.Lock; break;
                case ToastKind.Error: c = UITheme.Danger; icon = Icon.Close; break;
                case ToastKind.Reward: c = UITheme.Gold; icon = Icon.Coin; break;
                default: c = UITheme.Accent; icon = Icon.Sparkle; break;
            }
            if (kind == ToastKind.Error) AudioManager.Instance?.PlayUi(Sfx.Error, 0.6f);
            var toast = RentToast();
            var rt = toast.Rect;
            toast.Icon.sprite = UISprites.Get(icon);
            toast.Icon.color = c;
            toast.Label.text = text;
            toast.Group.alpha = 0;
            rt.anchoredPosition = new Vector2(0, 230);
            rt.SetAsLastSibling();
            float life = Mathf.Clamp(1.8f + text.Length * 0.03f, 2.2f, 5f);
            for (float a = 0; a < 1; a += Time.unscaledDeltaTime / 0.2f) { toast.Group.alpha = a; rt.anchoredPosition = new Vector2(0, 230 + a * 20); yield return null; }
            toast.Group.alpha = 1;
            yield return new WaitForSecondsRealtime(life);
            for (float a = 1; a > 0; a -= Time.unscaledDeltaTime / 0.3f) { toast.Group.alpha = a; yield return null; }
            ReturnToast(toast);
        }

        // Toasts are the most frequently created UI element (one per reward), so their panels are pooled.
        private sealed class ToastView
        {
            public RectTransform Rect;
            public Image Icon;
            public Text Label;
            public CanvasGroup Group;
        }

        private readonly Stack<ToastView> _toastPool = new Stack<ToastView>();

        private ToastView RentToast()
        {
            while (_toastPool.Count > 0)
            {
                var pooled = _toastPool.Pop();
                if (pooled.Rect == null) continue; // destroyed with the layer
                pooled.Rect.gameObject.SetActive(true);
                return pooled;
            }
            var panel = UIFactory.Panel(_toastLayer, new Color(0.05f, 0.06f, 0.13f, 0.92f), "Toast", false, false);
            var rt = panel.rectTransform;
            rt.Anchor(new Vector2(0.5f, 0f), new Vector2(1000, 0), new Vector2(0, 250), new Vector2(0.5f, 0f));
            var row = panel.gameObject.AddComponent<HorizontalLayoutGroup>();
            row.padding = new RectOffset(28, 32, 18, 18); row.spacing = 18; row.childAlignment = TextAnchor.MiddleLeft;
            row.childControlHeight = true; row.childControlWidth = true; row.childForceExpandWidth = false;
            panel.FitHeight();
            var view = new ToastView { Rect = rt };
            view.Icon = UIFactory.IconImage(rt, Icon.Sparkle, UITheme.Accent, 48);
            view.Icon.Layout(preferredWidth: 48, preferredHeight: 48);
            view.Label = UIFactory.Text(rt, "", UITheme.SmallSize, UITheme.Text, TextAnchor.MiddleLeft);
            view.Label.Layout(flexibleWidth: 1, preferredWidth: 860);
            view.Group = panel.gameObject.AddComponent<CanvasGroup>();
            view.Group.blocksRaycasts = false;
            return view;
        }

        private void ReturnToast(ToastView toast)
        {
            if (toast.Rect == null) return;
            toast.Rect.gameObject.SetActive(false);
            if (_toastPool.Count < 4) _toastPool.Push(toast);
            else Destroy(toast.Rect.gameObject);
        }
    }

    /// <summary>Keeps a layer inside Screen.safeArea (notches, rounded corners, nav bars).</summary>
    public sealed class SafeArea : MonoBehaviour
    {
        private Rect _applied;
        private Vector2Int _screen;

        private void Update()
        {
            var area = Screen.safeArea;
            if (area == _applied && _screen.x == Screen.width && _screen.y == Screen.height) return;
            _applied = area; _screen = new Vector2Int(Screen.width, Screen.height);
            if (Screen.width <= 0 || Screen.height <= 0) return;
            var rt = (RectTransform)transform;
            rt.anchorMin = new Vector2(area.xMin / Screen.width, area.yMin / Screen.height);
            rt.anchorMax = new Vector2(area.xMax / Screen.width, area.yMax / Screen.height);
            rt.offsetMin = rt.offsetMax = Vector2.zero;
        }
    }

    /// <summary>Small scale-in for popups.</summary>
    public sealed class PopIn : MonoBehaviour
    {
        private float _t;
        private void OnEnable() { _t = 0; Apply(); }
        private void Update() { if (_t < 1) { _t = Mathf.Min(1, _t + Time.unscaledDeltaTime / 0.18f); Apply(); } }
        private void Apply()
        {
            float s = 0.92f + 0.08f * (1 - (1 - _t) * (1 - _t));
            if (transform.childCount > 0) transform.GetChild(0).localScale = new Vector3(s, s, 1);
        }
    }
}
