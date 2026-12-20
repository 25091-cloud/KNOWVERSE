// Unified input: keyboard + mouse on desktop, a dynamic virtual joystick, camera drag, pinch zoom and
// on-screen buttons on touch screens. The game reads one state, whatever the device.

const MOVE_KEYS: Record<string, [number, number]> = {
  KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
};

export interface JoystickState { active: boolean; baseX: number; baseY: number; knobX: number; knobY: number }

export class Input {
  moveX = 0;
  moveY = 0;
  sprint = false;
  enabled = true;
  /** True once the player touched the screen; the HUD shows touch controls then. */
  touchMode = false;
  readonly joystick: JoystickState = { active: false, baseX: 0, baseY: 0, knobX: 0, knobY: 0 };
  readonly joystickRadius = 58;
  /** Shortcut keys for the UI (Escape, KeyM, ...). Return true to swallow the key. */
  onShortcut: ((code: string) => boolean) | null = null;
  onTouchModeChange: ((touch: boolean) => void) | null = null;

  private keys = new Set<string>();
  private lookX = 0;
  private lookY = 0;
  private zoom = 0;
  private jumpQueued = false;
  private interactQueued = false;
  private joyId = -1;
  private lookPointers = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  private mouseDrag = -1;
  private sprintButton = false;

  constructor(surface: HTMLElement) {
    window.addEventListener("keydown", (e) => this.keyDown(e));
    window.addEventListener("keyup", (e) => this.keys.delete(e.code));
    window.addEventListener("blur", () => this.reset());
    surface.addEventListener("pointerdown", (e) => this.pointerDown(e));
    window.addEventListener("pointermove", (e) => this.pointerMove(e));
    window.addEventListener("pointerup", (e) => this.pointerUp(e));
    window.addEventListener("pointercancel", (e) => this.pointerUp(e));
    surface.addEventListener("wheel", (e) => { e.preventDefault(); this.zoom += Math.sign(e.deltaY) * 0.8; }, { passive: false });
    surface.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  private setTouchMode(t: boolean) {
    if (this.touchMode === t) return;
    this.touchMode = t;
    this.onTouchModeChange?.(t);
  }

  private keyDown(e: KeyboardEvent) {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) return;
    if (this.onShortcut?.(e.code)) { e.preventDefault(); return; }
    if (!this.enabled) return;
    this.setTouchMode(false);
    if (e.code === "Space") { if (!e.repeat) this.jumpQueued = true; e.preventDefault(); }
    if ((e.code === "KeyE" || e.code === "Enter" || e.code === "KeyF") && !e.repeat) this.interactQueued = true;
    if (e.code in MOVE_KEYS || e.code.startsWith("Shift")) e.preventDefault();
    this.keys.add(e.code);
  }

  private pointerDown(e: PointerEvent) {
    if (!this.enabled) return;
    if (e.pointerType === "mouse") {
      this.setTouchMode(false);
      this.mouseDrag = e.pointerId;
      return;
    }
    this.setTouchMode(true);
    // Left 45 % of the screen: joystick appears under the thumb. Elsewhere: camera.
    if (this.joyId < 0 && e.clientX < window.innerWidth * 0.45) {
      this.joyId = e.pointerId;
      Object.assign(this.joystick, { active: true, baseX: e.clientX, baseY: e.clientY, knobX: e.clientX, knobY: e.clientY });
    } else {
      this.lookPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.lookPointers.size === 2) this.pinchDist = this.pointerSpread();
    }
  }

  private pointerSpread(): number {
    const [a, b] = [...this.lookPointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  private pointerMove(e: PointerEvent) {
    if (e.pointerId === this.mouseDrag) {
      if (e.buttons === 0) { this.mouseDrag = -1; return; }
      this.lookX += e.movementX; this.lookY += e.movementY;
      return;
    }
    if (e.pointerId === this.joyId) {
      const dx = e.clientX - this.joystick.baseX, dy = e.clientY - this.joystick.baseY;
      const d = Math.hypot(dx, dy), r = this.joystickRadius;
      // The base follows the thumb when dragged past the rim, so the stick never "sticks".
      if (d > r * 1.35) {
        this.joystick.baseX = e.clientX - (dx / d) * r * 1.35;
        this.joystick.baseY = e.clientY - (dy / d) * r * 1.35;
      }
      this.joystick.knobX = e.clientX; this.joystick.knobY = e.clientY;
      return;
    }
    const p = this.lookPointers.get(e.pointerId);
    if (!p) return;
    if (this.lookPointers.size === 1) { this.lookX += (e.clientX - p.x) * 1.4; this.lookY += (e.clientY - p.y) * 1.4; }
    p.x = e.clientX; p.y = e.clientY;
    if (this.lookPointers.size === 2) {
      const d = this.pointerSpread();
      this.zoom -= (d - this.pinchDist) * 0.03;
      this.pinchDist = d;
    }
  }

  private pointerUp(e: PointerEvent) {
    if (e.pointerId === this.mouseDrag) this.mouseDrag = -1;
    if (e.pointerId === this.joyId) { this.joyId = -1; this.joystick.active = false; }
    this.lookPointers.delete(e.pointerId);
  }

  /** On-screen buttons call these. */
  pressJump() { if (this.enabled) this.jumpQueued = true; }
  pressInteract() { if (this.enabled) this.interactQueued = true; }
  setSprintButton(on: boolean) { this.sprintButton = on; }

  /** Call once per frame before reading. */
  update() {
    let x = 0, y = 0;
    if (this.enabled) {
      for (const k of this.keys) { const v = MOVE_KEYS[k]; if (v) { x += v[0]; y += v[1]; } }
      const len = Math.hypot(x, y);
      if (len > 1) { x /= len; y /= len; }
      let sprint = this.keys.has("ShiftLeft") || this.keys.has("ShiftRight") || this.sprintButton;
      if (this.joystick.active) {
        const dx = this.joystick.knobX - this.joystick.baseX, dy = this.joystick.knobY - this.joystick.baseY;
        const d = Math.hypot(dx, dy), r = this.joystickRadius;
        const m = Math.min(1, d / r);
        const dead = 0.12;
        const mag = m < dead ? 0 : (m - dead) / (1 - dead);
        if (d > 0) { x = (dx / d) * mag; y = (-dy / d) * mag; }
        if (m > 0.95) sprint = true;
      }
      this.sprint = sprint;
    }
    this.moveX = x; this.moveY = y;
  }

  consumeLook(): [number, number] { const r: [number, number] = [this.lookX, this.lookY]; this.lookX = this.lookY = 0; return r; }
  consumeZoom(): number { const z = this.zoom; this.zoom = 0; return z; }
  consumeJump(): boolean { const j = this.jumpQueued; this.jumpQueued = false; return j; }
  consumeInteract(): boolean { const i = this.interactQueued; this.interactQueued = false; return i; }

  reset() {
    this.keys.clear();
    this.joyId = -1; this.joystick.active = false; this.mouseDrag = -1;
    this.lookPointers.clear();
    this.jumpQueued = this.interactQueued = false;
    this.lookX = this.lookY = this.zoom = 0;
    this.moveX = this.moveY = 0; this.sprint = false; this.sprintButton = false;
  }

  isDown(code: string) { return this.keys.has(code); }
}
