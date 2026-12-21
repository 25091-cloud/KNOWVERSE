// Checks that the SQL grader (migration 0007) and the game (answers.ts) agree on every typed answer.
// Runs only when a database with the migrations is available:
//   su postgres -c "python3 Backend/supabase/tests/run_sql_tests.py --keep"
//   KV_PARITY_DB=knowverse_test npx vitest run tests/parity.test.ts
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { checkTyped, normCode, normSpeech, normText } from "../src/core/answers";
import type { Question } from "../src/core/types";

const DB = process.env.KV_PARITY_DB;

function sql(query: string): string[] {
  const r = spawnSync("su", ["postgres", "-c", `psql -X -q -At -v ON_ERROR_STOP=1 -d ${DB}`], { input: query, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.split("\n").filter((l) => l !== "");
}
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

const STRINGS = [
  "  Je  m’appelle  Marie. ", "J'AIME LE CAFÉ!!", "¿Dónde está la estación?", "مرحبا، كيف حالك؟", "x ** 2", "for i in range ( 5 )",
  "“quoted” text", "ﬁne ½", "Straße", "İstanbul", "tab\there", "line\nbreak", "...hello...", "peut-être (oui)", "",
];

const q = (kind: Question["kind"], answers: string[][]): Question => ({
  kind, skill: "", text: "Question?", options: [], correctAnswerIndex: -1, code: "", template: kind === "speaking" ? answers[0][0] : "___",
  passage: "", audioText: "", answers, explanation: "Because.", difficulty: "Easy", xpReward: 10,
});

const CASES: Array<[Question, string[]]> = [
  [q("fill_blank", [["sommes"]]), ["Sommes"]], [q("fill_blank", [["sommes"]]), ["sommes."]], [q("fill_blank", [["sommes"]]), ["somme"]],
  [q("fill_blank", [["J'aime le café"]]), ["j’aime le café"]], [q("fill_blank", [["J'aime le café"]]), ["J'aime  le  cafe"]],
  [q("fill_blank", [["la"], ["maison"]]), ["La", "MAISON"]], [q("fill_blank", [["la"], ["maison"]]), ["la", ""]],
  [q("code_completion", [["range"]]), ["range"]], [q("code_completion", [["range"]]), ["Range"]], [q("code_completion", [["**"]]), [" * * "]],
  [q("code_completion", [["def"], ["name"]]), ["def", "name"]], [q("code_completion", [["print('hi')"]]), ['print("hi")']],
  [q("code_completion", [["print(\"hi\")"]]), ["print(“hi”)"]], [q("fill_blank", [["مرحبا"]]), ["مرحبا،"]],
  [q("speaking", [["Merci beaucoup."]]), ["merci beaucoup"]], [q("speaking", [["Merci beaucoup."]]), ["merci beaucou"]],
  [q("speaking", [["Merci beaucoup."]]), ["merci"]], [q("speaking", [["Bonjour, je m'appelle Marie."]]), ["bonjour je m'appelle marie"]],
  [q("speaking", [["Bonjour, je m'appelle Marie."]]), ["bonjour je m'appelle mario"]], [q("speaking", [["abcde"]]), ["abcdx"]],
  [q("speaking", [["abcde"]]), ["abcxx"]], [q("speaking", [["¿Dónde está?"]]), ["donde esta"]], [q("speaking", [["hi"]]), [""]],
];

describe.skipIf(!DB)("SQL grader parity", () => {
  it("normalises text, code and speech exactly like the game", () => {
    const rows = sql(STRINGS.map((s) => `select concat_ws(chr(31), public.kv_norm_text(${lit(s)}), public.kv_norm_code(${lit(s)}), public.kv_norm_speech(${lit(s)}));`).join("\n"));
    STRINGS.forEach((s, i) => {
      const [t, c, sp] = (rows[i] ?? "").split("\u001f");
      expect({ s, t: t ?? "", c: c ?? "", sp: sp ?? "" }).toEqual({ s, t: normText(s), c: normCode(s), sp: normSpeech(s) });
    });
  });

  it("grades typed answers exactly like the game", () => {
    const rows = sql(CASES.map(([question, values]) =>
      `select public.kv_check_answer(${lit(JSON.stringify({ kind: question.kind, answers: question.answers }))}::jsonb, 0, ${lit(JSON.stringify(values))}::jsonb);`).join("\n"));
    CASES.forEach(([question, values], i) => {
      expect({ i, values, server: rows[i] === "t" }).toEqual({ i, values, server: checkTyped(question, values) });
    });
  });
});
