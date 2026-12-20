using System;
using Knowverse.Core.World;
using Knowverse.Player;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;

namespace Knowverse.UI
{
    /// <summary>
    /// Floating virtual joystick (bottom-left). Touching anywhere in its zone re-centers the stick under the finger,
    /// which is far more comfortable on phones than a fixed stick.
    /// </summary>
    public sealed class VirtualJoystick : MonoBehaviour, IPointerDownHandler, IDragHandler, IPointerUpHandler
    {
        private RectTransform _zone, _base, _knob;
        private Vector2 _home;
        private int _pointer = -1;
        public float Radius = 110f;

        public static VirtualJoystick Create(Transform parent)
        {
            var zone = UIFactory.Image(parent, new Color(1, 1, 1, 0.001f), null, "JoystickZone", true);
            zone.rectTransform.anchorMin = new Vector2(0, 0); zone.rectTransform.anchorMax = new Vector2(0.38f, 0.62f);
            zone.rectTransform.offsetMin = Vector2.zero; zone.rectTransform.offsetMax = Vector2.zero;
            var j = zone.gameObject.AddComponent<VirtualJoystick>();
            j._zone = zone.rectTransform;
            var b = UIFactory.Image(zone.transform, new Color(1, 1, 1, 0.16f), UISprites.Circle, "Base");
            b.rectTransform.Anchor(Vector2.zero, new Vector2(260, 260), new Vector2(230, 210), new Vector2(0.5f, 0.5f));
            var ring = UIFactory.Image(b.transform, new Color(1, 1, 1, 0.35f), UISprites.Ring, "Ring");
            ring.rectTransform.Stretch();
            var k = UIFactory.Image(b.transform, new Color(1, 1, 1, 0.8f), UISprites.Circle, "Knob");
            k.rectTransform.Anchor(new Vector2(0.5f, 0.5f), new Vector2(110, 110), Vector2.zero);
            j._base = b.rectTransform; j._knob = k.rectTransform; j._home = b.rectTransform.anchoredPosition;
            return j;
        }

        public void OnPointerDown(PointerEventData e)
        {
            if (_pointer != -1) return;
            _pointer = e.pointerId;
            RectTransformUtility.ScreenPointToLocalPointInRectangle(_zone, e.position, e.pressEventCamera, out var local);
            var zoneRect = _zone.rect;
            _base.anchoredPosition = local - zoneRect.min;
            OnDrag(e);
        }

        public void OnDrag(PointerEventData e)
        {
            if (e.pointerId != _pointer) return;
            RectTransformUtility.ScreenPointToLocalPointInRectangle(_base, e.position, e.pressEventCamera, out var local);
            var v = Vector2.ClampMagnitude(local, Radius);
            _knob.anchoredPosition = v;
            var input = v / Radius;
            // Small dead zone, then remap so slight pushes still walk.
            float m = input.magnitude;
            input = m < 0.12f ? Vector2.zero : input.normalized * Mathf.InverseLerp(0.12f, 1f, m);
            if (PlayerInputHub.Instance) PlayerInputHub.Instance.VirtualMove = input;
        }

        public void OnPointerUp(PointerEventData e)
        {
            if (e.pointerId != _pointer) return;
            Release();
        }

        private void OnDisable() => Release();

        private void Release()
        {
            _pointer = -1;
            if (_knob) _knob.anchoredPosition = Vector2.zero;
            if (_base) _base.anchoredPosition = _home;
            if (PlayerInputHub.Instance) PlayerInputHub.Instance.VirtualMove = Vector2.zero;
        }
    }

    /// <summary>Drag anywhere not covered by other controls to orbit the camera; pinch to zoom.</summary>
    public sealed class TouchLookArea : MonoBehaviour, IPointerDownHandler, IDragHandler, IPointerUpHandler
    {
        private int _a = -1, _b = -1;
        private Vector2 _posA, _posB;

        public void OnPointerDown(PointerEventData e)
        {
            if (_a == -1) { _a = e.pointerId; _posA = e.position; }
            else if (_b == -1) { _b = e.pointerId; _posB = e.position; }
        }

        public void OnDrag(PointerEventData e)
        {
            var hub = PlayerInputHub.Instance;
            if (hub == null) return;
            if (e.pointerId == _a && _b == -1) hub.AddLookPixels(e.delta);
            if (_a != -1 && _b != -1 && (e.pointerId == _a || e.pointerId == _b))
            {
                float before = Vector2.Distance(_posA, _posB);
                if (e.pointerId == _a) _posA = e.position; else _posB = e.position;
                float after = Vector2.Distance(_posA, _posB);
                hub.AddZoom((after - before) / Mathf.Max(400f, Screen.height) * 3f);
            }
            else if (e.pointerId == _a) _posA = e.position;
        }

