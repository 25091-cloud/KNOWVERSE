// Knowverse/Water - transparent stylized water with procedural ripples, sun glints and fresnel.
// Vertex color = water tint (sRGB). Opacity comes from _BaseColor.a. No textures, mobile friendly.
Shader "Knowverse/Water"
{
    Properties
    {
        _BaseColor ("Tint (A = opacity)", Color) = (1, 1, 1, 0.8)
        _DeepColor ("Deep Color", Color) = (0.08, 0.32, 0.55, 1)
        _WaveScale ("Wave Scale", Range(0.05, 2)) = 0.35
        _WaveSpeed ("Wave Speed", Range(0, 4)) = 1.1
        _WaveStrength ("Wave Normal Strength", Range(0, 2)) = 0.55
        _Specular ("Glint Strength", Range(0, 2)) = 0.9
        _Gloss ("Glint Sharpness", Range(8, 512)) = 160
        _FresnelBoost ("Fresnel Opacity Boost", Range(0, 1)) = 0.25
    }

    SubShader
    {
        Tags { "RenderType" = "Transparent" "RenderPipeline" = "UniversalPipeline" "Queue" = "Transparent" "IgnoreProjector" = "True" }

        HLSLINCLUDE
        #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

        CBUFFER_START(UnityPerMaterial)
            half4 _BaseColor;
            half4 _DeepColor;
            half _WaveScale;
            half _WaveSpeed;
            half _WaveStrength;
            half _Specular;
            half _Gloss;
            half _FresnelBoost;
        CBUFFER_END

        #include "KnowverseCommon.hlsl"
        ENDHLSL

        Pass
        {
            Name "ForwardLit"
            Tags { "LightMode" = "UniversalForward" }
            Blend SrcAlpha OneMinusSrcAlpha
            ZWrite Off
            Cull Back

            HLSLPROGRAM
            #pragma target 3.0
            #pragma vertex Vert
            #pragma fragment Frag
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"

            struct Attributes
            {
                float4 positionOS : POSITION;
                half4 color : COLOR;
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float3 positionWS : TEXCOORD0;
                half3 color : TEXCOORD1;
                half3 ambient : TEXCOORD2;
            };

            Varyings Vert(Attributes input)
            {
                Varyings o;
                float3 positionWS = TransformObjectToWorld(input.positionOS.xyz);
                // Gentle surface bob so the river never looks frozen.
                positionWS.y += sin(_Time.y * 0.8 + positionWS.x * 0.15 + positionWS.z * 0.1) * 0.04;
                o.positionWS = positionWS;
                o.positionCS = TransformWorldToHClip(positionWS);
                o.color = KvVertexColor(input.color.rgb) * _BaseColor.rgb;
                o.ambient = SampleSH(half3(0, 1, 0));
                return o;
            }

            half3 WaveNormal(float3 positionWS)
            {
                float2 p = positionWS.xz * _WaveScale;
                float t = _Time.y * _WaveSpeed;
                float w1 = p.x * 0.9 + p.y * 0.4 + t;
                float w2 = -p.x * 0.5 + p.y * 1.1 + t * 1.3;
                float w3 = (p.x + p.y) * 2.3 - t * 1.7;
                float c1 = cos(w1) * 0.35, c2 = cos(w2) * 0.25, c3 = cos(w3) * 0.08;
                float dx = c1 * 0.9 - c2 * 0.5 + c3 * 2.3;
                float dz = c1 * 0.4 + c2 * 1.1 + c3 * 2.3;
                return normalize(half3(-dx * _WaveStrength, 1.0, -dz * _WaveStrength));
            }

            half4 Frag(Varyings input) : SV_Target
            {
                half3 n = WaveNormal(input.positionWS);
                float4 shadowCoord = TransformWorldToShadowCoord(input.positionWS);
                Light light = GetMainLight(shadowCoord);
                half shadow = lerp(0.55h, 1.0h, light.shadowAttenuation);

                half3 viewDir = normalize(GetWorldSpaceViewDir(input.positionWS));
                half fresnel = pow(1.0h - saturate(dot(n, viewDir)), 4.0h);

                half ndl = saturate(dot(n, light.direction));
                half3 body = lerp(input.color, _DeepColor.rgb, 0.35h + 0.3h * (1.0h - fresnel));
                half3 color = body * (input.ambient + light.color * (0.35h + 0.65h * ndl) * shadow);

                half3 h = normalize(light.direction + viewDir);
                half glint = pow(saturate(dot(n, h)), _Gloss);
                glint = smoothstep(0.35h, 0.6h, glint) * _Specular * shadow;
                color += light.color * glint;
                color += fresnel * 0.25h * input.ambient;

                half alpha = saturate(_BaseColor.a + fresnel * _FresnelBoost + glint * 0.5h);
                color = KvApplyFog(color, KvFogFactor(input.positionWS));
                return half4(color, alpha);
            }
            ENDHLSL
        }
    }

    FallBack "Hidden/Universal Render Pipeline/FallbackError"
}
