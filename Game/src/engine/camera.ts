// Third-person camera: orbit with smoothing, collision against terrain and buildings, and scripted shots
// (menu orbit, dialogue framing, unlock reveal) that blend in and out.
import * as THREE from "three";

export type Occluder = (from: THREE.Vector3, to: THREE.Vector3) => number; // 0..1: how far the camera may go

const damp = (current: number, target: number, lambda: number, dt: number) => current + (target - current) * (1 - Math.exp(-lambda * dt));
const dampAngle = (current: number, target: number, lambda: number, dt: number) => {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return current + d * (1 - Math.exp(-lambda * dt));
};

export interface Shot { position: THREE.Vector3; lookAt: THREE.Vector3 }

export class CameraRig {
  yaw = 0;                // radians; camera offset is (sin yaw, cos yaw): yaw 0 = behind a player facing -Z
  pitch = 0.32;
  distance = 7;
  targetDistance = 7;
  readonly minDistance = 3;
  readonly maxDistance = 13;
  sensitivity = 1;
  invertY = false;

  private focus = new THREE.Vector3();
  private shot: Shot | null = null;
  private shotBlend = 0;
  private readonly desired = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private autoYawTimer = 0;

  constructor(readonly camera: THREE.PerspectiveCamera, private readonly occlude: Occluder) {}

  /** Snap behind a position (spawn, teleport). */
  snap(target: THREE.Vector3, yaw = this.yaw) {
    this.yaw = yaw;
    this.focus.copy(target);
    this.distance = this.targetDistance;
    if (!this.shot) this.shotBlend = 0;
    this.computeFollow(target);
    this.camera.position.copy(this.desired);
    this.camera.lookAt(this.look);
  }

  setShot(shot: Shot | null) { this.shot = shot; }
  get inShot() { return this.shot !== null || this.shotBlend > 0.01; }

  private computeFollow(target: THREE.Vector3) {
    const cp = Math.cos(this.pitch);
    this.look.set(target.x, target.y + 1.45, target.z);
    this.desired.set(
      this.look.x + Math.sin(this.yaw) * cp * this.distance,
      this.look.y + Math.sin(this.pitch) * this.distance,
      this.look.z + Math.cos(this.yaw) * cp * this.distance,
    );
    const t = this.occlude(this.look, this.desired);
    if (t < 1) this.desired.lerpVectors(this.look, this.desired, Math.max(0.12, t));
  }

  /**
   * @param look  pixel deltas from the input this frame
   * @param zoom  wheel / pinch delta
   * @param moving whether the player is moving (enables gentle auto-follow behind the player)
   * @param heading the player's facing (radians), used for auto-follow on touch screens
   */
  update(dt: number, target: THREE.Vector3, look: [number, number], zoom: number, moving: boolean, heading: number, autoFollow: boolean) {
    const s = 0.0042 * this.sensitivity;
    this.yaw -= look[0] * s;
    this.pitch += look[1] * s * (this.invertY ? -1 : 1);
    this.pitch = Math.max(-0.15, Math.min(1.2, this.pitch));
    this.targetDistance = Math.max(this.minDistance, Math.min(this.maxDistance, this.targetDistance + zoom));
    this.distance = damp(this.distance, this.targetDistance, 8, dt);

    // On touch screens, swing slowly behind the player while they run and leave the camera alone.
    if (look[0] !== 0 || look[1] !== 0) this.autoYawTimer = 1.6;
    this.autoYawTimer = Math.max(0, this.autoYawTimer - dt);
    if (autoFollow && moving && this.autoYawTimer === 0) this.yaw = dampAngle(this.yaw, heading + Math.PI, 0.9, dt);

    this.focus.x = damp(this.focus.x, target.x, 14, dt);
    this.focus.z = damp(this.focus.z, target.z, 14, dt);
    this.focus.y = damp(this.focus.y, target.y, 9, dt);
    this.computeFollow(this.focus);

    this.shotBlend = damp(this.shotBlend, this.shot ? 1 : 0, 3.2, dt);
    if (this.shot) { this.lastShot.position.copy(this.shot.position); this.lastShot.lookAt.copy(this.shot.lookAt); }
    if (this.shotBlend > 0.001) {
      const k = this.shotBlend * this.shotBlend * (3 - 2 * this.shotBlend);
      this.desired.lerp(this.lastShot.position, k);
      this.look.lerp(this.tmp.copy(this.lastShot.lookAt), k);
    }
    this.camera.position.copy(this.desired);
    this.camera.lookAt(this.look);
  }
  private readonly lastShot: Shot = { position: new THREE.Vector3(), lookAt: new THREE.Vector3() };

  /** Free orbit around a point (main menu / hero select backdrop). */
  orbit(dt: number, center: THREE.Vector3, radius: number, height: number, speed: number) {
    this.yaw += speed * dt;
    this.camera.position.set(center.x + Math.sin(this.yaw) * radius, center.y + height, center.z + Math.cos(this.yaw) * radius);
    this.camera.lookAt(center);
  }
}
