import { test } from "node:test";
import assert from "node:assert/strict";
import { checkSupabasePublicEnv, cleanEnvValue } from "../../lib/supabase/env.ts";

const URL_ = "https://abcdefghijklmnop.supabase.co";
const KEY = "sb_publishable_example123";

test("accepts a publishable key and https URL", () => {
  assert.deepEqual(checkSupabasePublicEnv(URL_, KEY), { url: URL_, publishableKey: KEY });
});

test("tolerates quotes, spaces and trailing newlines from pasted values", () => {
  assert.deepEqual(checkSupabasePublicEnv(` "${URL_}/"\n`, `'${KEY}'\r\n`), { url: URL_, publishableKey: KEY });
  assert.equal(cleanEnvValue('  ""  '), undefined);
});

test("names the failing check without echoing values", () => {
  assert.throws(() => checkSupabasePublicEnv(undefined, KEY), /URL is not set/);
  assert.throws(() => checkSupabasePublicEnv(URL_, ""), /KEY is not set/);
  assert.throws(() => checkSupabasePublicEnv("abc.supabase.co", KEY), /not a valid URL/);
  assert.throws(() => checkSupabasePublicEnv("http://abc.supabase.co", KEY), /must use https/);
  assert.throws(() => checkSupabasePublicEnv(URL_, "eyJhbGciOi.x.y"), /legacy JWT/);
  assert.throws(() => checkSupabasePublicEnv(URL_, "sb_secret_zzz"), /secret key/);
  try {
    checkSupabasePublicEnv(URL_, "wrongkey");
  } catch (e) {
    assert.ok(!(e as Error).message.includes("wrongkey"));
  }
});
