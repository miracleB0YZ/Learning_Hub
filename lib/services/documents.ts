import { type DocumentSort, sortDocuments } from "../library/sort.ts";
import { cleanTags, type Db, currentUserId, fetchAll, friendlyError, likePattern, must } from "./db.ts";

export const BUCKET = "documents";

export type DocumentStatus = "uploading" | "uploaded" | "processing" | "ready" | "failed";

export interface PdfCapabilities {
  pagesTotal?: number;
  pagesSampled?: number;
  pagesWithText?: number;
  /** all: every sampled page has text; partial: some; none: image-only. */
  text?: "all" | "partial" | "none";
  textPages?: number[];
  imageOnlyPages?: number[];
  encrypted?: boolean;
  detectedAt?: string;
  error?: string;
}

export interface DocumentRecord {
  id: string;
  title: string;
  author: string | null;
  description: string;
  subject_id: string | null;
  storage_path: string;
  original_filename: string | null;
  file_size: number;
  sha256: string | null;
  page_count: number | null;
  status: DocumentStatus;
  processing_error: string | null;
  capabilities: PdfCapabilities;
  tags: string[];
  last_accessed_at: string | null;
  created_at: string;
  updated_at: string;
}

export const DOCUMENT_COLUMNS =
  "id, title, author, description, subject_id, storage_path, original_filename, file_size, sha256, page_count, status, processing_error, capabilities, tags, last_accessed_at, created_at, updated_at";

export interface DocumentQuery {
  search?: string;
  subjectId?: string | null;
  collectionId?: string | null;
  tag?: string | null;
  sort?: DocumentSort;
  /** Without a limit, every match is returned. */
  limit?: number;
}

// Ids go in the request address, so they are sent in groups.
const ID_CHUNK = 100;

export async function listDocuments(db: Db, q: DocumentQuery = {}): Promise<DocumentRecord[]> {
  const sort = q.sort ?? "created";
  const matching = (ids?: string[]) => {
    let query = db.from("documents").select(DOCUMENT_COLUMNS);
    if (ids) query = query.in("id", ids);
    if (q.subjectId) query = query.eq("subject_id", q.subjectId);
    if (q.tag) query = query.contains("tags", [q.tag]);
    if (q.search?.trim()) {
      const p = likePattern(q.search.trim());
      query = query.or(`title.ilike.${p},author.ilike.${p},description.ilike.${p},original_filename.ilike.${p}`);
    }
    return query;
  };

  // The database can pick the latest few by date; titles need the whole set.
  if (q.limit && !q.collectionId && (sort === "created" || sort === "accessed")) {
    const column = sort === "created" ? "created_at" : "last_accessed_at";
    return must(await matching().order(column, { ascending: false, nullsFirst: false }).order("id").limit(q.limit)) as DocumentRecord[];
  }

  let rows: DocumentRecord[];
  if (q.collectionId) {
    const collectionId = q.collectionId;
    const links = await fetchAll<{ document_id: string }>((from, to) =>
      db.from("document_collections").select("document_id").eq("collection_id", collectionId).order("document_id").range(from, to),
    );
    const ids = links.map((l) => l.document_id);
    const chunks = Array.from({ length: Math.ceil(ids.length / ID_CHUNK) }, (_, i) => ids.slice(i * ID_CHUNK, (i + 1) * ID_CHUNK));
    rows = (await Promise.all(chunks.map(async (chunk) => must(await matching(chunk)) as DocumentRecord[]))).flat();
  } else {
    rows = await fetchAll<DocumentRecord>((from, to) => matching().order("id").range(from, to));
  }
  const sorted = sortDocuments(rows, sort);
  return q.limit ? sorted.slice(0, q.limit) : sorted;
}

export async function getDocument(db: Db, id: string): Promise<DocumentRecord | null> {
  return must(await db.from("documents").select(DOCUMENT_COLUMNS).eq("id", id).maybeSingle()) as DocumentRecord | null;
}

export interface DocumentMetadata {
  title: string;
  author?: string | null;
  description?: string;
  subject_id?: string | null;
  tags?: string[];
}

export function validateMetadata(m: DocumentMetadata): DocumentMetadata {
  const title = m.title.normalize("NFC").trim();
  if (!title) throw new Error("Enter a title.");
  if ([...title].length > 300) throw new Error("Keep the title under 300 characters.");
  const author = m.author?.normalize("NFC").trim() || null;
  if (author && [...author].length > 300) throw new Error("Keep the author under 300 characters.");
  const description = (m.description ?? "").normalize("NFC").trim();
  if ([...description].length > 5000) throw new Error("Keep the description under 5000 characters.");
  return { title, author, description, subject_id: m.subject_id ?? null, tags: cleanTags(m.tags ?? []) };
}

export async function updateDocument(db: Db, id: string, m: DocumentMetadata): Promise<DocumentRecord> {
  const v = validateMetadata(m);
  return must(await db.from("documents").update(v).eq("id", id).select(DOCUMENT_COLUMNS).single()) as DocumentRecord;
}

