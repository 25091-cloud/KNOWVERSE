// Sky dome, fog, sun + hemisphere light with a shadow box that follows the player, and drifting clouds.
import * as THREE from "three";
import { instanced, type Placement } from "../engine/assets";
import { rng } from "../core/random";

export const SUN_DIR = new THREE.Vector3(-0.55, 0.78, 0.32).normalize();
export const HORIZON = new THREE.Color("#cfe7f5");
const ZENITH = new THREE.Color("#4f9be0");

export class Sky {
  readonly dome: THREE.Mesh;
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly clouds: THREE.InstancedMesh;
  private cloudData: (Placement & { speed: number })[] = [];
  private shadowHalf = 40;
  private readonly m = new THREE.Matrix4();

  constructor(private readonly scene: THREE.Scene, viewDistance: number) {
    const geo = new THREE.SphereGeometry(1, 24, 12);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { uZenith: { value: ZENITH }, uHorizon: { value: HORIZON }, uSun: { value: SUN_DIR } },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w * 0.9999; }`,
      fragmentShader: `uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uSun; varying vec3 vDir;
        void main(){
          float h = clamp(vDir.y, -0.2, 1.0);
          vec3 col = mix(uHorizon, uZenith, pow(smoothstep(-0.02, 0.75, h), 0.8));
          float s = max(dot(normalize(vDir), uSun), 0.0);
          col += vec3(1.0, 0.85, 0.6) * (pow(s, 600.0) * 2.5 + pow(s, 12.0) * 0.18);
          col = mix(col, uHorizon * 0.95, smoothstep(0.0, -0.2, vDir.y));
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    this.dome = new THREE.Mesh(geo, mat);
    this.dome.renderOrder = -10;
    this.dome.frustumCulled = false;
    this.dome.name = "sky";
    scene.add(this.dome);

    scene.fog = new THREE.Fog(HORIZON, 70, viewDistance);
    scene.background = HORIZON;

    this.hemi = new THREE.HemisphereLight("#d6ecff", "#7d6b4a", 1.35);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight("#fff0d6", 2.4);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.04;
    scene.add(this.sun, this.sun.target);

    const r = rng(77);
    for (let i = 0; i < 16; i++) {
      const a = r() * Math.PI * 2, d = 40 + r() * 110;
      this.cloudData.push({ x: Math.cos(a) * d, y: 48 + r() * 26, z: Math.sin(a) * d, yaw: r() * 6, scale: 7 + r() * 9, speed: 0.6 + r() * 0.8 });
    }
    this.clouds = instanced("models/platformer/cloud.glb", this.cloudData, { cast: false, receive: false });
    this.clouds.frustumCulled = false;
    scene.add(this.clouds);
  }

  configure(shadows: boolean, mapSize: number, half: number, viewDistance: number) {
    this.sun.castShadow = shadows;
    this.shadowHalf = half;
    const cam = this.sun.shadow.camera;
    cam.left = -half; cam.right = half; cam.top = half; cam.bottom = -half;
    cam.near = 1; cam.far = 220;
    cam.updateProjectionMatrix();
    if (this.sun.shadow.mapSize.x !== mapSize) {
      this.sun.shadow.mapSize.set(mapSize, mapSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    (this.scene.fog as THREE.Fog).far = viewDistance * 0.98;
    (this.scene.fog as THREE.Fog).near = Math.min(70, viewDistance * 0.35);
  }

  update(dt: number, focus: THREE.Vector3, camera: THREE.Camera) {
    this.dome.position.copy(camera.position);
    this.dome.scale.setScalar((camera as THREE.PerspectiveCamera).far * 0.9);
    // Snap the shadow box to its texel grid so shadows don't shimmer while moving.
    const texel = (this.shadowHalf * 2) / this.sun.shadow.mapSize.x;
    const fx = Math.round(focus.x / texel) * texel, fz = Math.round(focus.z / texel) * texel;
    this.sun.target.position.set(fx, focus.y, fz);
    this.sun.position.set(fx + SUN_DIR.x * 100, focus.y + SUN_DIR.y * 100, fz + SUN_DIR.z * 100);
    this.cloudData.forEach((c, i) => {
      c.x += c.speed * dt;
      if (c.x > 170) c.x = -170;
      this.m.compose(new THREE.Vector3(c.x, c.y, c.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), c.yaw ?? 0), new THREE.Vector3(c.scale, (c.scale ?? 1) * 0.6, c.scale));
      this.clouds.setMatrixAt(i, this.m);
    });
    this.clouds.instanceMatrix.needsUpdate = true;
  }
}
