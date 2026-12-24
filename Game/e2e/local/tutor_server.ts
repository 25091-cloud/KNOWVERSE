// The real tutor function (handler, prompts, storage) for the local end-to-end test. Only the AI model is scripted.
import { AiError, type JsonRequest } from "../../../Backend/supabase/functions/generate-adventure/ai.ts";
import { createTutorHandler } from "../../../Backend/supabase/functions/tutor/handler.ts";
import { SupabaseTutorStore } from "../../../Backend/supabase/functions/tutor/store.ts";

const [url, key, port] = Deno.args;
const exercise = (question: string, right: string) => ({ question, options: [right, `${right} twice`, `not ${right}`, "none"], correctAnswerIndex: 0, explanation: `The right answer is ${right}.`, difficulty: "Easy" });
let n = 0;

function reply(r: JsonRequest): Record<string, unknown> {
  if (r.prompt.includes("make the AI fail")) throw new AiError(503, "ai_unavailable", "busy", true);
  if (r.label === "tutor-mistake") {
    return { why: "You may have mixed up two ideas that sound alike.", concept: "bits and bytes", simple: "A bit is one switch: on or off. Eight switches in a row make one byte.", example: "Think of a row of eight lanterns in the village. Together they can show 256 different patterns.",
      code: "bits = 8\npatterns = 2 ** bits\nprint(patterns)  # 256", practice: [exercise(`How many switches are in ${++n + 1} bytes?`, String((n + 1) * 8))], suggestions: ["Show me another example", "Why eight?"] };
  }
  if (r.label === "tutor-practice") return { questions: [exercise("Which number is binary 101?", "Five"), exercise("What does a light switch store?", "One bit"), exercise("How many values can two bits show?", "Four"), exercise("What comes after binary 11?", "Binary 100")] };
  if (r.label.startsWith("tutor-hint")) {
    // The first draft always gives the answer away, so the test proves that players never see it.
    const secret = /SECRET, for your reasoning only\): (.*)/.exec(r.prompt)?.[1] ?? "";
    return { reply: r.label === "tutor-hint" ? `The answer is ${secret}.` : "Look at the question again: which word tells you how many states there are?", concept: "states", code: "", suggestions: ["I still don't get it"] };
  }
  return { reply: "Computers use two states because a switch is easy to build and hard to misread.", concept: "two states", code: "", suggestions: ["Give me an example", "What is a byte?"] };
}

Deno.serve({ port: Number(port), hostname: "127.0.0.1", onListen: () => console.log("tutor ready") }, createTutorHandler({
  store: new SupabaseTutorStore(url, key), budgetMs: 20_000, log: (m) => console.log(m),
  limits: { daily: 40, guestDaily: 15, perMinute: 30, globalDaily: 1000 },
  resolveGenerator: () => Promise.resolve(async (r: JsonRequest) => { await new Promise((ok) => setTimeout(ok, 400)); return reply(r); }),
}));
