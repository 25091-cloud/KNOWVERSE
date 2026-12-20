using Knowverse.Player;
using Knowverse.Settings;
using Knowverse.World;
using UnityEngine;
#if KNOWVERSE_CINEMACHINE3
using Unity.Cinemachine;
using Unity.Cinemachine.TargetTracking;
#endif

namespace Knowverse.Cameras
{
    public enum CameraMode { Menu, Gameplay, Dialogue, Preview }

    /// <summary>
    /// Owns the main camera and its shots: gameplay orbit (touch-drag / mouse / stick), dialogue framing,
    /// menu fly-around and character preview. Uses Cinemachine 3 when installed (smooth blends, de-occlusion),
    /// otherwise a built-in orbit camera with sphere-cast collision.
    /// </summary>
    [DefaultExecutionOrder(-50)]
    public sealed class CameraDirector : MonoBehaviour
    {
        public Camera Camera { get; private set; }
        public CameraMode Mode { get; private set; } = CameraMode.Menu;

        private Transform _target;
        private float _yaw, _pitch = 18f, _distance = 6f;
        private const float MinPitch = -15f, MaxPitch = 65f, MinDistance = 3f, MaxDistance = 9f;
        private const float TargetHeight = 1.45f;
        private Vector3 _menuCenter = new Vector3(0, 3f, 0);
        private Vector3 _shotPosition;
        private Quaternion _shotRotation;

#if KNOWVERSE_CINEMACHINE3
        private CinemachineBrain _brain;
        private CinemachineCamera _gameplayCam, _shotCam, _menuCam;
        private CinemachineOrbitalFollow _orbit;
#else
        private Vector3 _smoothedPos;
        private Quaternion _smoothedRot;
        private float _blend = 1f, _colDistance;
#endif

        public static CameraDirector Create(Transform parent)
        {
            var go = new GameObject("Main Camera") { tag = "MainCamera" };
            go.transform.SetParent(parent, false);
            var cam = go.AddComponent<Camera>();
            cam.nearClipPlane = 0.2f; cam.farClipPlane = 300f; cam.fieldOfView = 55f;
            go.AddComponent<AudioListener>();
            var director = go.AddComponent<CameraDirector>();
            director.Camera = cam;
            director.Init();
            return director;
        }

        private void Init()
        {
            EnvironmentController.ConfigureCamera(Camera);
            ApplyQuality();
            QualityManager.Changed += ApplyQuality;
#if KNOWVERSE_CINEMACHINE3
            _brain = gameObject.AddComponent<CinemachineBrain>();
            _brain.DefaultBlend = new CinemachineBlendDefinition(CinemachineBlendDefinition.Styles.EaseInOut, 0.9f);
            _brain.UpdateMethod = CinemachineBrain.UpdateMethods.LateUpdate;

            _gameplayCam = NewVcam("CM Gameplay");
            _orbit = _gameplayCam.gameObject.AddComponent<CinemachineOrbitalFollow>();
            _orbit.OrbitStyle = CinemachineOrbitalFollow.OrbitStyles.Sphere;
            _orbit.Radius = _distance;
            _orbit.TargetOffset = new Vector3(0, TargetHeight, 0);
            var tracker = _orbit.TrackerSettings;
            tracker.BindingMode = BindingMode.WorldSpace;
            tracker.PositionDamping = new Vector3(0.15f, 0.25f, 0.15f);
            _orbit.TrackerSettings = tracker;
            _orbit.HorizontalAxis.Wrap = true;
            _orbit.HorizontalAxis.Range = new Vector2(-180f, 180f);
            _orbit.VerticalAxis.Range = new Vector2(MinPitch, MaxPitch);
            _orbit.VerticalAxis.Wrap = false;
            _orbit.VerticalAxis.Value = _pitch;
            var composer = _gameplayCam.gameObject.AddComponent<CinemachineRotationComposer>();
            composer.TargetOffset = new Vector3(0, TargetHeight, 0);
            var deocc = _gameplayCam.gameObject.AddComponent<CinemachineDeoccluder>();
            deocc.CollideAgainst = Layers.CameraObstacles;
            deocc.IgnoreTag = "Player";
            deocc.TransparentLayers = 0;
            var avoid = deocc.AvoidObstacles;
            avoid.Enabled = true;
            avoid.DistanceLimit = 0f;
            avoid.MinimumOcclusionTime = 0f;
            avoid.CameraRadius = 0.25f;
            avoid.Strategy = CinemachineDeoccluder.ObstacleAvoidance.ResolutionStrategy.PullCameraForward;
            avoid.SmoothingTime = 0.2f;
            avoid.Damping = 0.3f;
            avoid.DampingWhenOccluded = 0.05f;
            deocc.AvoidObstacles = avoid;

            _shotCam = NewVcam("CM Shot");
            _menuCam = NewVcam("CM Menu");
            SetPriorities();
#else
            _smoothedPos = transform.position; _smoothedRot = transform.rotation;
#endif
        }

#if KNOWVERSE_CINEMACHINE3
        private CinemachineCamera NewVcam(string name)
        {
            var go = new GameObject(name);
            go.transform.SetParent(transform.parent, false);
            var vcam = go.AddComponent<CinemachineCamera>();
            var lens = vcam.Lens;
            lens.FieldOfView = 55f; lens.NearClipPlane = 0.2f; lens.FarClipPlane = QualityManager.FarClip;
            vcam.Lens = lens;
            return vcam;
        }