        public void OnPointerUp(PointerEventData e)
        {
            if (e.pointerId == _a) { _a = _b; _posA = _posB; _b = -1; }
            else if (e.pointerId == _b) _b = -1;
        }

        private void OnDisable() { _a = _b = -1; }
    }

    /// <summary>Round on-screen button that fires on touch-down (no waiting for release, important for jumping).</summary>
    public sealed class ActionButton : MonoBehaviour, IPointerDownHandler, IPointerUpHandler
    {
        public Action OnPress;
        public Action<bool> OnHold;
        private Image _bg;
        private Color _color;

        public static ActionButton Create(Transform parent, Icon icon, float size, Color color, string name)
        {
            var bg = UIFactory.Image(parent, color, UISprites.Circle, name, true);
            bg.rectTransform.sizeDelta = new Vector2(size, size);
            var ring = UIFactory.Image(bg.transform, new Color(1, 1, 1, 0.45f), UISprites.Ring, "Ring");
            ring.rectTransform.Stretch();
            var ic = UIFactory.IconImage(bg.transform, icon, Color.white, size * 0.5f);
            ic.rectTransform.Anchor(new Vector2(0.5f, 0.5f), new Vector2(size * 0.5f, size * 0.5f), Vector2.zero);
            var b = bg.gameObject.AddComponent<ActionButton>();
            b._bg = bg; b._color = color;
            return b;
        }

        public void OnPointerDown(PointerEventData e)
        {
            OnPress?.Invoke();
            OnHold?.Invoke(true);
            _bg.color = _color * 1.25f;
            transform.localScale = Vector3.one * 0.92f;
        }

        public void OnPointerUp(PointerEventData e)
        {
            OnHold?.Invoke(false);
            _bg.color = _color;
            transform.localScale = Vector3.one;
        }

        public void SetColor(Color c) { _color = c; if (_bg) _bg.color = c; }
    }

    /// <summary>
    /// Circular minimap: a texture rendered once from the terrain colors, scrolled/rotated around the player,
    /// with markers for the objective and NPCs. No extra camera, so it costs almost nothing on mobile.
    /// </summary>
    public sealed class Minimap : MonoBehaviour
    {
        private RawImage _map;
        private RectTransform _mapRect, _arrow, _objective;
        private RectTransform[] _npcDots = new RectTransform[0];
        private static Texture2D _texture;
        public float ViewMeters = 90f;
        private float _size;

        public static Texture2D MapTexture(WorldModel model)
        {
            if (_texture != null) return _texture;
            const int res = 256;
            _texture = new Texture2D(res, res, TextureFormat.RGB24, false) { wrapMode = TextureWrapMode.Clamp, filterMode = FilterMode.Bilinear, name = "KV_Map" };
            var px = new Color32[res * res];
            for (int y = 0; y < res; y++)
                for (int x = 0; x < res; x++)
                {
                    float wx = -WorldLayout.HalfSize + (x + 0.5f) / res * WorldLayout.HalfSize * 2f;
                    float wz = -WorldLayout.HalfSize + (y + 0.5f) / res * WorldLayout.HalfSize * 2f;
                    float h = model.Terrain.SurfaceHeight(wx, wz);
                    float slope = model.Terrain.Slope(wx, wz);
                    var c = model.Terrain.ColorAt(wx, wz, h, slope);
                    Color col = new Color(c.R, c.G, c.B);
                    if (h < WorldLayout.WaterLevel) col = new Color(0.32f, 0.66f, 0.88f);
                    if (WorldLayout.DistanceToRoads(wx, wz) < 2.4f) col = Color.Lerp(col, new Color(0.86f, 0.76f, 0.55f), 0.8f);
                    col *= 0.82f + Mathf.Clamp01(h / 30f) * 0.3f;
                    px[y * res + x] = col;
                }
            _texture.SetPixels32(px);
            _texture.Apply(false, true);
            return _texture;
        }

