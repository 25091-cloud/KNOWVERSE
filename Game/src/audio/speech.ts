// Text-to-speech (listening and "hear it" for speaking exercises) and speech recognition (speaking exercises).
// On Android the Capacitor community plugins use the system engines; in browsers the Web Speech API is used.
// Everything degrades gracefully: when a feature is missing the exercise falls back to reading / typing.
import { Capacitor } from "@capacitor/core";

type WebRecognition = {
  lang: string; interimResults: boolean; maxAlternatives: number; continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
};
type RecognitionCtor = new () => WebRecognition;

const native = () => Capacitor.isNativePlatform();
const webRecognition = (): RecognitionCtor | null => {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

export interface ListenResult { ok: boolean; text: string; message: string }

export class Speech {
  private webRec: WebRecognition | null = null;

  /** Can this device read text aloud? */
  get canSpeak(): boolean { return native() || typeof window.speechSynthesis !== "undefined"; }
  /** Can this device (probably) recognise speech? Android checks for real on first use. */
  get canListen(): boolean { return native() || webRecognition() !== null; }

  /** Reads `text` aloud in `lang` (BCP-47, e.g. fr-FR). Resolves when finished or failed. */
  async speak(text: string, lang: string, rate = 0.9): Promise<boolean> {
    const value = text.trim();
    if (!value) return false;
    if (native()) {
      try {
        const { TextToSpeech } = await import("@capacitor-community/text-to-speech");
        await TextToSpeech.stop().catch(() => undefined);
        await TextToSpeech.speak({ text: value, lang: lang || "en-US", rate, pitch: 1, volume: 1 });
        return true;
      } catch (e) { console.warn("[Knowverse] TTS failed", e); return false; }
    }
    const synth = window.speechSynthesis;
    if (!synth) return false;
    synth.cancel();
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(value);
      if (lang) {
        u.lang = lang;
        const voice = synth.getVoices().find((v) => v.lang.toLowerCase().startsWith(lang.toLowerCase().slice(0, 2)));
        if (voice) u.voice = voice;
      }
      u.rate = rate;
      const done = (ok: boolean) => { clearTimeout(guard); resolve(ok); };
      // Some browsers never fire `end` without voices: never leave the UI waiting.
      const guard = setTimeout(() => done(false), 4000 + value.length * 120);
      u.onend = () => done(true);
      u.onerror = () => done(false);
      synth.speak(u);
    });
  }

  stopSpeaking() {
    if (native()) void import("@capacitor-community/text-to-speech").then(({ TextToSpeech }) => TextToSpeech.stop()).catch(() => undefined);
    else window.speechSynthesis?.cancel();
  }

  /** Listens for one utterance and returns the best transcript. */
  async listen(lang: string): Promise<ListenResult> {
    if (native()) {
      try {
        const { SpeechRecognition } = await import("@capacitor-community/speech-recognition");
        const { available } = await SpeechRecognition.available();
        if (!available) return { ok: false, text: "", message: "Speech recognition is not available on this device. Type the phrase instead." };
        let perm = await SpeechRecognition.checkPermissions();
        if (perm.speechRecognition !== "granted") perm = await SpeechRecognition.requestPermissions();
        if (perm.speechRecognition !== "granted") return { ok: false, text: "", message: "Microphone permission was denied. You can type the phrase instead." };
        const r = await SpeechRecognition.start({ language: lang || "en-US", maxResults: 3, partialResults: false, popup: true, prompt: "Say the phrase" });
        const text = r.matches?.[0] ?? "";
        return text ? { ok: true, text, message: "" } : { ok: false, text: "", message: "I didn't catch that. Try again or type it." };
      } catch (e) {
        return { ok: false, text: "", message: `Could not listen: ${(e as Error)?.message || "unknown error"}. You can type the phrase instead.` };
      }
    }
    const Ctor = webRecognition();
    if (!Ctor) return { ok: false, text: "", message: "This browser cannot recognise speech. Type the phrase instead." };
    this.cancelListening();
    return new Promise((resolve) => {
      const rec = new Ctor();
      this.webRec = rec;
      rec.lang = lang || "en-US";
      rec.interimResults = false;
      rec.maxAlternatives = 3;
      rec.continuous = false;
      let settled = false;
      const finish = (r: ListenResult) => { if (settled) return; settled = true; clearTimeout(guard); this.webRec = null; resolve(r); };
      const guard = setTimeout(() => { rec.abort(); finish({ ok: false, text: "", message: "I didn't hear anything. Try again or type it." }); }, 12000);
      rec.onresult = (e) => {
        const text = e.results[0]?.[0]?.transcript ?? "";
        finish(text ? { ok: true, text, message: "" } : { ok: false, text: "", message: "I didn't catch that. Try again or type it." });
      };
      rec.onerror = (e) => finish({
        ok: false, text: "",
        message: e.error === "not-allowed" || e.error === "service-not-allowed" ? "Microphone permission was denied. You can type the phrase instead."
          : e.error === "no-speech" ? "I didn't hear anything. Try again or type it." : `Speech recognition failed (${e.error}). You can type the phrase instead.`,
      });
      rec.onend = () => finish({ ok: false, text: "", message: "I didn't catch that. Try again or type it." });
      try { rec.start(); } catch (e) { finish({ ok: false, text: "", message: `Could not start listening: ${(e as Error).message}` }); }
    });
  }

  cancelListening() {
    if (native()) void import("@capacitor-community/speech-recognition").then(({ SpeechRecognition }) => SpeechRecognition.stop()).catch(() => undefined);
    try { this.webRec?.abort(); } catch { /* already stopped */ }
    this.webRec = null;
  }
}