        private void SetPriorities()
        {
            _gameplayCam.Priority = Mode == CameraMode.Gameplay ? 20 : 0;
            _shotCam.Priority = Mode == CameraMode.Dialogue || Mode == CameraMode.Preview ? 20 : 0;
            _menuCam.Priority = Mode == CameraMode.Menu ? 20 : 0;
        }
#endif

        private void OnDestroy() => QualityManager.Changed -= ApplyQuality;

        private void ApplyQuality()
        {
            Camera.farClipPlane = QualityManager.FarClip;
            var d = new float[32];
            d[Layers.Medium] = QualityManager.MediumCull;
            d[Layers.Detail] = QualityManager.DetailCull;
            Camera.layerCullDistances = d;
            Camera.layerCullSpherical = true;
            Camera.cullingMask = ~(1 << Layers.Preview) | (Mode == CameraMode.Preview ? 1 << Layers.Preview : 0);
            UrpBridge.ConfigureCamera(Camera, QualityManager.Shadows);
#if KNOWVERSE_CINEMACHINE3
            foreach (var v in new[] { _gameplayCam, _shotCam, _menuCam })
            {
                if (v == null) continue;
                var lens = v.Lens; lens.FarClipPlane = QualityManager.FarClip; v.Lens = lens;
            }
#endif
        }

        public void SetTarget(Transform target)
        {
            _target = target;
            if (target) _yaw = target.eulerAngles.y;
#if KNOWVERSE_CINEMACHINE3
            _gameplayCam.Target.TrackingTarget = target;
            _gameplayCam.Target.LookAtTarget = target;
            _orbit.HorizontalAxis.Value = _yaw;
#endif
        }

        /// <summary>Snap behind the player (e.g. after teleporting or closing a dialogue).</summary>
        public void ResetBehindTarget()
        {
            if (!_target) return;
            _yaw = _target.eulerAngles.y; _pitch = 18f;
#if KNOWVERSE_CINEMACHINE3
            _orbit.HorizontalAxis.Value = Mathf.DeltaAngle(0, _yaw);
            _orbit.VerticalAxis.Value = _pitch;
#endif
        }

        public void ShowGameplay()
        {
            Mode = CameraMode.Gameplay;
            Apply();
        }

        public void ShowMenu(Vector3 center)
        {
            _menuCenter = center;
            Mode = CameraMode.Menu;
            Apply();
        }

        /// <summary>Two-shot over the player's shoulder looking at the speaker.</summary>
        public void ShowDialogue(Transform speaker, Transform listener)
        {
            Vector3 a = speaker.position + Vector3.up * 1.55f, b = listener.position + Vector3.up * 1.5f;
            Vector3 dir = a - b; dir.y = 0;
            if (dir.sqrMagnitude < 0.01f) dir = speaker.forward;
            dir.Normalize();
            Vector3 side = Vector3.Cross(Vector3.up, dir);
            Vector3 pos = b - dir * 2.4f + side * 1.1f + Vector3.up * 0.35f;
            Vector3 look = Vector3.Lerp(a, b, 0.25f) + Vector3.up * 0.05f;
            SetShot(pos, Quaternion.LookRotation(look - pos), CameraMode.Dialogue);
        }

