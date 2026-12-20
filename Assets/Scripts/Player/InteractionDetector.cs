using Knowverse.World;
using UnityEngine;

namespace Knowverse.Player
{
    /// <summary>Finds the best interactable near the player (distance + facing) and triggers it on Interact.</summary>
    public sealed class InteractionDetector : MonoBehaviour
    {
        public Interactable Current { get; private set; }
        private float _timer;
        private PlayerController _pc;

        private void Awake() => _pc = GetComponent<PlayerController>();

        private void Update()
        {
            _timer -= Time.deltaTime;
            if (_timer <= 0)
            {
                _timer = 0.1f;
                Current = FindBest();
            }
            var input = PlayerInputHub.Instance;
            if (Current != null && input != null && input.InteractPressed && _pc != null && _pc.InputEnabled)
                Use();
        }

        public void Use()
        {
            if (Current == null || !Current.CanInteract) return;
            var target = Current;
            if (_pc != null) _pc.FaceTowards(target.transform.position);
            target.Interact();
        }

        private Interactable FindBest()
        {
            Interactable best = null;
            float bestScore = float.MaxValue;
            var pos = transform.position;
            var fwd = transform.forward;
            foreach (var it in Interactable.All)
            {
                if (it == null || !it.isActiveAndEnabled || !it.CanInteract) continue;
                var d = it.transform.position - pos; d.y = 0;
                float dist = d.magnitude;
                if (dist > it.Radius || Mathf.Abs(it.transform.position.y - pos.y) > 3f) continue;
                float facing = dist > 0.01f ? Vector3.Dot(fwd, d / dist) : 1f;
                float score = dist - facing * 0.8f;
                if (score < bestScore) { bestScore = score; best = it; }
            }
            return best;
        }
    }
}
