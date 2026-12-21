// Shared with the game: the code below the marker is a copy of Game/src/core/learningModes.ts.
// Keep them identical (generate_adventure_test.ts fails when they differ); edit the game's file and copy it here.
export type QuestionKind = "mcq" | "code_completion" | "fill_blank" | "speaking";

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
}

// ---- shared with Game/src/core/learningModes.ts ----
export type Category = "general" | "programming" | "language";
export type ModeId = "mcq" | "code" | "writing" | "speaking" | "reading" | "listening" | "grammar" | "vocabulary";

export interface ModeInfo {
  id: ModeId;
  icon: string;
  title: string;
  description: string;
  /** Question kinds this mode may contain. */
  kinds: QuestionKind[];
}

export const MODES: Record<ModeId, ModeInfo> = {
  mcq: { id: "mcq", icon: "🔘", title: "MCQ", description: "Multiple-choice programming questions, often about a code snippet.", kinds: ["mcq"] },
  code: { id: "code", icon: "🧩", title: "Complete the Code", description: "Fill in the missing parts of real code.", kinds: ["code_completion"] },
  writing: { id: "writing", icon: "✍️", title: "Writing", description: "Write words and sentences: complete, transform and compose.", kinds: ["fill_blank"] },
  speaking: { id: "speaking", icon: "🗣️", title: "Speaking", description: "Say phrases out loud and practise pronunciation.", kinds: ["speaking"] },
  reading: { id: "reading", icon: "📖", title: "Reading", description: "Read short texts and answer comprehension questions.", kinds: ["mcq"] },
  listening: { id: "listening", icon: "🎧", title: "Listening", description: "Listen to spoken audio and answer questions.", kinds: ["mcq"] },
  grammar: { id: "grammar", icon: "📐", title: "Grammar", description: "Practise grammar rules with choices and gap fills.", kinds: ["mcq", "fill_blank"] },
  vocabulary: { id: "vocabulary", icon: "🔤", title: "Vocabulary", description: "Learn new words and how to use them.", kinds: ["mcq", "fill_blank"] },
};

export const PROGRAMMING_MODES: ModeId[] = ["mcq", "code"];
export const LANGUAGE_MODES: ModeId[] = ["writing", "speaking", "reading", "listening", "grammar", "vocabulary"];

export function modesFor(category: Category): ModeId[] {
  return category === "programming" ? PROGRAMMING_MODES : category === "language" ? LANGUAGE_MODES : [];
}

/** Default selection when a category is detected: both programming modes, or every language skill. */
export function defaultModes(category: Category): ModeId[] {
  return [...modesFor(category)];
}

export function isValidModeSet(category: Category, modes: readonly string[]): boolean {
  const allowed = modesFor(category) as string[];
  if (category === "general") return modes.length === 0;
  return modes.length > 0 && new Set(modes).size === modes.length && modes.every((m) => allowed.includes(m));
}

/** May a question of this kind and skill appear in an adventure of this category and modes? */
export function kindAllowed(category: Category, modes: readonly string[], kind: QuestionKind, skill: string): boolean {
  if (category === "general") return kind === "mcq" && (skill === "" || skill === "mcq");
  if (!modes.includes(skill)) return false;
  const info = MODES[skill as ModeId];
  return !!info && modesFor(category).includes(info.id) && info.kinds.includes(kind);
}

// ---------------------------------------------------------------- language catalogue and detection

export interface LanguageEntry {
  name: string;
  category: Exclude<Category, "general">;
  /** Phrases that identify the language inside a subject (lower case, matched as whole words). */
  aliases: string[];
  /** Ambiguous names (C, R, Go) that count only when they are the whole subject. */
  exact?: string[];
  /** BCP-47 tag for text-to-speech / recognition (natural languages). */
  speech?: string;
}

