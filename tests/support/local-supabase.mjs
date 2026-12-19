// A small local stand-in for Supabase, for tests on machines without Docker:
// PGlite with this project's real migrations and RLS, behind the parts of the
// REST, Auth and Storage API the app uses. Synthetic data only; nothing leaves the
// machine. It holds one database connection, so requests run one at a time.
//
// In tests:    const s = await startLocalSupabase();
// By hand:     node tests/support/local-supabase.mjs 54499
//              (any email and password sign in as the test owner)
import { createHmac, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const OWNER = "00000000-0000-4000-8000-00000000000a";
const EMAIL = "owner@local.test";

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const epoch = () => Math.floor(Date.now() / 1000);
function session() {
  const user = { id: OWNER, aud: "authenticated", role: "authenticated", email: EMAIL, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
  const head = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: OWNER, email: EMAIL, role: "authenticated", aud: "authenticated", exp: epoch() + 36000, iat: epoch(), session_id: OWNER })}`;
  const access_token = `${head}.${createHmac("sha256", "local").update(head).digest("base64url")}`;
  return { access_token, token_type: "bearer", expires_in: 36000, expires_at: epoch() + 36000, refresh_token: randomUUID(), user };
}

const ident = (s) => `"${s.replace(/"/g, "")}"`;
/** Splits on commas outside brackets and quotes. */
function split(s) {
  const out = [];
  let depth = 0, quoted = false, cur = "";
  for (const ch of s) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && ch === "(") depth++;
    if (!quoted && ch === ")") depth--;
    if (ch === "," && !depth && !quoted) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

const OPS = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=", ilike: "ilike" };
function condition(col, expr, params) {
  if (expr.startsWith("not.")) return `not (${condition(col, expr.slice(4), params)})`;
  const dot = expr.indexOf("."), op = expr.slice(0, dot), value = expr.slice(dot + 1);
  const bind = (x) => `$${params.push(x)}`;
  const c = `t.${ident(col)}`;
  if (op === "is") return `${c} is ${/^(null|true|false)$/.test(value) ? value : "null"}`;
  if (op === "in") return `${c}::text in (${split(value.slice(1, -1)).map((x) => bind(x.replace(/^"|"$/g, ""))).join(",") || "null"})`;
  if (op === "cs") return `${c} @> ${bind(value)}::text[]`;
  if (!OPS[op]) throw new Error(`Unsupported filter: ${op}`);
  if (op === "eq" || op === "neq") return `${c}::text ${OPS[op]} ${bind(value)}`;
  return `${c} ${OPS[op]} ${bind(op === "ilike" ? value.replace(/^"|"$/g, "") : value)}`;
}
function anyOf(s, params) {
  return `(${split(s.slice(1, -1)).map((t) => condition(t.slice(0, t.indexOf(".")), t.slice(t.indexOf(".") + 1), params)).join(" or ")})`;
}

const CHILD_KEY = { "boards.canvas_nodes": "board_id", "decks.flashcards": "deck_id", "collections.document_collections": "collection_id" };
const PARENT_KEY = { documents: "document_id", flashcards: "card_id", decks: "deck_id", notes: "note_id", annotations: "annotation_id" };
function columns(table, select) {
  return split(select || "*").map((raw) => {
    const c = raw.trim();
    const embed = c.match(/^(\w+)(?:!\w+)?\((.*)\)$/s);
    if (!embed) {
      if (c === "*") return "t.*";
      const [, alias, rest] = c.match(/^(?:(\w+):)?(.+)$/);
      const path = rest.match(/^(\w+)(->>?)(\w+)$/);
      const sql = path ? `t.${ident(path[1])} ${path[2]} '${path[3]}'` : `t.${ident(rest)}`;
      return `${sql} as ${ident(alias ?? path?.[3] ?? rest)}`;
    }
    const [, name, inner] = embed;
    if (inner === "count") return `(select json_build_array(json_build_object('count', count(*))) from ${ident(name)} c where c.${CHILD_KEY[`${table}.${name}`]} = t.id) as ${ident(name)}`;
    const on = name === "review_states" ? "card_id = t.id" : `id = t.${c.includes("!note_links_source") ? "source_note_id" : PARENT_KEY[name]}`;
    return `(select row_to_json(x) from (select ${inner} from ${ident(name)} where ${on}) x) as ${ident(name)}`;
  }).join(", ");
}

const pgArray = (list) => `{${list.map((x) => `"${String(x).replace(/[\\"]/g, "\\$&")}"`).join(",")}}`;

const RESERVED = new Set(["select", "order", "limit", "offset", "or", "and", "on_conflict", "columns"]);

