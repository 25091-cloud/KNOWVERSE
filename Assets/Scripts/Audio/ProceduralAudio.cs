using System;
using UnityEngine;

namespace Knowverse.Audio
{
    /// <summary>
    /// PLACEHOLDER AUDIO: every sound in the prototype is synthesized at startup (no audio files), so the project
    /// ships without third-party assets. Replace with real recordings/music by assigning clips in AudioManager.
    /// </summary>
    public static class ProceduralAudio
    {
        public const int Rate = 22050;

        private static AudioClip Clip(string name, float[] data)
        {
            var clip = AudioClip.Create(name, data.Length, 1, Rate, false);
            clip.SetData(data, 0);
            return clip;
        }

        private static float Env(float t, float attack, float decay) => t < attack ? t / attack : Mathf.Exp(-(t - attack) / decay);

        /// <summary>A sequence of plucked tones (frequency, start time) mixed together.</summary>
        private static AudioClip Notes(string name, float length, float decay, float volume, params (float freq, float start)[] notes)
        {
            var d = new float[(int)(length * Rate)];
            foreach (var (freq, start) in notes)
            {
                int s0 = (int)(start * Rate);
                for (int i = s0; i < d.Length; i++)
                {
                    float t = (i - s0) / (float)Rate;
                    float e = Env(t, 0.006f, decay);
                    if (e < 0.001f && t > 0.05f) break;
                    float ph = 2 * Mathf.PI * freq * t;
                    d[i] += (Mathf.Sin(ph) * 0.7f + Mathf.Sin(ph * 2) * 0.2f + Mathf.Sin(ph * 3) * 0.08f) * e * volume;
                }
            }
            SoftClip(d);
            return Clip(name, d);
        }

        private static void SoftClip(float[] d)
        {
            for (int i = 0; i < d.Length; i++) d[i] = (float)Math.Tanh(d[i]);
        }

        public static AudioClip Click() => Notes("ui_click", 0.08f, 0.018f, 0.35f, (1320f, 0f));
        public static AudioClip Correct() => Notes("correct", 0.6f, 0.16f, 0.32f, (659.3f, 0f), (830.6f, 0.08f), (987.8f, 0.16f));
        public static AudioClip Wrong() => Notes("wrong", 0.5f, 0.14f, 0.3f, (311.1f, 0f), (233.1f, 0.12f));
        public static AudioClip Reward() => Notes("reward", 0.9f, 0.2f, 0.28f, (1046.5f, 0f), (1318.5f, 0.06f), (1568f, 0.12f), (2093f, 0.18f));
        public static AudioClip LevelUp() => Notes("levelup", 1.6f, 0.35f, 0.26f, (523.3f, 0f), (659.3f, 0.12f), (784f, 0.24f), (1046.5f, 0.36f), (784f, 0.6f), (1046.5f, 0.72f));
        public static AudioClip Unlock() => Notes("unlock", 1.8f, 0.6f, 0.22f, (392f, 0f), (587.3f, 0.15f), (784f, 0.3f), (1174.7f, 0.45f));
        public static AudioClip Error() => Notes("error", 0.35f, 0.1f, 0.3f, (220f, 0f), (207.7f, 0.1f));

        public static AudioClip Noise(string name, float length, float attack, float decay, float lowpass, float volume, int seed)
        {
            var rng = new System.Random(seed);
            var d = new float[(int)(length * Rate)];
            float lp = 0, a = Mathf.Clamp01(lowpass);
            for (int i = 0; i < d.Length; i++)
            {
                float t = i / (float)Rate;
                lp += ((float)rng.NextDouble() * 2 - 1 - lp) * a;
                d[i] = lp * Env(t, attack, decay) * volume;
            }
            return Clip(name, d);
        }

