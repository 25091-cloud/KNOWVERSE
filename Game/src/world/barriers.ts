// Magical domes over locked regions. They only open when the region's prerequisite levels are completed
// (AdventureProgress.isRegionUnlocked) - never because the player walked up to one.
import * as THREE from "three";
import { REGIONS, type Region } from "./layout";
import { groundHeight } from "./terrain";

export class Barrier {
  readonly mesh: THREE.Mesh;
  readonly ring: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  locked = true;
  private dissolve = 0; // 0 = solid, 1 = gone

  constructor(readonly region: Region, time: THREE.IUniform) {
    this.material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
      uniforms: {
        uTime: time, uColor: { value: new THREE.Color(region.color) },
        uDissolve: { value: 0 }, uNear: { value: 0 },
      },
      vertexShader: `varying vec3 vNormal; varying vec3 vView; varying vec3 vPos;
        void main(){ vPos = position; vec4 w = modelMatrix * vec4(position,1.0); vNormal = normalize(mat3(modelMatrix) * normal);
          vView = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `uniform float uTime; uniform vec3 uColor; uniform float uDissolve; uniform float uNear;
        varying vec3 vNormal; varying vec3 vView; varying vec3 vPos;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
        void main(){
          vec3 n = normalize(vPos);
          float lon = atan(n.z, n.x), lat = asin(clamp(n.y, -1.0, 1.0));
          vec2 g = vec2(lon * 9.0, lat * 12.0);
          vec2 cell = fract(g) - 0.5;
          float hex = smoothstep(0.42, 0.5, max(abs(cell.x), abs(cell.y)));
          float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.2);
          float wave = 0.5 + 0.5 * sin(lat * 18.0 - uTime * 2.2);
          float bottom = smoothstep(0.25, 0.0, n.y);
          float a = 0.06 + hex * (0.18 + 0.25 * uNear) * (0.6 + 0.4 * wave) + rim * 0.55 + bottom * 0.35;
          float d = hash(floor(g));
          if (d < uDissolve * 1.05) discard;
          vec3 col = uColor * (1.0 + rim * 0.8 + hex * 0.6) + vec3(1.0) * hex * 0.15 * uNear;
          gl_FragColor = vec4(col, a * (1.0 - uDissolve * 0.6));
        }`,
    });
    const geo = new THREE.SphereGeometry(region.radius, 40, 18, 0, Math.PI * 2, 0, Math.PI * 0.5);
    this.mesh = new THREE.Mesh(geo, this.material);
    const y = groundHeight(region.x, region.z) - 2.5;
    this.mesh.position.set(region.x, y, region.z);
    this.mesh.scale.set(1, 0.72, 1);
    this.mesh.renderOrder = 5;
    this.mesh.name = `barrier-${region.id}`;

    const ringGeo = new THREE.TorusGeometry(region.radius, 0.18, 6, 72);
    ringGeo.rotateX(Math.PI / 2);
    this.ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: region.color, transparent: true, opacity: 0.85, fog: false }));
    this.ring.position.set(region.x, groundHeight(region.x, region.z) + 0.1, region.z);
    this.ring.renderOrder = 4;
  }

  /** Smoothly dissolves (unlock) or restores (e.g. switching adventure) the barrier. */
  setLocked(locked: boolean, instant = false) {
    this.locked = locked;
    if (instant) this.dissolve = locked ? 0 : 1;
    this.apply();
  }

  get animating() { return this.locked ? this.dissolve > 0 : this.dissolve < 1; }

  update(dt: number, playerX: number, playerZ: number) {
    const target = this.locked ? 0 : 1;
    this.dissolve += Math.sign(target - this.dissolve) * Math.min(Math.abs(target - this.dissolve), dt / 2.2);
    const d = Math.hypot(playerX - this.region.x, playerZ - this.region.z) - this.region.radius;
    this.material.uniforms.uNear.value = Math.max(0, Math.min(1, 1 - d / 10));
    this.apply();
  }

  private apply() {
    this.material.uniforms.uDissolve.value = this.dissolve;
    this.mesh.visible = this.dissolve < 0.999;
    this.ring.visible = this.mesh.visible;
    (this.ring.material as THREE.MeshBasicMaterial).opacity = 0.85 * (1 - this.dissolve);
  }
}

export function createBarriers(time: THREE.IUniform): Barrier[] {
  return REGIONS.filter((r) => r.index > 0).map((r) => new Barrier(r, time));
}
