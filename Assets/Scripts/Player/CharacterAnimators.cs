using UnityEngine;

namespace Knowverse.Player
{
    /// <summary>Animation driver contract so the procedural placeholder can be swapped for a Mecanim rig.</summary>
    public interface ICharacterAnimator
    {
        /// <param name="speed">horizontal speed in m/s</param>
        void Tick(float speed, bool grounded, float verticalVelocity, float dt);
        void SetTalking(bool talking);
        void Celebrate();
    }

    /// <summary>
    /// Procedural idle / walk / run / jump / fall / talk / celebrate animation for CharacterRig bones.
    /// Gait cadence follows real movement speed so feet do not slide noticeably.
    /// </summary>
    public sealed class ProceduralCharacterAnimator : MonoBehaviour, ICharacterAnimator
    {
        public CharacterRig Rig;
        public float WalkSpeed = 3.2f, RunSpeed = 6.5f;

        private float _phase, _move01, _run01, _air01, _talk01, _celebrate, _idleSeed;
        private bool _talking;
        private Vector3 _hipsRest;

        private void Start()
        {
            _idleSeed = Random.value * 10f;
            if (Rig) _hipsRest = Rig.Hips.localPosition;
        }

        public void SetTalking(bool talking) => _talking = talking;
        public void Celebrate() => _celebrate = 1.6f;

