import { STARTER_SUBJECTS } from "@/lib/subjects/defaults";
import { isLearningAreaId, type Subject, type SubjectInput } from "@/lib/subjects/types";
import { SubjectNotFoundError, type SubjectRepository } from "./subject-repository";

const STORAGE_KEY = "mlh:subjects:v1";

interface StoredSubjects {
  version: 1;
  subjects: Subject[];
}

function isSubject(value: unknown): value is Subject {
  if (typeof value !== "object" || value === null) return false;
  const s = value as Record<string, unknown>;
  return (
    typeof s.id === "string" &&
    typeof s.name === "string" &&
    isLearningAreaId(s.learningArea) &&
    typeof s.description === "string" &&
    typeof s.createdAt === "string" &&
    typeof s.updatedAt === "string"
  );
}

function newId(): string {
  return crypto.randomUUID();
}

function build(input: SubjectInput, now: string): Subject {
  return {
    id: newId(),
    name: input.name,
    learningArea: input.learningArea,
    description: input.description ?? "",
    languageCode: input.languageCode,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Stores subjects in this browser's localStorage. Data stays on this device
 * until cloud sync arrives in Phase 2.
 */
export class LocalSubjectRepository implements SubjectRepository {
  constructor(private readonly storage: Storage) {}

  private read(): Subject[] {
    const raw = this.storage.getItem(STORAGE_KEY);
    if (raw === null) {
      // First visit: create the empty starter structure once.
      const now = new Date().toISOString();
      const seeded = STARTER_SUBJECTS.map((s) => build(s, now));
      this.write(seeded);
      return seeded;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<StoredSubjects>;
      if (parsed.version !== 1 || !Array.isArray(parsed.subjects)) {
        throw new Error("Unrecognised subject data format.");
      }
      return parsed.subjects.filter(isSubject);
    } catch (error) {
      // Never silently discard user data: surface the problem instead.
      throw new Error(
        `Saved subjects could not be read (${error instanceof Error ? error.message : "unknown error"}).`,
      );
    }
  }

  private write(subjects: Subject[]): void {
    const payload: StoredSubjects = { version: 1, subjects };
    this.storage.setItem(STORAGE_KEY, JSON.stringify(payload));
  }

  async list(): Promise<Subject[]> {
    return this.read();
  }

  async create(input: SubjectInput): Promise<Subject> {
    const subjects = this.read();
    const subject = build(input, new Date().toISOString());
    this.write([...subjects, subject]);
    return subject;
  }

  async update(id: string, input: SubjectInput): Promise<Subject> {
    const subjects = this.read();
    const index = subjects.findIndex((s) => s.id === id);
    if (index === -1) throw new SubjectNotFoundError(id);
    const updated: Subject = {
      ...subjects[index],
      name: input.name,
      learningArea: input.learningArea,
      description: input.description ?? "",
      languageCode: input.languageCode,
      updatedAt: new Date().toISOString(),
    };
    const next = [...subjects];
    next[index] = updated;
    this.write(next);
    return updated;
  }

  async remove(id: string): Promise<void> {
    const subjects = this.read();
    if (!subjects.some((s) => s.id === id)) throw new SubjectNotFoundError(id);
    this.write(subjects.filter((s) => s.id !== id));
  }
}

export const SUBJECTS_STORAGE_KEY = STORAGE_KEY;

/**
 * Reads subjects saved in local-only mode without creating anything, so they
 * can be carried over to the cloud account. Local data is left in place.
 */
export function readLocalSubjectInputs(storage: Storage): SubjectInput[] {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Partial<StoredSubjects>;
    if (parsed.version !== 1 || !Array.isArray(parsed.subjects)) return [];
    return parsed.subjects.filter(isSubject).map((s) => ({
      name: s.name,
      learningArea: s.learningArea,
      description: s.description,
      languageCode: s.languageCode,
    }));
  } catch {
    return [];
  }
}
