import type { Subject, SubjectInput } from "@/lib/subjects/types";

/**
 * Data-access contract for subjects. UI code depends only on this interface.
 *
 * Phase 1 ships a browser-local implementation so the app is usable before a
 * backend exists. Phase 2 adds a Supabase implementation (PostgreSQL + RLS)
 * behind the same interface, and local subjects can be migrated on sign-in.
 */
export interface SubjectRepository {
  list(): Promise<Subject[]>;
  create(input: SubjectInput): Promise<Subject>;
  update(id: string, input: SubjectInput): Promise<Subject>;
  remove(id: string): Promise<void>;
}

export class SubjectNotFoundError extends Error {
  constructor(id: string) {
    super(`Subject not found: ${id}`);
    this.name = "SubjectNotFoundError";
  }
}
