// Production smoke test for the single-owner Supabase project.
//
// Run:  npm run test:supabase
//
// Needs only the publishable key from .env.local (or .env). It never signs
// up, never signs in anonymously, and never needs a second user. Cross-user
// isolation is proven by `npm run test:db` with simulated identities.
//
// Optional owner checks: put OWNER_EMAIL and OWNER_PASSWORD in
// .env.test.local (git-ignored). The test then signs in as the owner, writes
// and reads a temporary subject and a tiny generated PDF, and removes both.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const ownerEmail = process.env.OWNER_EMAIL;
const ownerPassword = process.env.OWNER_PASSWORD;
const BUCKET = "documents";
const MARK = `__smoke-test__ ${new Date().toISOString()}`;

const client = () => createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

// A minimal one-page PDF generated here, so no real document is ever uploaded.
function syntheticPdf() {
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  offsets.forEach((off) => (body += `${String(off).padStart(10, "0")} 00000 n \n`));
  body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Blob([body], { type: "application/pdf" });
}

describe("configuration", () => {
  test("uses a publishable key, never a secret key", () => {
    assert.ok(url, "NEXT_PUBLIC_SUPABASE_URL is missing");
    assert.ok(key, "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is missing");
    assert.ok(!key.startsWith("sb_secret_"), "A SECRET key is in a NEXT_PUBLIC_ variable. Rotate it now.");
    assert.ok(key.startsWith("sb_publishable_"), "Expected a key starting with sb_publishable_");
    assert.match(url, /^https:\/\//);
  });

  let settings;
  test("project is reachable and accepts the key", async () => {
    const res = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } });
    assert.equal(res.status, 200, `Auth settings returned HTTP ${res.status}. Check the URL and key.`);
    settings = await res.json();
  });

  test("public sign-ups are disabled", () => {
    assert.ok(settings, "settings not loaded");
    assert.equal(
      settings.disable_signup,
      true,
      "Sign-ups are open. Turn off Authentication → Sign In / Providers → Allow new users to sign up.",
    );
  });

  test("anonymous sign-ins are disabled", () => {
    assert.ok(settings, "settings not loaded");
    assert.notEqual(
      settings.external?.anonymous_users,
      true,
      "Anonymous sign-ins are on. Turn them off under Authentication → Sign In / Providers.",
    );
  });
});

describe("signed-out visitor", () => {
  for (const table of ["subjects", "documents", "profiles"]) {
    test(`cannot read ${table}`, async () => {
      const { data, error } = await client().from(table).select("*").limit(1);
      assert.ok(error, `Signed-out visitors could read ${table}: ${JSON.stringify(data)}`);
      assert.notEqual(error.code, "PGRST205", `Table ${table} not found. Apply supabase/migrations first.`);
      assert.equal(error.code, "42501", `Expected permission denied, got ${error.code}: ${error.message}`);
    });
  }

  test("cannot list, download or upload files", async () => {
    const c = client();
    const list = await c.storage.from(BUCKET).list("", { limit: 10 });
    assert.equal(list.data?.length ?? 0, 0, "Signed-out visitors can list stored files!");

    const dl = await c.storage.from(BUCKET).download(`${randomUUID()}/probe.pdf`);
    assert.ok(dl.error, "Download should fail for signed-out visitors");

    const up = await c.storage
      .from(BUCKET)
      .upload(`${randomUUID()}/probe.pdf`, syntheticPdf(), { contentType: "application/pdf" });
    assert.ok(up.error, "Signed-out visitors can upload files!");
  });

  test("the bucket is not public", async () => {
    const { data } = client().storage.from(BUCKET).getPublicUrl(`${randomUUID()}/probe.pdf`);
    const res = await fetch(data.publicUrl);
    assert.notEqual(res.status, 200);
    const body = await res.text();
    assert.ok(!/^%PDF-/.test(body));
  });
});

describe("owner", { skip: !ownerEmail && "set OWNER_EMAIL and OWNER_PASSWORD in .env.test.local to run" }, () => {
  const c = client();
  let ownerId;
  let subjectId;
  let objectPath;

  after(async () => {
    if (objectPath) await c.storage.from(BUCKET).remove([objectPath]);
    if (subjectId) await c.from("subjects").delete().eq("id", subjectId);
    await c.auth.signOut();
  });

  test("can sign in", async () => {
    const { data, error } = await c.auth.signInWithPassword({ email: ownerEmail, password: ownerPassword });
    assert.ifError(error);
    ownerId = data.user.id;
  });

  test("sees exactly their own profile", async () => {
    const { data, error } = await c.from("profiles").select("id");
    assert.ifError(error);
    assert.deepEqual(data.map((r) => r.id), [ownerId]);
  });

  test("can write, read and delete a temporary subject", async () => {
    const ins = await c.from("subjects").insert({ name: MARK, learning_area: "engineering" }).select().single();
    assert.ifError(ins.error);
    assert.equal(ins.data.user_id, ownerId);
    subjectId = ins.data.id;

    const read = await c.from("subjects").select("id").eq("id", subjectId);
    assert.ifError(read.error);
    assert.equal(read.data.length, 1);

    const del = await c.from("subjects").delete().eq("id", subjectId).select();
    assert.ifError(del.error);
    assert.equal(del.data.length, 1);
    subjectId = undefined;
  });

  test("can store and fetch a generated PDF in their private folder", async () => {
    objectPath = `${ownerId}/__smoke-test__-${Date.now()}.pdf`;
    const up = await c.storage.from(BUCKET).upload(objectPath, syntheticPdf(), { contentType: "application/pdf" });
    assert.ifError(up.error);

    const signed = await c.storage.from(BUCKET).createSignedUrl(objectPath, 60);
    assert.ifError(signed.error);
    const res = await fetch(signed.data.signedUrl);
    assert.equal(res.status, 200);
    assert.equal((await res.text()).slice(0, 5), "%PDF-");

    const outside = await c.storage
      .from(BUCKET)
      .upload(`${randomUUID()}/outside.pdf`, syntheticPdf(), { contentType: "application/pdf" });
    assert.ok(outside.error, "Owner could write outside their own folder");
  });

  test("the bucket rejects files that are not PDFs", async () => {
    const res = await c.storage
      .from(BUCKET)
      .upload(`${ownerId}/__smoke-test__.txt`, new Blob(["hello"], { type: "text/plain" }), { contentType: "text/plain" });
    assert.ok(res.error, "Bucket accepted a non-PDF upload");
  });
});
