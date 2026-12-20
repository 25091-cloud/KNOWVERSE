#ifndef KNOWVERSE_COMMON_INCLUDED
#define KNOWVERSE_COMMON_INCLUDED

// Shared helpers for the Knowverse URP shaders.
// Include after Core.hlsl and after the material's UnityPerMaterial CBUFFER.

// World meshes store sRGB vertex colors (authoring palette). Convert in linear projects.
half3 KvVertexColor(half3 c)
{
#if defined(UNITY_COLORSPACE_GAMMA)
    return c;
#else
    return SRGBToLinear(c);
#endif
}

// Radial linear fog driven by RenderSettings (EnvironmentController always uses linear fog).
// Computed here instead of through the fog keywords so it costs no shader variants and does not pop
// at screen edges when the camera turns. unity_FogParams.zw = (-1/(end-start), end/(end-start)).
half KvFogFactor(float3 positionWS)
{
    if (unity_FogParams.z >= 0.0) return 1.0h; // fog not configured: fully visible
    float d = distance(positionWS, _WorldSpaceCameraPos);
    return (half)saturate(d * unity_FogParams.z + unity_FogParams.w);
}

half3 KvApplyFog(half3 color, half fogFactor)
{
    return lerp(unity_FogColor.rgb, color, fogFactor);
}

#endif
