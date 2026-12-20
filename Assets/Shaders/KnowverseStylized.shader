// Knowverse/Stylized - flat-shaded toon lighting for the procedural world and characters.
// Vertex color = albedo (sRGB). Vertex alpha = wind sway weight (0 rigid .. 1 full sway).
// SRP Batcher compatible (all material properties live in UnityPerMaterial for every pass).
Shader "Knowverse/Stylized"
{
    Properties
    {
        _BaseColor ("Tint", Color) = (1, 1, 1, 1)
        _ShadowColor ("Shadow Tint", Color) = (0.62, 0.66, 0.9, 1)
        _ShadowThreshold ("Shadow Threshold", Range(-1, 1)) = 0.05
        _ShadowSoftness ("Shadow Softness", Range(0.001, 1)) = 0.12
        _LightIntensity ("Direct Light Intensity", Range(0, 2)) = 0.95
        _RimColor ("Rim Color", Color) = (1, 0.95, 0.85, 1)
        _RimStrength ("Rim Strength", Range(0, 1)) = 0.16
        _WindStrength ("Wind Strength", Range(0, 1)) = 0.16
        _WindSpeed ("Wind Speed", Range(0, 5)) = 1.6
    }

    SubShader
    {
        Tags { "RenderType" = "Opaque" "RenderPipeline" = "UniversalPipeline" "Queue" = "Geometry" "UniversalMaterialType" = "Lit" }
        LOD 200

        HLSLINCLUDE
        #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

        CBUFFER_START(UnityPerMaterial)
            half4 _BaseColor;
            half4 _ShadowColor;
            half _ShadowThreshold;
            half _ShadowSoftness;
            half _LightIntensity;
            half4 _RimColor;
            half _RimStrength;
            half _WindStrength;
            half _WindSpeed;
        CBUFFER_END

        #include "KnowverseCommon.hlsl"

        float3 KvWind(float3 positionWS, half weight)
        {
            if (weight <= 0.0h) return positionWS;
            float t = _Time.y * _WindSpeed;
            float phase = dot(positionWS.xz, float2(0.21, 0.17));
            float s = sin(t + phase) * 0.6 + sin(t * 2.3 + phase * 1.7) * 0.25;
            positionWS.xz += float2(s, s * 0.6) * (_WindStrength * weight);
            return positionWS;
        }
        ENDHLSL

        Pass
        {
            Name "ForwardLit"
            Tags { "LightMode" = "UniversalForward" }
            Cull Back
            ZWrite On

            HLSLPROGRAM
            #pragma target 3.0
            #pragma vertex Vert
            #pragma fragment Frag
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE _MAIN_LIGHT_SHADOWS_SCREEN
            #pragma multi_compile_fragment _ _SHADOWS_SOFT

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"

            struct Attributes
            {
                float4 positionOS : POSITION;
                float3 normalOS : NORMAL;
                half4 color : COLOR;
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float3 positionWS : TEXCOORD0;
                half3 normalWS : TEXCOORD1;
                half3 color : TEXCOORD2;
                half3 ambient : TEXCOORD3;
            };

            Varyings Vert(Attributes input)
            {
                Varyings o;
                float3 positionWS = KvWind(TransformObjectToWorld(input.positionOS.xyz), input.color.a);
                o.positionWS = positionWS;
                o.positionCS = TransformWorldToHClip(positionWS);
                o.normalWS = (half3)TransformObjectToWorldNormal(input.normalOS);
                o.color = KvVertexColor(input.color.rgb) * _BaseColor.rgb;
                o.ambient = SampleSH(o.normalWS);
                return o;
            }

            half4 Frag(Varyings input) : SV_Target
            {
                half3 n = normalize(input.normalWS);
                float4 shadowCoord = TransformWorldToShadowCoord(input.positionWS);
                Light light = GetMainLight(shadowCoord);

                half ndl = dot(n, light.direction);
                half lit = smoothstep(_ShadowThreshold - _ShadowSoftness, _ShadowThreshold + _ShadowSoftness, ndl);
                half shadow = smoothstep(0.25h, 0.75h, light.shadowAttenuation);
                lit *= shadow;

                half3 ambient = input.ambient * lerp(_ShadowColor.rgb, half3(1, 1, 1), lit);
                half3 direct = light.color * (lit * _LightIntensity);

                half3 viewDir = normalize(GetWorldSpaceViewDir(input.positionWS));
                half rim = pow(1.0h - saturate(dot(n, viewDir)), 3.0h) * _RimStrength * (0.35h + 0.65h * lit);

                half3 color = input.color * (ambient + direct) + _RimColor.rgb * rim;
                color = KvApplyFog(color, KvFogFactor(input.positionWS));
                return half4(color, 1);
            }
            ENDHLSL
        }

        Pass
        {
            Name "ShadowCaster"
            Tags { "LightMode" = "ShadowCaster" }
            ZWrite On
            ZTest LEqual
            ColorMask 0
            Cull Back

            HLSLPROGRAM
            #pragma target 3.0
            #pragma vertex ShadowVert
            #pragma fragment ShadowFrag
            #pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW

            // Shadows.hlsl uses LerpWhiteTo from CommonMaterial.hlsl but does not include it itself.
            #include "Packages/com.unity.render-pipelines.core/ShaderLibrary/CommonMaterial.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Shadows.hlsl"

            float3 _LightDirection;
            float3 _LightPosition;

            struct Attributes
            {
                float4 positionOS : POSITION;
                float3 normalOS : NORMAL;
                half4 color : COLOR;
            };

            float4 ShadowVert(Attributes input) : SV_POSITION
            {
                float3 positionWS = KvWind(TransformObjectToWorld(input.positionOS.xyz), input.color.a);
                float3 normalWS = TransformObjectToWorldNormal(input.normalOS);
            #if defined(_CASTING_PUNCTUAL_LIGHT_SHADOW)
                float3 lightDirectionWS = normalize(_LightPosition - positionWS);
            #else
                float3 lightDirectionWS = _LightDirection;
            #endif
                float4 positionCS = TransformWorldToHClip(ApplyShadowBias(positionWS, normalWS, lightDirectionWS));
            #if UNITY_REVERSED_Z
                positionCS.z = min(positionCS.z, UNITY_NEAR_CLIP_VALUE);
            #else
                positionCS.z = max(positionCS.z, UNITY_NEAR_CLIP_VALUE);
            #endif
                return positionCS;
            }

            half4 ShadowFrag() : SV_Target { return 0; }
            ENDHLSL
        }

        Pass
        {
            Name "DepthOnly"
            Tags { "LightMode" = "DepthOnly" }
            ZWrite On
            ColorMask R
            Cull Back

            HLSLPROGRAM
            #pragma target 3.0
            #pragma vertex DepthVert
            #pragma fragment DepthFrag

            struct Attributes
            {
                float4 positionOS : POSITION;
                half4 color : COLOR;
            };

            float4 DepthVert(Attributes input) : SV_POSITION
            {
                return TransformWorldToHClip(KvWind(TransformObjectToWorld(input.positionOS.xyz), input.color.a));
            }

            half DepthFrag() : SV_Target { return 0; }
            ENDHLSL
        }
    }

    FallBack "Hidden/Universal Render Pipeline/FallbackError"
}
