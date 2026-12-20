// WebGL renderer, scene, camera and the per-tier render settings.
import * as THREE from "three";
import { detectTier, FrameGovernor, QUALITY, type QualityProfile, type QualityTier } from "./quality";

export class Renderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  tier: QualityTier;
  profile: QualityProfile;
  readonly governor = new FrameGovernor();
  private listeners: ((p: QualityProfile) => void)[] = [];

  constructor(readonly canvas: HTMLCanvasElement, requested: "auto" | QualityTier) {
    const autoTier = Renderer.autoTier();
    this.tier = requested === "auto" ? autoTier : requested;
    this.profile = QUALITY[this.tier];
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.tier !== "low", powerPreference: "high-performance", stencil: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, this.profile.viewDistance);
    this.apply();
    window.addEventListener("resize", () => this.resize());
    this.resize();
  }

  static autoTier(): QualityTier {
    const nav = navigator as Navigator & { deviceMemory?: number };
    let gpu = "";
    try {
      const gl = document.createElement("canvas").getContext("webgl");
      const ext = gl?.getExtension("WEBGL_debug_renderer_info");
      if (gl && ext) gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
    } catch { /* not available */ }
    const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || matchMedia("(pointer: coarse)").matches;
    return detectTier({ mobile, memoryGb: nav.deviceMemory, cores: navigator.hardwareConcurrency, screenPixels: screen.width * screen.height, gpu });
  }

  onProfileChange(f: (p: QualityProfile) => void) { this.listeners.push(f); }

  setQuality(requested: "auto" | QualityTier) {
    const tier = requested === "auto" ? Renderer.autoTier() : requested;
    if (tier === this.tier) return;
    this.tier = tier;
    this.profile = QUALITY[tier];
    this.governor.scale = 1;
    this.apply();
    for (const l of this.listeners) l(this.profile);
  }

  private apply() {
    this.renderer.shadowMap.enabled = this.profile.shadows;
    this.camera.far = this.profile.viewDistance;
    this.camera.updateProjectionMatrix();
    this.resize();
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const ratio = Math.min(window.devicePixelRatio || 1, this.profile.pixelRatio) * this.governor.scale;
    this.renderer.setPixelRatio(Math.max(0.5, ratio));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    // Portrait phones get a wider field of view so the world doesn't feel cramped.
    this.camera.fov = this.camera.aspect < 1 ? 68 : 55;
    this.camera.updateProjectionMatrix();
  }

  render(dt: number) {
    if (this.governor.sample(dt)) this.resize();
    this.renderer.render(this.scene, this.camera);
  }

  get stats() {
    const i = this.renderer.info;
    return { calls: i.render.calls, triangles: i.render.triangles, geometries: i.memory.geometries, textures: i.memory.textures, tier: this.tier, scale: this.governor.scale };
  }
}
