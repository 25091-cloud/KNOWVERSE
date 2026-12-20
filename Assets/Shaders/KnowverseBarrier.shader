// Knowverse/Barrier - additive magical seal around locked regions.
// Vertex alpha = vertical opacity gradient. _Fade (0..1) is driven per seal by RegionBarriers when a region unlocks.
Shader "Knowverse/Barrier"
{
    Properties
    {
        _BaseColor ("Tint (A = strength)", Color) = (0.55, 0.85, 1, 0.7)
        _Fade ("Fade", Range(0, 1)) = 1
        _BandDensity ("Band Density", Range(0.1, 10)) = 1.6
        _BandSpeed ("Band Speed", Range(0, 10)) = 1.4
        _RuneDensity ("Rune Density", Range(0, 2)) = 0.45
    }

    SubShader
    {
        Tags { "RenderType" = "Transparent" "RenderPipeline" = "UniversalPipeline" "Queue" = "Transparent" "IgnoreProjector" = "True" }

        HLSLINCLUDE
        #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

        CBUFFER_START(UnityPerMaterial)
            half4 _BaseColor;
            half _Fade;
            half _BandDensity;
            half _BandSpeed;
            half _RuneDensity;
        CBUFFER_END

        #include "KnowverseCommon.hlsl"
        ENDHLSL

        Pass
        {
            Name "Unlit"
            Tags { "LightMode" = "UniversalForward" }
            Blend SrcAlpha One
            ZWrite Off
            Cull Back

            HLSLPROGRAM
            #pragma target 3.0
            #pragma vertex Vert
            #pragma fragment Frag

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
                half4 color : TEXCOORD2;
                float3 positionOS : TEXCOORD3;
            };

            Varyings Vert(Attributes input)
            {
                Varyings o;
                o.positionWS = TransformObjectToWorld(input.positionOS.xyz);
                o.positionCS = TransformWorldToHClip(o.positionWS);
                o.normalWS = (half3)TransformObjectToWorldNormal(input.normalOS);
                o.color = half4(KvVertexColor(input.color.rgb) * _BaseColor.rgb, input.color.a);
                o.positionOS = input.positionOS.xyz;
                return o;
            }

            half4 Frag(Varyings input) : SV_Target
            {
                float t = _Time.y;
                float y = input.positionOS.y;
                half band = pow(abs(sin(y * _BandDensity - t * _BandSpeed)), 10.0);

                // Rune-like shimmer around the ring: vertical streaks that drift sideways.
                float angle = atan2(input.positionOS.z, input.positionOS.x) * 40.0 * _RuneDensity;
                half rune = smoothstep(0.85h, 1.0h, sin(angle + t * 0.7) * sin(y * 2.2 + t * 1.3 + angle * 0.3));

                half3 viewDir = normalize(GetWorldSpaceViewDir(input.positionWS));
                half fresnel = pow(1.0h - abs(dot(normalize(input.normalWS), viewDir)), 2.0h);

                half pulse = 0.85h + 0.15h * sin(t * 2.0);
                half strength = input.color.a * _BaseColor.a * _Fade * pulse;
                half alpha = saturate(strength * (0.3h + band * 0.6h + rune * 0.8h + fresnel * 0.5h));
                half3 color = input.color.rgb * (0.7h + band * 1.2h + rune * 1.5h + fresnel);

                // Additive blending: fade toward black (no contribution) in the fog.
                color *= KvFogFactor(input.positionWS);
                return half4(color, alpha);
            }
            ENDHLSL
        }
    }

    FallBack Off
}
