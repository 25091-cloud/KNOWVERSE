using System.Collections.Generic;
using Knowverse.Core.World;
using Knowverse.World;
using UnityEngine;

namespace Knowverse.Player
{
    /// <summary>
    /// PLACEHOLDER CHARACTER: builds a stylized low-poly humanoid from CharacterMeshes as ONE skinned mesh with
    /// rigid per-part weights (one draw call per character). Bones are plain transforms animated procedurally;
    /// a Blender-made rigged model can replace it (see MecanimCharacterAnimator).
    /// </summary>
    public sealed class CharacterRig : MonoBehaviour
    {
        public Transform Model, Hips, Torso, Head, ArmL, ArmR, ForearmL, ForearmR, LegL, LegR, ShinL, ShinR, Cape;
        public SkinnedMeshRenderer Renderer { get; private set; }
        public CharacterAppearance Appearance { get; private set; }

        public static CharacterRig Build(CharacterAppearance look, Transform parent, int layer)
        {
            var go = new GameObject("Rig_" + look.Name) { layer = layer };
            go.transform.SetParent(parent, false);
            var rig = go.AddComponent<CharacterRig>();
            rig.Construct(look, layer);
            return rig;
        }

        public void Rebuild(CharacterAppearance look)
        {
            int layer = gameObject.layer;
            if (Model) Destroy(Model.gameObject);
            Construct(look, layer);
        }

        private Transform Bone(string name, Transform parent, V3 local)
        {
            var t = new GameObject(name).transform;
            t.SetParent(parent, false);
            t.localPosition = local.ToUnity();
            return t;
        }

        private void Construct(CharacterAppearance look, int layer)
        {
            Appearance = look;
            var parts = CharacterMeshes.Build(look);
            // Meshes face -Z; rotate the model so the character faces the transform's forward (+Z).
            Model = new GameObject("Model") { layer = layer }.transform;
            Model.SetParent(transform, false);
            Model.localRotation = Quaternion.Euler(0, 180f, 0);

            Hips = Bone("Hips", Model, CharacterParts.HipsPos);
            Torso = Bone("Torso", Hips, CharacterParts.TorsoPos);
            Head = Bone("Head", Torso, CharacterParts.NeckPos);
            ArmL = Bone("ArmL", Torso, CharacterParts.ShoulderL);
            ArmR = Bone("ArmR", Torso, CharacterParts.ShoulderR);
            ForearmL = Bone("ForearmL", ArmL, CharacterParts.ElbowPos);
            ForearmR = Bone("ForearmR", ArmR, CharacterParts.ElbowPos);
            LegL = Bone("LegL", Hips, CharacterParts.HipL);
            LegR = Bone("LegR", Hips, CharacterParts.HipR);
            ShinL = Bone("ShinL", LegL, CharacterParts.KneePos);
            ShinR = Bone("ShinR", LegR, CharacterParts.KneePos);
            Cape = Bone("Cape", Torso, CharacterParts.CapePos);

            var bones = new[] { Hips, Torso, Head, ArmL, ArmR, ForearmL, ForearmR, LegL, LegR, ShinL, ShinR, Cape };
            var meshes = new[] { parts.Hips, parts.Torso, parts.Head, parts.UpperArmL, parts.UpperArmR, parts.LowerArmL, parts.LowerArmR,
                parts.UpperLegL, parts.UpperLegR, parts.LowerLegL, parts.LowerLegR, parts.Cape };

            var verts = new List<Vector3>(); var normals = new List<Vector3>(); var colors = new List<Color32>();
            var tris = new List<int>(); var weights = new List<BoneWeight>();
            var rootToWorld = Model.localToWorldMatrix;
            var worldToRoot = Model.worldToLocalMatrix;
            var bindposes = new Matrix4x4[bones.Length];
            for (int b = 0; b < bones.Length; b++)
            {
                bindposes[b] = bones[b].worldToLocalMatrix * rootToWorld;
                var toRoot = worldToRoot * bones[b].localToWorldMatrix;
                var md = meshes[b];
                int baseIndex = verts.Count;
                for (int i = 0; i < md.Vertices.Count; i++)
                {
                    verts.Add(toRoot.MultiplyPoint3x4(md.Vertices[i].ToUnity()));
                    normals.Add(toRoot.MultiplyVector(md.Normals[i].ToUnity()).normalized);
                    var c = md.Colors[i];
                    colors.Add(new Color32(Byte(c.R), Byte(c.G), Byte(c.B), 0));
                    weights.Add(new BoneWeight { boneIndex0 = b, weight0 = 1f });
                }
                foreach (var idx in md.Indices) tris.Add(baseIndex + idx);
            }
            if (MeshUtil.LinearizeOnCpu)
                for (int i = 0; i < colors.Count; i++)
                {
                    var c = ((Color)colors[i]).linear; colors[i] = c;
                }

            var mesh = new Mesh { name = "Character_" + look.Name };
            mesh.SetVertices(verts); mesh.SetNormals(normals); mesh.SetColors(colors);
            mesh.SetTriangles(tris, 0);
            mesh.boneWeights = weights.ToArray();
            mesh.bindposes = bindposes;
            mesh.RecalculateBounds();

            var smrGo = new GameObject("Mesh") { layer = layer };
            smrGo.transform.SetParent(Model, false);
            Renderer = smrGo.AddComponent<SkinnedMeshRenderer>();
            Renderer.sharedMesh = mesh;
            Renderer.bones = bones;
            Renderer.rootBone = Hips;
            Renderer.quality = SkinQuality.Bone1;
            Renderer.sharedMaterial = MaterialLibrary.Stylized;
            Renderer.updateWhenOffscreen = false;
            Renderer.localBounds = new Bounds(new Vector3(0, 0.3f, 0), new Vector3(2.2f, 3.2f, 2.2f));
            Renderer.lightProbeUsage = UnityEngine.Rendering.LightProbeUsage.Off;
            Renderer.reflectionProbeUsage = UnityEngine.Rendering.ReflectionProbeUsage.Off;
        }

        private static byte Byte(float v) => (byte)Mathf.Clamp(Mathf.RoundToInt(v * 255f), 0, 255);

        public void SetShadows(bool cast) =>
            Renderer.shadowCastingMode = cast ? UnityEngine.Rendering.ShadowCastingMode.On : UnityEngine.Rendering.ShadowCastingMode.Off;
    }
}