        public static AudioClip Footstep(int seed) => Noise("step" + seed, 0.12f, 0.004f, 0.03f, 0.25f, 0.9f, seed);
        public static AudioClip Jump() => Noise("jump", 0.25f, 0.01f, 0.06f, 0.15f, 0.6f, 7);
        public static AudioClip Land() => Noise("land", 0.2f, 0.003f, 0.05f, 0.12f, 1.0f, 8);
        public static AudioClip Whoosh() => Noise("whoosh", 0.5f, 0.15f, 0.12f, 0.08f, 0.8f, 9);

        public static AudioClip ChestOpen() => Notes("chest", 1.0f, 0.25f, 0.25f, (784f, 0f), (987.8f, 0.1f), (1318.5f, 0.2f), (1568f, 0.3f));

        /// <summary>Seamless filtered-noise loop (wind or river).</summary>
        public static AudioClip AmbientLoop(string name, float seconds, float lowpass, float modRate, float volume, int seed)
        {
            var rng = new System.Random(seed);
            int n = (int)(seconds * Rate);
            var d = new float[n];
            float lp1 = 0, lp2 = 0;
            for (int i = 0; i < n; i++)
            {
                lp1 += ((float)rng.NextDouble() * 2 - 1 - lp1) * lowpass;
                lp2 += (lp1 - lp2) * lowpass;
                float mod = 0.65f + 0.35f * Mathf.Sin(2 * Mathf.PI * modRate * i / n * seconds);
                d[i] = lp2 * mod * volume * 3f;
            }
            d = Crossfade(d, Rate / 2);
            return Clip(name, d);
        }

        /// <summary>Calm generative music loop: soft pads on a I-vi-IV-V progression plus a pentatonic melody.</summary>
        public static AudioClip MusicLoop(int seed)
        {
            const float bpm = 72f;
            float beat = 60f / bpm;
            int bars = 8;
            float seconds = bars * 4 * beat;
            int n = (int)(seconds * Rate);
            var d = new float[n];
            float[][] chords =
            {
                new[] { 261.63f, 329.63f, 392.00f }, new[] { 220.00f, 261.63f, 329.63f },
                new[] { 174.61f, 220.00f, 261.63f }, new[] { 196.00f, 246.94f, 293.66f },
            };
            for (int bar = 0; bar < bars; bar++)
            {
                var chord = chords[bar % 4];
                int s0 = (int)(bar * 4 * beat * Rate), len = (int)(4 * beat * Rate);
                for (int i = 0; i < len && s0 + i < n; i++)
                {
                    float t = i / (float)Rate;
                    float e = Mathf.Min(1f, t / 0.8f) * Mathf.Min(1f, (len - i) / (float)Rate / 0.8f);
                    float v = 0;
                    foreach (var f in chord)
                        v += Mathf.Sin(2 * Mathf.PI * f * 0.5f * t) * 0.5f + Mathf.Sin(2 * Mathf.PI * f * t * 1.003f) * 0.25f;
                    d[s0 + i] += v * e * 0.05f;
                }
            }
            float[] scale = { 523.25f, 587.33f, 659.25f, 783.99f, 880.00f, 1046.5f };
            var rng = new System.Random(seed);
            for (int step = 0; step < bars * 8; step++)
            {
                if (rng.NextDouble() < 0.45) continue;
                float f = scale[rng.Next(scale.Length)];
                int s0 = (int)(step * beat * 0.5f * Rate);
                for (int i = 0; i < Rate * 1.2f && s0 + i < n; i++)
                {
                    float t = i / (float)Rate;
                    d[s0 + i] += Mathf.Sin(2 * Mathf.PI * f * t) * Env(t, 0.01f, 0.35f) * 0.06f;
                }
            }
            d = Crossfade(d, Rate);
            SoftClip(d);
            return Clip("music_loop", d);
        }

        /// <summary>Blends the tail into the head so the clip loops without a click.</summary>
        private static float[] Crossfade(float[] d, int len)
        {
            len = Mathf.Min(len, d.Length / 4);
            for (int i = 0; i < len; i++)
            {
                float t = i / (float)len;
                int tail = d.Length - len + i;
                d[i] = d[i] * t + d[tail] * (1 - t);
            }
            Array.Resize(ref d, d.Length - len);
            return d;
        }
    }
}
