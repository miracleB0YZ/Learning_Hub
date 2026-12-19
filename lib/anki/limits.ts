/** Explicit limits for untrusted .apkg files. Every one is enforced on the bytes actually read. */
const MB = 1024 * 1024;

export const LIMITS = {
  /** The .apkg file itself. */
  packageBytes: 250 * MB,
  /** Everything extracted from one package, added up. */
  totalBytes: 600 * MB,
  /** The unpacked collection database. */
  collectionBytes: 200 * MB,
  /** One picture, sound or video; also the limit of the card-media bucket. */
  mediaBytes: 20 * MB,
  /** Files inside the package. */
  entries: 50_000,
  cards: 20_000,
  /** One side of a card; also a database limit. */
  sideChars: 20_000,
  /** HTML of one side before conversion; formatting takes far more room than text. */
  htmlChars: 400_000,
  /** Nested HTML elements that are followed before the rest is read as flat text. */
  htmlDepth: 60,
  /** Analysing a package. The worker is stopped after this. */
  analyseMs: 180_000,
} as const;

/** A problem with the file that the person can act on. */
export class AnkiError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "AnkiError";
    this.code = code;
  }
}
