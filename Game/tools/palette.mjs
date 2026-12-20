// Lists which 32x128 palette cells of colormap.png the soldier's UVs use, per mesh.
import fs from "node:fs";
const b = fs.readFileSync("public/models/arena/character-soldier.glb");
const jl = b.readUInt32LE(12); const j = JSON.parse(b.subarray(20, 20 + jl));
const binStart = 20 + jl + 8;
for (const mesh of j.meshes) {
  const cells = {};
  for (const prim of mesh.primitives) {
    const acc = j.accessors[prim.attributes.TEXCOORD_0]; const bv = j.bufferViews[acc.bufferView];
    const off = binStart + (bv.byteOffset || 0) + (acc.byteOffset || 0); const stride = bv.byteStride || 8;
    for (let i = 0; i < acc.count; i++) {
      const u = b.readFloatLE(off + i * stride), v = b.readFloatLE(off + i * stride + 4);
      const k = `c${Math.floor(u * 16)}r${Math.floor(v * 4)}`; cells[k] = (cells[k] || 0) + 1;
    }
  }
  console.log(mesh.name, JSON.stringify(cells));
}
