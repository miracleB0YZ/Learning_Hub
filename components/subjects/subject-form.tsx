"use client";

import { type FormEvent, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { LEARNING_AREAS, type LearningAreaId, type Subject, type SubjectInput } from "@/lib/subjects/types";
import { validateSubjectInput } from "@/lib/subjects/validation";

interface SubjectFormProps {
  initial?: Subject;
  defaultArea: LearningAreaId;
  onSubmit: (input: SubjectInput) => Promise<void>;
  onCancel: () => void;
}

const field =
  "w-full rounded-[var(--radius-control)] border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted/70 focus:border-blue focus:outline-none";

export function SubjectForm({ initial, defaultArea, onSubmit, onCancel }: SubjectFormProps) {
  const id = useId();
  const [errors, setErrors] = useState<Partial<Record<keyof SubjectInput, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [area, setArea] = useState<LearningAreaId>(initial?.learningArea ?? defaultArea);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const result = validateSubjectInput({
      name: form.get("name"),
      description: form.get("description"),
      learningArea: form.get("learningArea"),
      languageCode: form.get("languageCode") ?? undefined,
    });
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    setSubmitError(null);
    setSaving(true);
    try {
      await onSubmit(result.value);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Could not save the subject.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      <div>
        <label htmlFor={`${id}-name`} className="mb-1 block text-sm font-medium">
          Name
        </label>
        <input
          id={`${id}-name`}
          name="name"
          defaultValue={initial?.name}
          className={field}
          placeholder="e.g. Signals and Systems, 한국어, Thai"
          aria-invalid={Boolean(errors.name)}
          autoFocus
        />
        {errors.name && <p className="mt-1 text-sm text-danger">{errors.name}</p>}
      </div>

      <fieldset>
        <legend className="mb-1 block text-sm font-medium">Learning area</legend>
        <div className="flex gap-2">
          {LEARNING_AREAS.map((a) => (
            <label
              key={a.id}
              className={`flex flex-1 cursor-pointer items-center justify-center rounded-[var(--radius-control)] border px-3 py-2 text-sm ${
                area === a.id ? "border-blue bg-blue-soft font-medium text-navy" : "border-line text-muted"
              }`}
            >
              <input
                type="radio"
                name="learningArea"
                value={a.id}
                checked={area === a.id}
                onChange={() => setArea(a.id)}
                className="sr-only"
              />
              {a.name}
            </label>
          ))}
        </div>
      </fieldset>

      {area === "languages" && (
        <div>
          <label htmlFor={`${id}-lang`} className="mb-1 block text-sm font-medium">
            Language code <span className="font-normal text-muted">(optional)</span>
          </label>
          <input
            id={`${id}-lang`}
            name="languageCode"
            defaultValue={initial?.languageCode}
            className={field}
            placeholder="e.g. en, ja, zh-Hans, ko, th"
            aria-invalid={Boolean(errors.languageCode)}
          />
          <p className="mt-1 text-xs text-muted">Helps the app pick the right fonts and text direction.</p>
          {errors.languageCode && <p className="mt-1 text-sm text-danger">{errors.languageCode}</p>}
        </div>
      )}

      <div>
        <label htmlFor={`${id}-desc`} className="mb-1 block text-sm font-medium">
          Description <span className="font-normal text-muted">(optional)</span>
        </label>
        <textarea
          id={`${id}-desc`}
          name="description"
          defaultValue={initial?.description}
          rows={3}
          className={field}
          aria-invalid={Boolean(errors.description)}
        />
        {errors.description && <p className="mt-1 text-sm text-danger">{errors.description}</p>}
      </div>

      {submitError && (
        <p role="alert" className="rounded-[var(--radius-control)] bg-danger-soft px-3 py-2 text-sm text-danger">
          {submitError}
        </p>
      )}

      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : initial ? "Save changes" : "Add subject"}
        </Button>
      </div>
    </form>
  );
}
