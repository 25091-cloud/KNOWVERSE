// One question outside the mission screen: Lumi's follow-up exercise, co-op stages and quiz battles. It only collects
// the answer and shows a result; the caller decides who grades it (the game for practice, the server for matches).
import type { Speech } from "../audio/speech";
import { button, h, text } from "./dom";

export interface CardQuestion {
  kind: "mcq" | "code_completion" | "fill_blank" | "speaking";
  text: string; options: string[]; code: string; template: string; passage: string; audioText?: string;
  /** Number of blanks (typed kinds). */
  blanks: number;
}
export interface CardResult { correct: boolean | null; correctIndex: number; choice: number }

export interface QuestionCard {
  el: HTMLElement;
  /** Shows which option was picked (or the typed text) and stops further input. */
  lock(choice: number, values: string[] | null): void;
  unlock(): void;
  /** Marks options that are known to be wrong. */
  ruleOut(options: number[]): void;
  result(r: CardResult): void;
  /** Votes per option (council). */
  votes(names: string[][]): void;
}

export function questionCard(q: CardQuestion, onAnswer: (choice: number, values: string[] | null) => void, opts: { speech?: Speech; lang?: string; submit?: string } = {}): QuestionCard {
  const el = h("div", { class: "qcard", "data-kind": q.kind });
  if (q.passage) el.append(h("div", { class: "passage" }, h("div", { class: "label" }, "📖 Read the text"), text("div", q.passage, "ptext")));
  if (q.audioText) {
    const audio = q.audioText, shown = h("div", { class: "transcript hidden", dir: "auto" }, audio);
    const play = button("🔊 Play audio", () => { void (opts.speech?.speak(audio, opts.lang ?? "", 0.9) ?? Promise.resolve(false)).then((ok) => { if (!ok) shown.classList.remove("hidden"); }); }, "btn secondary small");
    el.append(h("div", { class: "audio-card" }, h("div", { class: "row" }, play), shown));
  }
  el.append(text("div", q.text, "q"));
  const optionButtons: HTMLButtonElement[] = [], inputs: HTMLInputElement[] = [], tags: HTMLElement[] = [];
  let out: number[] = [], locked = false;

  if (q.kind === "mcq") {
    if (q.code) el.append(h("pre", { class: "code", dir: "ltr" }, q.code));
    q.options.forEach((o, i) => {
      const tag = h("span", { class: "vote-tag" });
      tags.push(tag);
      optionButtons.push(button(h("span", { style: "display:contents" }, h("span", { class: "k" }, "ABCD"[i]), h("span", { class: "grow", dir: "auto" }, o), tag), () => { if (!locked && !out.includes(i)) onAnswer(i, null); }, "opt", { "data-test": `card-option-${i}` }));
    });
    el.append(h("div", { class: "options" }, ...optionButtons));
  } else {
    const hint = h("div", { class: "muted small hidden" }, "Fill in your answer first.");
    const submit = () => {
      if (locked) return;
      const empty = inputs.find((i) => !i.value.trim());
      if (empty) { hint.classList.remove("hidden"); empty.focus(); return; }
      onAnswer(0, inputs.map((i) => i.value));
    };
    const makeInput = (i: number, cls: string, width = 12) => {
      const input = h("input", { type: "text", class: cls, autocomplete: "off", autocapitalize: "off", spellcheck: false, maxLength: 200, dir: q.kind === "code_completion" ? "ltr" : "auto",
        "aria-label": `Blank ${i + 1}`, "data-test": `card-blank-${i}`, style: cls.includes("speak") ? "" : `width:${width}ch`, onInput: () => hint.classList.add("hidden"),
        onKeydown: (e: KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); const next = inputs.find((x) => !x.value.trim()); if (next && next !== input) next.focus(); else submit(); } } }) as HTMLInputElement;
      inputs.push(input);
      return input;
    };
    if (q.kind === "speaking") {
      const status = h("div", { class: "muted small" });
      const mic = button("🎤 Speak", () => {
        if (!opts.speech) return;
        mic.disabled = true; status.textContent = "Listening…";
        void opts.speech.listen(opts.lang ?? "").then((r) => { mic.disabled = locked; if (r.ok) { inputs[0].value = r.text; status.textContent = ""; } else status.textContent = r.message; });
      }, "btn small", { disabled: !opts.speech?.canListen });
      el.append(text("div", q.template, "phrase"), h("div", { class: "row" }, mic), status, makeInput(0, "blank speak-input"));
    } else {
      const code = q.kind === "code_completion";
      const holder = code ? h("pre", { class: "code template", dir: "ltr" }) : h("div", { class: "sentence", dir: "auto" });
      const parts = q.template.split(/_{3,}/);
      parts.forEach((part, i) => { holder.append(document.createTextNode(part)); if (i < parts.length - 1) holder.append(makeInput(i, code ? "blank code-blank" : "blank")); });
      el.append(holder);
    }
    el.append(hint, h("div", { class: "row end", style: "margin-top:12px" }, button(opts.submit ?? "Check  ✓", submit, "btn small", { "data-test": "card-submit" })));
  }

  const paint = () => {
    optionButtons.forEach((b, i) => { b.disabled = locked || out.includes(i); b.classList.toggle("ruled-out", out.includes(i)); });
    inputs.forEach((i) => { i.disabled = locked; });
    el.querySelectorAll<HTMLButtonElement>("[data-test=card-submit]").forEach((b) => { b.disabled = locked; });
  };
  return {
    el,
    lock(choice, values) {
      locked = true;
      optionButtons.forEach((b, i) => b.classList.toggle("picked", i === choice));
      values?.forEach((v, i) => { if (inputs[i] && !inputs[i].value) inputs[i].value = v; });
      paint();
    },
    unlock() { locked = false; optionButtons.forEach((b) => b.classList.remove("picked")); paint(); },
    ruleOut(options) { out = options.filter((i) => i >= 0); paint(); },
    result(r) {
      locked = true;
      paint();
      optionButtons.forEach((b, i) => { b.classList.toggle("correct", i === r.correctIndex); b.classList.toggle("wrong", i === r.choice && i !== r.correctIndex); });
      if (r.correct !== null) inputs.forEach((i) => i.classList.add(r.correct ? "right" : "wrong"));
    },
    votes(names) { tags.forEach((t, i) => { t.textContent = (names[i] ?? []).join(", "); }); },
  };
}
