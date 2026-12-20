using System;
using Knowverse.Audio;
using Knowverse.Core.World;
using Knowverse.World;
using UnityEngine;

namespace Knowverse.Player
{
    /// <summary>
    /// Third-person CharacterController movement: camera-relative walk/run, smooth turning, jump with coyote time
    /// and input buffering, ground snapping, footsteps, and a safety respawn.
    /// </summary>
    [RequireComponent(typeof(CharacterController))]
    public sealed class PlayerController : MonoBehaviour
    {
        public float WalkSpeed = 3.2f;
        public float RunSpeed = 6.5f;
        public float JumpHeight = 1.4f;
        public float Gravity = -22f;
        public float Acceleration = 18f;
        public float AirControl = 0.45f;
        public float TurnSpeed = 760f;
        public const float CoyoteTime = 0.12f, JumpBuffer = 0.15f;

        public CharacterRig Rig { get; private set; }
        public ICharacterAnimator Animator { get; private set; }
        public InteractionDetector Interaction { get; private set; }
        public bool InputEnabled { get; set; } = true;
        public bool Grounded { get; private set; }
        public float HorizontalSpeed { get; private set; }
        public event Action Jumped;

        private CharacterController _cc;
        private Vector3 _velocity;
        private float _vy, _coyote, _buffer, _stepDistance, _airTime;
        private Transform _cam;
        private Vector3 _safePosition;

        public static PlayerController Create(string heroId, Vector3 position, float yaw)
        {
            var go = new GameObject("Player") { layer = Layers.Player, tag = "Player" };
            go.transform.SetPositionAndRotation(position, Quaternion.Euler(0, yaw, 0));
            var cc = go.AddComponent<CharacterController>();
            cc.height = 1.8f; cc.radius = 0.32f; cc.center = new Vector3(0, 0.9f, 0);
            cc.slopeLimit = 46f; cc.stepOffset = 0.4f; cc.skinWidth = 0.05f; cc.minMoveDistance = 0f;
            var pc = go.AddComponent<PlayerController>();
            pc._cc = cc;
            pc.SetHero(heroId);
            pc.Interaction = go.AddComponent<InteractionDetector>();
            pc._safePosition = position;
            return pc;
        }

        public void SetHero(string heroId)
        {
            var look = CharacterMeshes.Hero(heroId);
            if (Rig == null)
            {
                Rig = CharacterRig.Build(look, transform, Layers.Player);
                var anim = gameObject.AddComponent<ProceduralCharacterAnimator>();
                anim.Rig = Rig; anim.WalkSpeed = WalkSpeed; anim.RunSpeed = RunSpeed;
                Animator = anim;
            }
            else Rig.Rebuild(look);
        }

        public void SetCamera(Transform cam) => _cam = cam;

        public void Teleport(Vector3 position, float yaw)
        {
            _cc.enabled = false;
            transform.SetPositionAndRotation(position, Quaternion.Euler(0, yaw, 0));
            _cc.enabled = true;
            _velocity = Vector3.zero; _vy = 0;
            _safePosition = position;
        }

        /// <summary>Turns the player to face a point (used when a conversation starts).</summary>
        public void FaceTowards(Vector3 point)
        {
            var d = point - transform.position; d.y = 0;
            if (d.sqrMagnitude > 0.01f) transform.rotation = Quaternion.LookRotation(d);
        }

        private void Update()
        {
            float dt = Mathf.Min(Time.deltaTime, 0.05f);
            var input = PlayerInputHub.Instance;
            Vector2 move = InputEnabled && input != null ? Vector2.ClampMagnitude(input.Move, 1f) : Vector2.zero;
            bool sprint = InputEnabled && input != null && input.SprintHeld;
            if (InputEnabled && input != null && input.JumpPressed) _buffer = JumpBuffer;

            // Camera-relative direction on the ground plane.
            Vector3 fwd = _cam ? _cam.forward : Vector3.forward;
            fwd.y = 0; fwd = fwd.sqrMagnitude > 0.001f ? fwd.normalized : transform.forward;
            Vector3 right = new Vector3(fwd.z, 0, -fwd.x);
            Vector3 wish = fwd * move.y + right * move.x;
            float mag = Mathf.Clamp01(wish.magnitude);
            if (mag > 0.001f) wish /= Mathf.Max(mag, 0.0001f);
            float targetSpeed = mag * (sprint ? RunSpeed : WalkSpeed);

            float control = Grounded ? 1f : AirControl;
            _velocity = Vector3.MoveTowards(_velocity, wish * targetSpeed, Acceleration * control * dt);

            if (mag > 0.05f)
            {
                var targetRot = Quaternion.LookRotation(wish);
                transform.rotation = Quaternion.RotateTowards(transform.rotation, targetRot, TurnSpeed * dt);
            }

            // Jumping with coyote time and buffered input.
            _coyote = Grounded ? CoyoteTime : _coyote - dt;
            _buffer -= dt;
            if (_buffer > 0 && _coyote > 0)
            {
                _vy = Mathf.Sqrt(2f * -Gravity * JumpHeight);
                _buffer = 0; _coyote = 0;
                Grounded = false;
                Jumped?.Invoke();
                AudioManager.Instance?.PlayAt(Sfx.Jump, transform.position, 0.5f);
            }

            _vy += Gravity * dt;
            if (Grounded && _vy < 0) _vy = -3f;
            var flags = _cc.Move((_velocity + Vector3.up * _vy) * dt);
            bool wasGrounded = Grounded;
            Grounded = (flags & CollisionFlags.Below) != 0 || _cc.isGrounded;
            if ((flags & CollisionFlags.Above) != 0 && _vy > 0) _vy = 0;

            if (!Grounded) _airTime += dt;
            else
            {
                if (!wasGrounded && _airTime > 0.25f) AudioManager.Instance?.PlayAt(Sfx.Land, transform.position, Mathf.Clamp01(_airTime));
                _airTime = 0;
                if (_vy < 0) _vy = -3f;
            }

            var planar = _cc.velocity; planar.y = 0;
            HorizontalSpeed = planar.magnitude;
            Animator?.Tick(HorizontalSpeed, Grounded, _vy, dt);

            // Footsteps
            if (Grounded && HorizontalSpeed > 0.5f)
            {
                _stepDistance += HorizontalSpeed * dt;
                float stride = HorizontalSpeed > WalkSpeed + 0.5f ? 1.2f : 0.65f;
                if (_stepDistance > stride)
                {
                    _stepDistance = 0;
                    AudioManager.Instance?.PlayAt(Sfx.Footstep, transform.position, 0.35f, UnityEngine.Random.Range(0.9f, 1.1f));
                }
            }

            // Remember safe ground; recover if the player ever falls out of the world.
            if (Grounded && Time.frameCount % 30 == 0) _safePosition = transform.position;
            if (transform.position.y < -25f) Teleport(_safePosition + Vector3.up * 1f, transform.eulerAngles.y);
        }
    }
}