        public static Minimap Create(Transform parent, WorldModel model, float size)
        {
            var frame = UIFactory.Image(parent, new Color(0.05f, 0.06f, 0.14f, 0.85f), UISprites.Circle, "Minimap");
            frame.rectTransform.sizeDelta = new Vector2(size, size);
            var maskGo = UIFactory.Image(frame.transform, Color.white, UISprites.Circle, "Mask");
            maskGo.rectTransform.Stretch(8, 8, 8, 8);
            maskGo.gameObject.AddComponent<Mask>().showMaskGraphic = false;
            var m = frame.gameObject.AddComponent<Minimap>();
            m._size = size - 16;
            var rawRt = UIFactory.Rect("Map", maskGo.transform);
            m._map = rawRt.gameObject.AddComponent<RawImage>();
            m._map.texture = MapTexture(model);
            m._map.raycastTarget = false;
            m._mapRect = rawRt;
            m._mapRect.anchorMin = m._mapRect.anchorMax = new Vector2(0.5f, 0.5f);
            float worldPx = m._size * (WorldLayout.HalfSize * 2f / m.ViewMeters);
            m._mapRect.sizeDelta = new Vector2(worldPx, worldPx);
            var ring = UIFactory.Image(frame.transform, new Color(1f, 0.85f, 0.45f, 0.9f), UISprites.Ring, "Ring");
            ring.rectTransform.Stretch();
            m._objective = UIFactory.IconImage(maskGo.transform, Icon.Star, UITheme.Gold, 34, "Objective").rectTransform;
            m._arrow = UIFactory.IconImage(frame.transform, Icon.Play, Color.white, 34, "Player").rectTransform;
            m._arrow.anchorMin = m._arrow.anchorMax = new Vector2(0.5f, 0.5f);
            m._arrow.anchoredPosition = Vector2.zero;
            m._arrow.localRotation = Quaternion.Euler(0, 0, 90);
            return m;
        }

        private void LateUpdate()
        {
            var g = Game.Instance;
            if (g == null || g.Player == null || g.Cameras == null) return;
            var p = g.Player.transform.position;
            float k = _mapRect.sizeDelta.x / (WorldLayout.HalfSize * 2f);
            // Map rotates with the camera so "up" on the minimap is where the camera looks.
            float camYaw = g.Cameras.transform.eulerAngles.y;
            _mapRect.pivot = new Vector2((p.x + WorldLayout.HalfSize) / (WorldLayout.HalfSize * 2f), (p.z + WorldLayout.HalfSize) / (WorldLayout.HalfSize * 2f));
            _mapRect.anchoredPosition = Vector2.zero;
            _mapRect.localRotation = Quaternion.Euler(0, 0, camYaw);
            _arrow.localRotation = Quaternion.Euler(0, 0, 90 - (g.Player.transform.eulerAngles.y - camYaw));

            var npc = g.Quests != null ? g.Quests.ObjectiveNpc(g.Progress) : null;
            if (npc != null)
            {
                var d = npc.transform.position - p;
                var v = Quaternion.Euler(0, 0, camYaw) * new Vector3(d.x * k, d.z * k, 0);
                float r = _size * 0.5f - 18f;
                if (v.magnitude > r) v = v.normalized * r;
                _objective.gameObject.SetActive(true);
                _objective.anchoredPosition = v;
            }
            else _objective.gameObject.SetActive(false);
        }
    }

    public sealed class FpsCounter : MonoBehaviour
    {
        private Text _text;
        private float _accum, _time;
        private int _frames;
        public void Init(Text t) => _text = t;

        private void Update()
        {
            _accum += Time.unscaledDeltaTime; _frames++; _time += Time.unscaledDeltaTime;
            if (_time < 0.5f) return;
            float fps = _frames / _accum;
            _text.text = $"{fps:0} FPS";
            _text.color = fps >= 50 ? UITheme.Success : fps >= 28 ? UITheme.Warning : UITheme.Danger;
            _accum = 0; _frames = 0; _time = 0;
        }
    }

    /// <summary>Reveals dialogue text progressively; tap to complete instantly.</summary>
    public sealed class Typewriter : MonoBehaviour
    {
        private Text _text;
        private string _full = "";
        private float _shown;
        public float CharsPerSecond = 55f;
        public bool Done => _shown >= _full.Length;

        public void Play(Text text, string content)
        {
            _text = text; _full = content ?? ""; _shown = 0;
            _text.text = "";
        }

        public void Complete() { _shown = _full.Length; if (_text) _text.text = _full; }

        private void Update()
        {
            if (_text == null || Done) return;
            _shown = Mathf.Min(_full.Length, _shown + Time.unscaledDeltaTime * CharsPerSecond);
            _text.text = _full.Substring(0, (int)_shown);
        }
    }
}
