import { isLearningAreaId, type SubjectInput } from "./types";

export const SUBJECT_NAME_MAX = 80;
export const SUBJECT_DESCRIPTION_MAX = 500;

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: Partial<Record<keyof T, string>> };

/** Validates and normalises user-entered subject data. Unicode-safe. */
export function validateSubjectInput(raw: unknown): ValidationResult<SubjectInput> {
  const errors: Partial<Record<keyof SubjectInput, string>> = {};
  const data = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;

  const name = typeof data.name === "string" ? data.name.normalize("NFC").trim() : "";
  if (!name) errors.name = "Enter a subject name.";
  else if ([...name].length > SUBJECT_NAME_MAX)
    errors.name = `Keep the name under ${SUBJECT_NAME_MAX} characters.`;

  const description =
    typeof data.description === "string" ? data.description.normalize("NFC").trim() : "";
  if ([...description].length > SUBJECT_DESCRIPTION_MAX)
    errors.description = `Keep the description under ${SUBJECT_DESCRIPTION_MAX} characters.`;

  if (!isLearningAreaId(data.learningArea)) errors.learningArea = "Choose a learning area.";

  const languageCode =
    typeof data.languageCode === "string" && data.languageCode.trim()
      ? data.languageCode.trim()
      : undefined;
  if (languageCode && !/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(languageCode))
    errors.languageCode = "Use a language code such as en, ja, or zh-Hans.";

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    value: {
      name,
      description,
      learningArea: data.learningArea as SubjectInput["learningArea"],
      languageCode,
    },
  };
}
