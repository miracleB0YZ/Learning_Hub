import type { SubjectInput } from "./types";

/**
 * Starting subjects offered to a new account. These are only an empty
 * structure (names and areas), never content: no books, notes, or cards.
 * Users can rename or delete them and add their own at any time.
 */
export const STARTER_SUBJECTS: readonly SubjectInput[] = [
  { name: "Electrical Engineering", learningArea: "engineering", description: "Circuits, signals, machines, and power." },
  { name: "Mathematics", learningArea: "engineering", description: "Calculus, linear algebra, and more." },
  { name: "Physics", learningArea: "engineering", description: "Mechanics, electromagnetism, and waves." },
  { name: "Programming", learningArea: "engineering", description: "Languages, algorithms, and software design." },
  { name: "Control Systems", learningArea: "engineering", description: "Feedback, stability, and system dynamics." },
  { name: "English", learningArea: "languages", languageCode: "en", description: "Vocabulary, grammar, and reading." },
  { name: "Japanese", learningArea: "languages", languageCode: "ja", description: "日本語 · Kana, kanji, grammar, and reading." },
  { name: "Chinese", learningArea: "languages", languageCode: "zh-Hans", description: "中文 · Hanzi, pinyin, grammar, and reading." },
];
