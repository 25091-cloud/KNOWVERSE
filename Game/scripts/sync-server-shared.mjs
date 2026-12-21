// Copies the logic the Edge Function shares with the game (learning modes, answer checks, duplicate detection) into
// Backend/supabase/functions/generate-adventure. Run after editing those game files: npm run sync-server
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fn = `${root}/Backend/supabase/functions/generate-adventure`;
const files = {
  "modes.ts": {
    src: "learningModes.ts",
    head: `export type QuestionKind = "mcq" | "code_completion" | "fill_blank" | "speaking";

/** The game's question shape (Game/src/core/types.ts), used by the shared checks. Stored JSON names "text" "question". */
export interface GameQuestion {
  kind: QuestionKind;
  skill: string;
  text: string;
  options: string[];
  correctAnswerIndex: number;
  code: string;
  template: string;
  passage: string;
  audioText: string;
  answers: string[][];
}`,
  },
  "answers.ts": { src: "answers.ts", head: `import type { GameQuestion as Question } from "./modes.ts";` },
  "dedupe.ts": { src: "dedupe.ts", head: `import type { GameQuestion as Question } from "./modes.ts";` },
};
for (const [name, { src, head }] of Object.entries(files)) {
  const text = fs.readFileSync(`${root}/Game/src/core/${src}`, "utf8");
  const lines = text.split("\n");
  const last = lines.findLastIndex((l) => l.startsWith("import "));
  const body = lines.slice(last + 1).join("\n").replace(/^\n+/, "");
  const out = `// Shared with the game: the code below the marker is a copy of Game/src/core/${src}.
// Keep them identical (generate_adventure_test.ts fails when they differ); edit the game's file and copy it here.
${head}

// ---- shared with Game/src/core/${src} ----
${body}`;
  fs.writeFileSync(`${fn}/${name}`, out);
  console.log(name, out.length);
}