        /// <summary>Front view of a character standing at <paramref name="subject"/>.</summary>
        public void ShowPreview(Transform subject)
        {
            Vector3 front = subject.forward;
            // Offset along the subject's right so the hero stands right of center (menus sit on the left).
            Vector3 pos = subject.position + front * 3.6f + Vector3.up * 1.35f + subject.right * 0.9f;
            Vector3 look = subject.position + Vector3.up * 1.0f + subject.right * 0.9f;
            SetShot(pos, Quaternion.LookRotation(look - pos), CameraMode.Preview);
        }

        private void SetShot(Vector3 pos, Quaternion rot, CameraMode mode)
        {
            _shotPosition = pos; _shotRotation = rot;
            Mode = mode;
#if KNOWVERSE_CINEMACHINE3
            _shotCam.transform.SetPositionAndRotation(pos, rot);
#endif
            Apply();
        }

        private void Apply()
        {
            ApplyQuality();
#if KNOWVERSE_CINEMACHINE3
            SetPriorities();
#else
            _blend = 0f;
#endif
        }

        private void LateUpdate()
        {
            float dt = Time.unscaledDeltaTime;
            var input = PlayerInputHub.Instance;
            if (Mode == CameraMode.Gameplay && input != null && Game.Instance != null && Game.Instance.State == GameState.Playing)
            {
                _yaw += input.Look.x;
                _pitch = Mathf.Clamp(_pitch - input.Look.y, MinPitch, MaxPitch);
                _distance = Mathf.Clamp(_distance - input.Zoom * 2f, MinDistance, MaxDistance);
            }

            // Menu fly-around
            float t = Time.unscaledTime * 0.05f;
            Vector3 menuPos = _menuCenter + new Vector3(Mathf.Cos(t) * 26f, 9f + Mathf.Sin(t * 1.7f) * 1.5f, Mathf.Sin(t) * 26f);
            Quaternion menuRot = Quaternion.LookRotation(_menuCenter + Vector3.up * 2f - menuPos);

#if KNOWVERSE_CINEMACHINE3
            _orbit.HorizontalAxis.Value = Mathf.DeltaAngle(0, _yaw);
            _orbit.VerticalAxis.Value = _pitch;
            _orbit.Radius = _distance;
            _menuCam.transform.SetPositionAndRotation(menuPos, menuRot);
#else
            Vector3 desiredPos; Quaternion desiredRot;
            switch (Mode)
            {
                case CameraMode.Gameplay when _target != null:
                {
                    var pivot = _target.position + Vector3.up * TargetHeight;
                    var rot = Quaternion.Euler(_pitch, _yaw, 0);
                    float dist = _distance;
                    if (Physics.SphereCast(pivot, 0.25f, rot * Vector3.back, out var hit, _distance, Layers.CameraObstacles, QueryTriggerInteraction.Ignore))
                        dist = Mathf.Max(0.6f, hit.distance - 0.1f);
                    _colDistance = dist < _colDistance ? dist : Mathf.Lerp(_colDistance, dist, 1f - Mathf.Exp(-dt * 4f));
                    desiredRot = rot;
                    desiredPos = pivot + rot * Vector3.back * _colDistance;
                    break;
                }
                case CameraMode.Dialogue:
                case CameraMode.Preview:
                    desiredPos = _shotPosition; desiredRot = _shotRotation; break;
                default:
                    desiredPos = menuPos; desiredRot = menuRot; break;
            }
            if (_blend < 1f)
            {
                _blend = Mathf.Min(1f, _blend + dt / 0.9f);
                float e = _blend * _blend * (3 - 2 * _blend);
                _smoothedPos = Vector3.Lerp(_smoothedPos, desiredPos, e);
                _smoothedRot = Quaternion.Slerp(_smoothedRot, desiredRot, e);
            }
            else
            {
                _smoothedPos = Mode == CameraMode.Gameplay ? Vector3.Lerp(_smoothedPos, desiredPos, 1f - Mathf.Exp(-dt * 18f)) : desiredPos;
                _smoothedRot = Mode == CameraMode.Gameplay ? Quaternion.Slerp(_smoothedRot, desiredRot, 1f - Mathf.Exp(-dt * 22f)) : desiredRot;
            }
            transform.SetPositionAndRotation(_smoothedPos, _smoothedRot);
#endif
        }
    }
}