export async function findBySha(db: Db, sha: string): Promise<DocumentRecord | null> {
  const rows = must(await db.from("documents").select(DOCUMENT_COLUMNS).eq("sha256", sha).limit(1)) as DocumentRecord[];
  return rows[0] ?? null;
}

/** Step 1 of an upload: the metadata row, in "uploading" state. */
export async function createDocumentRecord(
  db: Db,
  input: DocumentMetadata & { file_size: number; original_filename: string; sha256: string },
): Promise<DocumentRecord> {
  const userId = await currentUserId(db);
  const id = crypto.randomUUID();
  const v = validateMetadata(input);
  return must(
    await db
      .from("documents")
      .insert({
        id,
        ...v,
        storage_path: `${userId}/${id}.pdf`,
        file_size: input.file_size,
        original_filename: input.original_filename.slice(0, 300),
        sha256: input.sha256,
        status: "uploading",
      })
      .select(DOCUMENT_COLUMNS)
      .single(),
  ) as DocumentRecord;
}

export async function setDocumentStatus(
  db: Db,
  id: string,
  patch: { status: DocumentStatus; processing_error?: string | null; page_count?: number | null; capabilities?: PdfCapabilities },
): Promise<void> {
  must(await db.from("documents").update(patch).eq("id", id).select("id").single());
}

/** Uploads bytes with the supabase client (no progress events). */
export async function uploadDocumentBytes(db: Db, path: string, data: Blob | ArrayBuffer): Promise<void> {
  const { error } = await db.storage.from(BUCKET).upload(path, data, { contentType: "application/pdf", upsert: false });
  if (error) throw new Error(`Upload failed: ${error.message}`);
}

export async function signedUrl(db: Db, path: string, seconds = 3600): Promise<string> {
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(path, seconds);
  if (error || !data) throw new Error(`Could not open the file: ${error?.message ?? "unknown error"}`);
  return data.signedUrl;
}

/**
 * Deletes the stored file first, then the record (which cascades to reading
 * progress, bookmarks and annotations; notes and cards keep their text and
 * lose only the link). If the file removal fails, nothing is deleted.
 */
export async function deleteDocument(db: Db, doc: Pick<DocumentRecord, "id" | "storage_path">): Promise<void> {
  const { error } = await db.storage.from(BUCKET).remove([doc.storage_path]);
  if (error) throw new Error(`Could not delete the file: ${error.message}. Nothing was deleted.`);
  const res = await db.from("documents").delete().eq("id", doc.id);
  if (res.error) throw friendlyError(res.error);
}

export async function allDocumentTags(db: Db): Promise<string[]> {
  const rows = must(await db.from("documents").select("tags")) as { tags: string[] }[];
  return [...new Set(rows.flatMap((r) => r.tags))].sort((a, b) => a.localeCompare(b));
}

// --- Collections -----------------------------------------------------------

export interface Collection {
  id: string;
  name: string;
  description: string;
  created_at: string;
}

export async function listCollections(db: Db): Promise<(Collection & { count: number })[]> {
  const rows = must(await db.from("collections").select("id, name, description, created_at, document_collections(count)").order("name")) as (Collection & {
    document_collections: { count: number }[];
  })[];
  return rows.map(({ document_collections, ...c }) => ({ ...c, count: document_collections[0]?.count ?? 0 }));
}

export async function createCollection(db: Db, name: string, description = ""): Promise<Collection> {
  const n = name.normalize("NFC").trim();
  if (!n) throw new Error("Enter a collection name.");
  return must(await db.from("collections").insert({ name: n, description }).select("id, name, description, created_at").single()) as Collection;
}

export async function renameCollection(db: Db, id: string, name: string): Promise<void> {
  const n = name.normalize("NFC").trim();
  if (!n) throw new Error("Enter a collection name.");
  must(await db.from("collections").update({ name: n }).eq("id", id).select("id").single());
}

export async function deleteCollection(db: Db, id: string): Promise<void> {
  must(await db.from("collections").delete().eq("id", id).select("id"));
}

export async function documentCollectionIds(db: Db, documentId: string): Promise<string[]> {
  const rows = must(await db.from("document_collections").select("collection_id").eq("document_id", documentId)) as { collection_id: string }[];
  return rows.map((r) => r.collection_id);
}

export async function setDocumentCollections(db: Db, documentId: string, collectionIds: string[]): Promise<void> {
  const current = new Set(await documentCollectionIds(db, documentId));
  const wanted = new Set(collectionIds);
  const add = [...wanted].filter((id) => !current.has(id));
  const remove = [...current].filter((id) => !wanted.has(id));
  if (add.length) must(await db.from("document_collections").insert(add.map((collection_id) => ({ document_id: documentId, collection_id }))).select("document_id"));
  if (remove.length) must(await db.from("document_collections").delete().eq("document_id", documentId).in("collection_id", remove).select("document_id"));
}