export async function startLocalSupabase({ port = 0 } = {}) {
  const db = await PGlite.create();
  await db.exec(readFileSync(join(ROOT, "tests/db/supabase-stub.sql"), "utf8"));
  const dir = join(ROOT, "supabase/migrations");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    if (f.includes("single_owner_guard")) await db.query("insert into auth.users (id) values ($1)", [OWNER]);
    await db.exec(readFileSync(join(dir, f), "utf8"));
  }

  let queue = Promise.resolve();
  /** @type {(fn: () => Promise<any>) => Promise<any>} */
  const serial = (fn) => (queue = queue.catch(() => {}).then(fn));
  const asOwner = (fn) =>
    serial(async () => {
      await db.exec("begin; set local role authenticated");
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [OWNER]);
      try {
        const result = await fn();
        await db.exec("commit");
        return result;
      } catch (e) {
        await db.exec("rollback");
        throw e;
      }
    });

  /** "drop" saves the next function call but loses its reply, like a lost connection; "upload" loses one upload. */
  let fault = null;

  async function rpc(name, body) {
    const types = (await db.query("select a.name, format_type(a.type, null) as type from pg_proc p, unnest(p.proargnames, p.proargtypes::oid[]) as a(name, type) where p.proname = $1 and p.pronamespace = 'public'::regnamespace", [name])).rows;
    const params = [];
    const args = Object.entries(body).map(([k, v]) => {
      const type = types.find((t) => t.name === k)?.type;
      if (!type) throw Object.assign(new Error(`Could not find the function public.${name} with ${k}`), { code: "PGRST202" });
      params.push(v !== null && type === "jsonb" ? JSON.stringify(v) : v === null ? null : Array.isArray(v) ? pgArray(v) : String(v));
      return `${ident(k)} => $${params.length}::text::${type}`;
    });
    return asOwner(async () => (await db.query(`select public.${ident(name)}(${args.join(", ")}) as r`, params)).rows[0].r);
  }

  async function rest(method, table, url, headers, raw) {
    const params = [], where = [];
    for (const [k, v] of url.searchParams) {
      if (k === "or") where.push(anyOf(v, params));
      else if (!RESERVED.has(k)) where.push(condition(k, v, params));
    }
    const W = where.length ? ` where ${where.join(" and ")}` : "";
    const prefer = headers.prefer ?? "", select = url.searchParams.get("select"), t = ident(table);
    return asOwner(async () => {
      if (method === "GET" || method === "HEAD") {
        const order = url.searchParams.get("order");
        const by = order ? ` order by ${split(order).map((o) => { const [c, ...m] = o.split("."); return `t.${ident(c)}${m.includes("desc") ? " desc" : ""}${m.includes("nullslast") ? " nulls last" : ""}`; }).join(",")}` : "";
        const page = ` limit ${Math.min(1000, Number(url.searchParams.get("limit") ?? 1000))} offset ${Number(url.searchParams.get("offset") ?? 0)}`;
        const count = prefer.includes("count=") ? (await db.query(`select count(*)::int n from ${t} t${W}`, params)).rows[0].n : null;
        return { rows: (await db.query(`select ${columns(table, select)} from ${t} t${W}${by}${page}`, params)).rows, count };
      }
      if (method === "DELETE") return { rows: (await db.query(`delete from ${t} t${W} returning ${columns(table, select)}`, params)).rows };
      const body = JSON.parse(raw), list = Array.isArray(body) ? body : [body];
      const keys = [...new Set(list.flatMap(Object.keys))].map(ident);
      params.push(JSON.stringify(method === "PATCH" ? body : list));
      if (method === "PATCH")
        return { rows: (await db.query(`update ${t} t set ${keys.map((k) => `${k} = s.${k}`).join(",")} from jsonb_populate_record(null::${t}, $${params.length}::jsonb) s${W} returning ${columns(table, select)}`, params)).rows };
      const upsert = prefer.includes("merge-duplicates") ? ` on conflict (${(url.searchParams.get("on_conflict") ?? "id").split(",").map(ident).join(",")}) do update set ${keys.map((k) => `${k} = excluded.${k}`).join(",")}` : "";
      return { rows: (await db.query(`insert into ${t} as t (${keys.join(",")}) select ${keys.join(",")} from jsonb_populate_recordset(null::${t}, $${params.length}::jsonb)${upsert} returning ${columns(table, select)}`, params)).rows };
    });
  }

  /** Stored files by "<bucket>/<path>". Who may write or read is decided by the real bucket policies. */
  const files = new Map();
  async function storage(req, path, url, body) {
    const refuse = (status, error, message) => ({ status, body: { statusCode: String(status), error, message } });
    const signed = path.match(/^sign\/([^/]+)\/(.+)$/);
    if (req.method === "GET" && signed) {
      const f = files.get(`${signed[1]}/${decodeURIComponent(signed[2])}`);
      return f && url.searchParams.get("token") === "local" ? { status: 200, file: f } : refuse(404, "not_found", "Object not found");
    }
    const bucket = path.match(/^(?:sign\/)?([^/]+)/)[1];
    const settings = (await serial(() => db.query("select * from storage.buckets where id = $1", [bucket]))).rows[0];
    if (!settings) return refuse(404, "Bucket not found", "Bucket not found");
    if (req.method === "POST" && path.startsWith("sign/")) {
      const { paths } = JSON.parse(body.toString());
      const seen = new Set((await asOwner(() => db.query("select name from storage.objects where bucket_id = $1", [bucket]))).rows.map((r) => r.name));
      return { status: 200, body: paths.map((p) => (seen.has(p) ? { path: p, signedURL: `/object/sign/${bucket}/${p}?token=local`, error: null } : { path: p, signedURL: null, error: "Either the object does not exist or you do not have access to it" })) };
    }
    if (req.method === "DELETE") {
      const { prefixes } = JSON.parse(body.toString());
      const gone = (await asOwner(() => db.query("delete from storage.objects where bucket_id = $1 and name = any ($2) returning name", [bucket, prefixes]))).rows;
      gone.forEach((g) => files.delete(`${bucket}/${g.name}`));
      return { status: 200, body: gone };
    }
    const name = decodeURIComponent(path.slice(bucket.length + 1));
    const form = await new Response(body, { headers: { "content-type": req.headers["content-type"] } }).formData();
    const blob = [...form.values()].find((v) => typeof v !== "string");
    const data = Buffer.from(await blob.arrayBuffer());
    if (settings.allowed_mime_types && !settings.allowed_mime_types.includes(blob.type)) return refuse(415, "invalid_mime_type", `mime type ${blob.type} is not supported`);
    if (settings.file_size_limit && data.length > Number(settings.file_size_limit)) return refuse(413, "Payload too large", "The object exceeded the maximum allowed size");
    if (files.has(`${bucket}/${name}`)) return refuse(409, "Duplicate", "The resource already exists");
    await asOwner(() => db.query("insert into storage.objects (bucket_id, name) values ($1, $2)", [bucket, name]));
    files.set(`${bucket}/${name}`, { type: blob.type, data });
    return { status: 200, body: { Key: `${bucket}/${name}` } };
  }

  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bytes = Buffer.concat(chunks), raw = bytes.toString();
    const url = new URL(req.url, "http://localhost"), path = url.pathname;
    const cors = {
      "access-control-allow-origin": req.headers.origin ?? "*",
      "access-control-allow-headers": req.headers["access-control-request-headers"] ?? "*",
      "access-control-allow-methods": "GET,HEAD,POST,PATCH,DELETE,OPTIONS",
      "access-control-expose-headers": "*",
      "access-control-allow-credentials": "true",
    };
    const send = (status, body, extra = {}) => {
      res.writeHead(status, { ...cors, "content-type": "application/json", ...extra });
      res.end(body === undefined || req.method === "HEAD" ? "" : JSON.stringify(body));
    };
    try {
      if (req.method === "OPTIONS") return send(204);
      if (path === "/__fault") {
        fault = url.searchParams.get("kind");
        return send(200, { fault });
      }
      if (path === "/__sql") return send(200, (await serial(() => db.exec(raw))).at(-1)?.rows ?? []);
      if (path.startsWith("/auth/v1/token")) return send(200, session());
      if (path.startsWith("/auth/v1/user")) return send(200, session().user);
      if (path.startsWith("/auth/v1/")) return send(200, {});
      if (path.startsWith("/storage/v1/object/")) {
        if (fault === "offline" || (fault === "upload" && req.method === "POST" && !path.includes("/sign/"))) {
          if (fault === "upload") fault = null;
          return req.socket.destroy();
        }
        const out = await storage(req, path.slice("/storage/v1/object/".length), url, bytes);
        if (!out.file) return send(out.status, out.body);
        res.writeHead(200, { ...cors, "content-type": out.file.type, "content-length": out.file.data.length });
        return res.end(out.file.data);
      }
      const fn = path.match(/^\/rest\/v1\/rpc\/(\w+)$/)?.[1];
      if (fn) {
        const result = await rpc(fn, JSON.parse(raw || "{}"));
        // "drop" loses one reply; "offline" loses every reply until the fault is cleared.
        if (fault === "drop" || fault === "offline") {
          if (fault === "drop") fault = null;
          return req.socket.destroy();
        }
        return send(200, result);
      }
      const table = path.match(/^\/rest\/v1\/(\w+)$/)?.[1];
      if (!table) return send(404, { message: `No route ${path}` });
      const out = await rest(req.method, table, url, req.headers, raw);
      const range = { "content-range": `0-${Math.max(0, out.rows.length - 1)}/${out.count ?? "*"}` };
      if (/pgrst.object/.test(req.headers.accept ?? ""))
        return out.rows.length === 1 ? send(200, out.rows[0], range) : send(406, { code: "PGRST116", message: "Not one row", details: `The result contains ${out.rows.length} rows` });
      send(req.method === "POST" ? 201 : 200, out.rows, range);
    } catch (e) {
      send(400, { message: e.message, code: e.code ?? "XX000", details: null, hint: null });
    }
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    key: "sb_publishable_localtest",
    /**
     * Runs SQL as the database owner, outside RLS. For fixtures only.
     * @type {(text: string, params?: unknown[]) => Promise<any[]>}
     */
    sql: (text, params) => serial(async () => (await db.query(text, params)).rows),
    fault: (kind) => { fault = kind; },
    files,
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await db.close();
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const s = await startLocalSupabase({ port: Number(process.argv[2] ?? 54499) });
  console.log(`Local Supabase stand-in on ${s.url}`);
}
