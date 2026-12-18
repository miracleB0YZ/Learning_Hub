import type { SupabaseClient } from "@supabase/supabase-js";
import { STARTER_SUBJECTS } from "@/lib/subjects/defaults";
import type { Subject, SubjectInput } from "@/lib/subjects/types";
import { SubjectNotFoundError, type SubjectRepository } from "./subject-repository";

interface SubjectRow {
  id: string;
  name: string;
  learning_area: Subject["learningArea"];
  description: string;
  language_code: string | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS = "id, name, learning_area, description, language_code, created_at, updated_at";
const SEEDED_FLAG = "starter_subjects_created";

function toSubject(row: SubjectRow): Subject {
  return {
    id: row.id,
    name: row.name,
    learningArea: row.learning_area,
    description: row.description,
    languageCode: row.language_code ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toRow(input: SubjectInput) {
  return {
    name: input.name,
    learning_area: input.learningArea,
    description: input.description ?? "",
    language_code: input.languageCode ?? null,
  };
}

function friendly(error: { code?: string; message: string }): Error {
  if (error.code === "23505") return new Error("A subject with this name already exists in this learning area.");
  if (error.code === "42501") return new Error("You are signed out. Sign in again to save changes.");
  return new Error(error.message);
}

/**
 * Stores subjects in Supabase. Every query runs as the signed-in owner, so
 * Row Level Security scopes it to their rows; user_id is filled in by the
 * database from the session, never sent by the browser.
 */
export class SupabaseSubjectRepository implements SubjectRepository {
  constructor(
    private readonly supabase: SupabaseClient,
    /** Subjects created in local-only mode, offered once as the starting set. */
    private readonly localSubjects: () => SubjectInput[] = () => [],
  ) {}

  async list(): Promise<Subject[]> {
    await this.ensureStarterSubjects();
    const { data, error } = await this.supabase.from("subjects").select(COLUMNS).order("created_at").order("name");
    if (error) throw friendly(error);
    return (data as SubjectRow[]).map(toSubject);
  }

  async create(input: SubjectInput): Promise<Subject> {
    const { data, error } = await this.supabase.from("subjects").insert(toRow(input)).select(COLUMNS).single();
    if (error) throw friendly(error);
    return toSubject(data as SubjectRow);
  }

  async update(id: string, input: SubjectInput): Promise<Subject> {
    const { data, error } = await this.supabase
      .from("subjects")
      .update(toRow(input))
      .eq("id", id)
      .select(COLUMNS)
      .maybeSingle();
    if (error) throw friendly(error);
    if (!data) throw new SubjectNotFoundError(id);
    return toSubject(data as SubjectRow);
  }

  async remove(id: string): Promise<void> {
    const { data, error } = await this.supabase.from("subjects").delete().eq("id", id).select("id");
    if (error) throw friendly(error);
    if (!data?.length) throw new SubjectNotFoundError(id);
  }

  /**
   * On the owner's first visit, create the starting subject structure once
   * (subjects made in local-only mode, or the default list). A flag in the
   * profile makes sure deleted subjects are never re-created.
   */
  private async ensureStarterSubjects(): Promise<void> {
    const { data: auth } = await this.supabase.auth.getUser();
    const userId = auth.user?.id;
    if (!userId) return;

    const { data: profile, error } = await this.supabase
      .from("profiles")
      .select("settings")
      .eq("id", userId)
      .maybeSingle();
    if (error || !profile) return;
    const settings = (profile.settings ?? {}) as Record<string, unknown>;
    if (settings[SEEDED_FLAG]) return;

    const { count } = await this.supabase.from("subjects").select("id", { count: "exact", head: true });
    if ((count ?? 0) === 0) {
      const local = this.localSubjects();
      const starters = local.length > 0 ? local : [...STARTER_SUBJECTS];
      const { error: insertError } = await this.supabase.from("subjects").insert(starters.map(toRow));
      if (insertError && insertError.code !== "23505") throw friendly(insertError);
    }

    await this.supabase
      .from("profiles")
      .update({ settings: { ...settings, [SEEDED_FLAG]: true } })
      .eq("id", userId);
  }
}