        public void Tick(float speed, bool grounded, float vy, float dt)
        {
            if (!Rig || !Rig.Hips) return;
            if (_hipsRest == Vector3.zero) _hipsRest = Rig.Hips.localPosition;
            float move = Mathf.Clamp01(speed / WalkSpeed);
            float run = Mathf.Clamp01((speed - WalkSpeed) / (RunSpeed - WalkSpeed));
            _move01 = Mathf.Lerp(_move01, move, 1f - Mathf.Exp(-dt * 10f));
            _run01 = Mathf.Lerp(_run01, run, 1f - Mathf.Exp(-dt * 8f));
            _air01 = Mathf.Lerp(_air01, grounded ? 0f : 1f, 1f - Mathf.Exp(-dt * (grounded ? 14f : 8f)));
            _talk01 = Mathf.Lerp(_talk01, _talking ? 1f : 0f, 1f - Mathf.Exp(-dt * 6f));
            _celebrate = Mathf.Max(0, _celebrate - dt);

            // Stride: ~1.3 m per step cycle when walking, ~2.4 m when running.
            float stride = Mathf.Lerp(1.3f, 2.4f, _run01);
            _phase += (speed / stride) * Mathf.PI * 2f * dt;
            if (_move01 < 0.02f) _phase = Mathf.Lerp(_phase, Mathf.Round(_phase / Mathf.PI) * Mathf.PI, dt * 4f);

            float s = Mathf.Sin(_phase), c = Mathf.Cos(_phase);
            float t = Time.time + _idleSeed;
            float legAmp = Mathf.Lerp(28f, 46f, _run01) * _move01;
            float armAmp = Mathf.Lerp(24f, 55f, _run01) * _move01;
            float breathe = Mathf.Sin(t * 1.8f) * (1 - _move01);

            // Ground pose
            float legL = s * legAmp, legR = -s * legAmp;
            float kneeL = -Mathf.Max(0, -c) * Mathf.Lerp(30f, 70f, _run01) * _move01 - 4f * (1 - _move01);
            float kneeR = -Mathf.Max(0, c) * Mathf.Lerp(30f, 70f, _run01) * _move01 - 4f * (1 - _move01);
            float armL = -s * armAmp + breathe * 2f, armR = s * armAmp - breathe * 2f;
            float elbow = Mathf.Lerp(12f, 80f, _run01) * _move01 + 10f;
            float lean = Mathf.Lerp(4f, 14f, _run01) * _move01;
            float bob = Mathf.Abs(Mathf.Sin(_phase)) * Mathf.Lerp(0.04f, 0.09f, _run01) * _move01 + breathe * 0.008f;
            float armOutL = 6f, armOutR = -6f;

            // Air pose (jump / fall)
            float rising = Mathf.Clamp01(vy / 4f), falling = Mathf.Clamp01(-vy / 6f);
            legL = Mathf.Lerp(legL, 35f * rising + 10f, _air01); legR = Mathf.Lerp(legR, -10f + 15f * falling, _air01);
            kneeL = Mathf.Lerp(kneeL, -70f, _air01); kneeR = Mathf.Lerp(kneeR, -25f - 30f * falling, _air01);
            armL = Mathf.Lerp(armL, -40f - 60f * falling, _air01); armR = Mathf.Lerp(armR, -40f - 60f * falling, _air01);
            armOutL = Mathf.Lerp(armOutL, 35f, _air01); armOutR = Mathf.Lerp(armOutR, -35f, _air01);

            // Talk gestures
            if (_talk01 > 0.01f)
            {
                armR = Mathf.Lerp(armR, 35f + Mathf.Sin(t * 3.1f) * 18f, _talk01);
                elbow = Mathf.Lerp(elbow, 55f + Mathf.Sin(t * 2.3f) * 15f, _talk01);
            }

            // Celebration: arms up and a little hop
            float cel = Mathf.Clamp01(_celebrate) * (_celebrate > 0 ? 1 : 0);
            if (cel > 0)
            {
                float hop = Mathf.Abs(Mathf.Sin(t * 9f)) * 0.12f;
                armL = Mathf.Lerp(armL, 160f, cel); armR = Mathf.Lerp(armR, 160f, cel);
                armOutL = Mathf.Lerp(armOutL, 20f, cel); armOutR = Mathf.Lerp(armOutR, -20f, cel);
                bob += hop * cel;
            }

            Rig.Hips.localPosition = _hipsRest + new Vector3(0, bob - 0.05f * _air01 * falling, 0);
            Rig.Hips.localRotation = Quaternion.Euler(0, s * 6f * _move01, 0);
            Rig.Torso.localRotation = Quaternion.Euler(-lean - breathe * 1.5f, -s * 8f * _move01, 0);   // -X leans forward (model faces -Z)
            Rig.Head.localRotation = Quaternion.Euler(lean * 0.6f + Mathf.Sin(t * 0.7f) * 3f * (1 - _move01),
                Mathf.Sin(t * 0.43f) * 12f * (1 - _move01) * (1 - _talk01), 0);
            Rig.LegL.localRotation = Quaternion.Euler(legL, 0, 0);
            Rig.LegR.localRotation = Quaternion.Euler(legR, 0, 0);
            Rig.ShinL.localRotation = Quaternion.Euler(kneeL, 0, 0);
            Rig.ShinR.localRotation = Quaternion.Euler(kneeR, 0, 0);
            Rig.ArmL.localRotation = Quaternion.Euler(armL, 0, -armOutL);
            Rig.ArmR.localRotation = Quaternion.Euler(armR, 0, -armOutR);
            Rig.ForearmL.localRotation = Quaternion.Euler(elbow * (_talk01 > 0.5f ? 0.4f : 1f), 0, 0);
            Rig.ForearmR.localRotation = Quaternion.Euler(elbow, 0, 0);
            float capeSwing = 8f + _move01 * Mathf.Lerp(18f, 45f, _run01) + _air01 * 30f + Mathf.Sin(t * 2.2f) * 3f;
            Rig.Cape.localRotation = Quaternion.Euler(-capeSwing, 0, 0);
        }
    }

    /// <summary>
    /// Optional adapter for a Blender/Mixamo rigged model with an Animator Controller exposing
    /// float "Speed", bool "Grounded", float "VerticalSpeed", bool "Talking" and trigger "Celebrate".
    /// </summary>
    public sealed class MecanimCharacterAnimator : MonoBehaviour, ICharacterAnimator
    {
        public Animator Animator;
        private static readonly int SpeedId = Animator.StringToHash("Speed");
        private static readonly int GroundedId = Animator.StringToHash("Grounded");
        private static readonly int VerticalId = Animator.StringToHash("VerticalSpeed");
        private static readonly int TalkingId = Animator.StringToHash("Talking");
        private static readonly int CelebrateId = Animator.StringToHash("Celebrate");

        public void Tick(float speed, bool grounded, float vy, float dt)
        {
            if (!Animator) return;
            Animator.SetFloat(SpeedId, speed, 0.1f, dt);
            Animator.SetBool(GroundedId, grounded);
            Animator.SetFloat(VerticalId, vy);
        }

        public void SetTalking(bool talking) { if (Animator) Animator.SetBool(TalkingId, talking); }
        public void Celebrate() { if (Animator) Animator.SetTrigger(CelebrateId); }
    }
}
