using UnityEngine;
#if KNOWVERSE_INPUTSYSTEM
using UnityEngine.InputSystem;
#endif

namespace Knowverse.Player
{
    /// <summary>
    /// Merges every input source into one per-frame snapshot: on-screen touch controls (joystick, look area, buttons),
    /// keyboard + mouse and gamepad. Gameplay reads only from here.
    /// </summary>
    [DefaultExecutionOrder(-200)]
    public sealed class PlayerInputHub : MonoBehaviour
    {
        public static PlayerInputHub Instance { get; private set; }

        public Vector2 Move { get; private set; }
        /// <summary>Camera rotation this frame in degrees (x = yaw, y = pitch).</summary>
        public Vector2 Look { get; private set; }
        public float Zoom { get; private set; }
        public bool JumpPressed { get; private set; }
        public bool InteractPressed { get; private set; }
        public bool SprintHeld { get; private set; }
        public bool PausePressed { get; private set; }
        public bool MapPressed { get; private set; }
        public bool BackPressed { get; private set; }

        // Written by on-screen controls.
        public Vector2 VirtualMove { get; set; }
        public bool SprintToggle { get; set; }
        private Vector2 _virtualLook;
        private float _virtualZoom;
        private bool _virtualJump, _virtualInteract;

        public float Sensitivity = 1f;
        public bool InvertY;

        public static PlayerInputHub Create(Transform parent)
        {
            var go = new GameObject("Input");
            go.transform.SetParent(parent, false);
            return Instance = go.AddComponent<PlayerInputHub>();
        }

        /// <summary>Touch drag in screen pixels; converted so a full-screen-height swipe turns ~200°.</summary>
        public void AddLookPixels(Vector2 pixels)
        {
            float k = 200f / Mathf.Max(400f, Screen.height);
            _virtualLook += pixels * k;
        }

        public void AddZoom(float delta) => _virtualZoom += delta;
        public void PressJump() => _virtualJump = true;
        public void PressInteract() => _virtualInteract = true;

        private void Update()
        {
            Vector2 move = VirtualMove, look = _virtualLook;
            bool jump = _virtualJump, interact = _virtualInteract, sprint = SprintToggle, pause = false, map = false, back = false;
            float zoom = _virtualZoom;
            _virtualLook = Vector2.zero; _virtualJump = _virtualInteract = false; _virtualZoom = 0;

#if KNOWVERSE_INPUTSYSTEM
            var kb = Keyboard.current;
            if (kb != null)
            {
                Vector2 k = Vector2.zero;
                if (kb.wKey.isPressed || kb.upArrowKey.isPressed) k.y += 1;
                if (kb.sKey.isPressed || kb.downArrowKey.isPressed) k.y -= 1;
                if (kb.dKey.isPressed || kb.rightArrowKey.isPressed) k.x += 1;
                if (kb.aKey.isPressed || kb.leftArrowKey.isPressed) k.x -= 1;
                if (k != Vector2.zero) move = k.normalized;
                jump |= kb.spaceKey.wasPressedThisFrame;
                interact |= kb.eKey.wasPressedThisFrame || kb.fKey.wasPressedThisFrame;
                sprint |= kb.leftShiftKey.isPressed;
                pause |= kb.escapeKey.wasPressedThisFrame || kb.pKey.wasPressedThisFrame;
                map |= kb.mKey.wasPressedThisFrame;
                back |= kb.escapeKey.wasPressedThisFrame;
            }
            var mouse = Mouse.current;
            if (mouse != null)
            {
                if (mouse.rightButton.isPressed) look += mouse.delta.ReadValue() * 0.12f;
                zoom += mouse.scroll.ReadValue().y * 0.01f;
            }
            var pad = Gamepad.current;
            if (pad != null)
            {
                var ls = pad.leftStick.ReadValue();
                if (ls.sqrMagnitude > 0.02f) move = Vector2.ClampMagnitude(ls, 1f);
                var rs = pad.rightStick.ReadValue();
                if (rs.sqrMagnitude > 0.02f) look += rs * 160f * Time.unscaledDeltaTime;
                jump |= pad.buttonSouth.wasPressedThisFrame;
                interact |= pad.buttonWest.wasPressedThisFrame;
                sprint |= pad.leftStickButton.isPressed || pad.rightTrigger.isPressed;
                pause |= pad.startButton.wasPressedThisFrame;
                map |= pad.selectButton.wasPressedThisFrame;
                back |= pad.buttonEast.wasPressedThisFrame;
            }
#else
            Vector2 k = new Vector2(Input.GetAxisRaw("Horizontal"), Input.GetAxisRaw("Vertical"));
            if (k.sqrMagnitude > 0.01f) move = Vector2.ClampMagnitude(k, 1f);
            jump |= Input.GetKeyDown(KeyCode.Space) || Input.GetKeyDown(KeyCode.JoystickButton0);
            interact |= Input.GetKeyDown(KeyCode.E) || Input.GetKeyDown(KeyCode.F) || Input.GetKeyDown(KeyCode.JoystickButton2);
            sprint |= Input.GetKey(KeyCode.LeftShift);
            pause |= Input.GetKeyDown(KeyCode.P) || Input.GetKeyDown(KeyCode.JoystickButton7);
            map |= Input.GetKeyDown(KeyCode.M);
            // Android back button arrives as Escape.
            back |= Input.GetKeyDown(KeyCode.Escape);
            pause |= Input.GetKeyDown(KeyCode.Escape);
            if (Input.GetMouseButton(1)) look += new Vector2(Input.GetAxisRaw("Mouse X"), Input.GetAxisRaw("Mouse Y")) * 2.5f;
            zoom += Input.mouseScrollDelta.y * 0.1f;
#endif
            look *= Sensitivity;
            if (InvertY) look.y = -look.y;
            Move = move; Look = look; Zoom = zoom;
            JumpPressed = jump; InteractPressed = interact; SprintHeld = sprint;
            PausePressed = pause; MapPressed = map; BackPressed = back;
        }

        /// <summary>Clears held virtual input (e.g. when a menu opens over the joystick).</summary>
        public void ResetVirtual()
        {
            VirtualMove = Vector2.zero; _virtualLook = Vector2.zero; _virtualJump = _virtualInteract = false;
        }
    }
}