export const LANGUAGE_CATALOG: LanguageEntry[] = [
  // Programming languages. Longer names come first so "JavaScript" is not read as "Java".
  { name: "JavaScript", category: "programming", aliases: ["javascript", "java script", "node.js", "nodejs", "ecmascript", "جافاسكريبت", "جافا سكريبت"], exact: ["js"] },
  { name: "TypeScript", category: "programming", aliases: ["typescript", "تايب سكريبت"], exact: ["ts"] },
  { name: "Python", category: "programming", aliases: ["python", "python3", "بايثون", "بيثون"], exact: ["py"] },
  { name: "Java", category: "programming", aliases: ["java", "جافا"] },
  { name: "C++", category: "programming", aliases: ["c++", "cpp", "c plus plus", "سي بلس بلس"] },
  { name: "C#", category: "programming", aliases: ["c#", "csharp", "c sharp", ".net", "dotnet", "سي شارب"] },
  { name: "C", category: "programming", aliases: ["c language", "c programming", "programming in c", "ansi c", "لغة c", "لغة سي"], exact: ["c"] },
  { name: "PHP", category: "programming", aliases: ["php", "بي اتش بي"] },
  { name: "Ruby", category: "programming", aliases: ["ruby", "ruby on rails", "روبي"] },
  { name: "Go", category: "programming", aliases: ["golang", "go language", "go programming", "programming in go", "لغة go"], exact: ["go"] },
  { name: "Rust", category: "programming", aliases: ["rust programming", "rust language", "rustlang", "لغة rust"], exact: ["rust"] },
  { name: "Kotlin", category: "programming", aliases: ["kotlin", "كوتلن"] },
  { name: "Swift", category: "programming", aliases: ["swift programming", "swift language", "swiftui", "لغة swift"], exact: ["swift"] },
  { name: "Dart", category: "programming", aliases: ["dart", "flutter", "دارت"] },
  { name: "SQL", category: "programming", aliases: ["sql", "mysql", "postgresql", "sqlite"] },
  { name: "R", category: "programming", aliases: ["r language", "r programming", "programming in r", "لغة r"], exact: ["r"] },
  { name: "Scala", category: "programming", aliases: ["scala"] },
  { name: "Lua", category: "programming", aliases: ["lua"] },
  { name: "Bash", category: "programming", aliases: ["bash", "shell scripting", "shell script"] },
  { name: "HTML & CSS", category: "programming", aliases: ["html", "css", "html5", "css3"] },
  { name: "MATLAB", category: "programming", aliases: ["matlab"] },
  { name: "Haskell", category: "programming", aliases: ["haskell"] },
  // Natural languages.
  { name: "English", category: "language", speech: "en-US", aliases: ["english", "anglais", "inglés", "ingles", "englisch", "inglese", "الإنجليزية", "الانجليزية", "الإنكليزية", "الانكليزية", "انجليزي", "إنجليزي"] },
  { name: "French", category: "language", speech: "fr-FR", aliases: ["french", "français", "francais", "francés", "frances", "französisch", "الفرنسية", "فرنسي"] },
  { name: "Spanish", category: "language", speech: "es-ES", aliases: ["spanish", "español", "espanol", "espagnol", "spanisch", "الإسبانية", "الاسبانية", "اسباني", "إسباني"] },
  { name: "German", category: "language", speech: "de-DE", aliases: ["german", "deutsch", "allemand", "alemán", "aleman", "الألمانية", "الالمانية", "ألماني", "الماني"] },
  { name: "Arabic", category: "language", speech: "ar-SA", aliases: ["arabic", "arabe", "árabe", "arabisch", "العربية", "عربي", "اللغة العربية"] },
  { name: "Portuguese", category: "language", speech: "pt-BR", aliases: ["portuguese", "português", "portugues", "portugais", "البرتغالية"] },
  { name: "Italian", category: "language", speech: "it-IT", aliases: ["italian", "italiano", "italien", "الإيطالية", "الايطالية"] },
  { name: "Turkish", category: "language", speech: "tr-TR", aliases: ["turkish", "türkçe", "turkce", "turc", "التركية"] },
  { name: "Russian", category: "language", speech: "ru-RU", aliases: ["russian", "русский", "russe", "الروسية"] },
  { name: "Chinese", category: "language", speech: "zh-CN", aliases: ["chinese", "mandarin", "中文", "汉语", "chinois", "الصينية"] },
  { name: "Japanese", category: "language", speech: "ja-JP", aliases: ["japanese", "日本語", "japonais", "اليابانية"] },
  { name: "Korean", category: "language", speech: "ko-KR", aliases: ["korean", "한국어", "coréen", "الكورية"] },
  { name: "Hindi", category: "language", speech: "hi-IN", aliases: ["hindi", "हिन्दी", "الهندية"] },
  { name: "Indonesian", category: "language", speech: "id-ID", aliases: ["indonesian", "bahasa indonesia", "الإندونيسية"] },
  { name: "Dutch", category: "language", speech: "nl-NL", aliases: ["dutch", "nederlands", "néerlandais", "الهولندية"] },
  { name: "Persian", category: "language", speech: "fa-IR", aliases: ["persian", "farsi", "فارسی", "الفارسية"] },
  { name: "Urdu", category: "language", speech: "ur-PK", aliases: ["urdu", "اردو", "الأردية"] },
];

/** Popular choices shown as quick-pick chips in the creator. */
export const QUICK_PICKS = ["Python", "JavaScript", "Java", "C++", "C#", "PHP", "English", "French", "Spanish", "German", "Arabic"];

export interface Detection {
  category: Category;
  language: LanguageEntry | null;
}

const normSubject = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Position of `alias` as a whole word in `text` (letters, digits, + and # count as word characters), or -1. */
function wordIndex(text: string, alias: string): number {
  const re = new RegExp(`(^|[^\\p{L}\\p{N}+#])${escapeRe(alias)}(?=$|[^\\p{L}\\p{N}+#])`, "u");
  const m = re.exec(text);
  return m ? m.index + m[1].length : -1;
}

/**
 * Detects the category of a subject such as "Python basics", "Learn French grammar" or "The Solar System".
 * A programming language wins over a natural language ("Python in Arabic" is about Python).
 */
export function detectCategory(subject: string): Detection {
  const text = normSubject(subject).replace(/^(learn|learning|study|practice|practise|تعلم|دروس|أساسيات)\s+/u, "");
  if (!text) return { category: "general", language: null };
  let best: { entry: LanguageEntry; pos: number } | null = null;
  for (const entry of LANGUAGE_CATALOG) {
    if (entry.exact?.includes(text)) return { category: entry.category, language: entry };
    for (const alias of entry.aliases) {
      const pos = wordIndex(text, alias);
      if (pos < 0) continue;
      const better = !best || (entry.category === "programming" && best.entry.category === "language") ||
        (entry.category === best.entry.category && pos < best.pos);
      if (better) best = { entry, pos };
    }
  }
  return best ? { category: best.entry.category, language: best.entry } : { category: "general", language: null };
}

export function languageByName(name: string): LanguageEntry | null {
  const n = name.trim().toLowerCase();
  return LANGUAGE_CATALOG.find((e) => e.name.toLowerCase() === n) ?? null;
}

/** A stable key for "the same subject", used by the question history. */
export function subjectKey(subject: string, category: Category, targetLanguage: string): string {
  if (category !== "general" && targetLanguage.trim()) return `${category}:${targetLanguage.trim().toLowerCase()}`;
  return `general:${normSubject(subject).replace(/[^\p{L}\p{N} ]+/gu, "").slice(0, 60)}`;
}
