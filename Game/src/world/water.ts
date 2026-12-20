// Stylised flowing river: a ribbon that follows the river curve, with animated streaks, shoreline foam,
// sparkles and fog support. One draw call.
import * as THREE from "three";
import { RIVER_HALF_WIDTH, riverX, WATER_LEVEL } from "./layout";

export const waterUniforms = { uTime: { value: 0 } };

export function waterMaterial(deep = "#2b8fc4", shallow = "#6fd3e6"): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uDeep: { value: new THREE.Color(deep) }, uShallow: { value: new THREE.Color(shallow) },
    }]) as Record<string, THREE.IUniform>,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        vUv = uv;
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vec4 mvPosition = viewMatrix * world;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform float uTime;
      uniform vec3 uDeep;
      uniform vec3 uShallow;
      varying vec2 vUv;
      varying vec3 vWorld;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
      }
      void main() {
        float across = abs(vUv.x * 2.0 - 1.0);           // 0 centre .. 1 edge
        vec2 flow = vec2(vWorld.x * 0.35, vWorld.z * 0.12 - uTime * 0.55);
        float n = noise(flow * 2.0) * 0.6 + noise(flow * 5.0 + 3.1) * 0.4;
        vec3 col = mix(uDeep, uShallow, smoothstep(0.15, 0.95, across) * 0.75 + n * 0.18);
        // Flow streaks.
        float streak = smoothstep(0.82, 0.95, noise(vec2(vWorld.x * 1.3, vWorld.z * 0.18 - uTime * 0.9)));
        col = mix(col, vec3(0.92, 0.98, 1.0), streak * 0.45);
        // Shoreline foam (the bank meets the surface at ~0.78).
        float foamBand = smoothstep(0.66, 0.76, across) * (1.0 - smoothstep(0.86, 0.96, across));
        float foam = foamBand * smoothstep(0.35, 0.7, noise(vWorld.xz * 1.4 + vec2(0.0, uTime * 0.6)));
        col = mix(col, vec3(1.0), foam * 0.8);
        // Sparkles.
        float sp = step(0.985, noise(vWorld.xz * 6.0 + vec2(uTime * 1.3, -uTime)));
        col += sp * 0.5;
        gl_FragColor = vec4(col, 0.86);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}

export function buildRiver(): THREE.Mesh {
  const half = RIVER_HALF_WIDTH + 3.2;
  const zMin = -160, zMax = 160, step = 2;
  const rows = Math.round((zMax - zMin) / step) + 1;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i < rows; i++) {
    const z = zMin + i * step, cx = riverX(z);
    for (let j = 0; j <= 4; j++) {
      const u = j / 4;
      pos.push(cx - half + u * half * 2, WATER_LEVEL, z);
      uv.push(u, i / (rows - 1));
    }
    if (i > 0) for (let j = 0; j < 4; j++) {
      const a = (i - 1) * 5 + j, b = a + 1, c = i * 5 + j, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  const mat = waterMaterial();
  mat.uniforms.uTime = waterUniforms.uTime;
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = "river";
  mesh.renderOrder = 1;
  return mesh;
}

/** A small disc of the same water (fountains, wells). */
export function waterDisc(radius: number): THREE.Mesh {
  const g = new THREE.CircleGeometry(radius, 16);
  g.rotateX(-Math.PI / 2);
  const mat = waterMaterial("#3aa6d8", "#8fe3f0");
  mat.uniforms.uTime = waterUniforms.uTime;
  const m = new THREE.Mesh(g, mat);
  m.renderOrder = 1;
  return m;
}
