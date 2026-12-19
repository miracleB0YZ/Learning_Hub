// Runs a command with the LOCAL Supabase stack's URL and keys in the
// environment. Refuses to run against anything that is not localhost, so
// integration tests can never touch the production project.
//
// Usage: node scripts/with-local-supabase.mjs [--app] <command> [...args]
//   --app  also points the app itself (NEXT_PUBLIC_SUPABASE_*) at the local
//          stack, overriding .env / .env.local for this one command.
import { execFileSync, spawnSync } from "node:child_process";

const out = execFileSync("npx", ["supabase", "status", "-o", "env"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32" });
const env = Object.fromEntries(
  out
    .split(/\r?\n/)
    .map((l) => l.match(/^([A-Z_]+)="?(.*?)"?$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);

const url = env.API_URL;
if (!url || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) {
  console.error("Local Supabase is not running (start it with `npx supabase start`). Refusing to continue.");
  process.exit(1);
}

let argv = process.argv.slice(2);
const asApp = argv[0] === "--app";
if (asApp) argv = argv.slice(1);
const [cmd, ...args] = argv;
const publishable = env.PUBLISHABLE_KEY ?? env.ANON_KEY;
const result = spawnSync(cmd, args, {
  stdio: "inherit",
  shell: process.platform === "win32",
  env: {
    ...process.env,
    LOCAL_SUPABASE_URL: url,
    LOCAL_SUPABASE_PUBLISHABLE_KEY: publishable,
    ...(asApp ? { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishable } : {}),
    LOCAL_SUPABASE_SECRET_KEY: env.SECRET_KEY ?? env.SERVICE_ROLE_KEY,
    LOCAL_MAILPIT_URL: env.MAILPIT_URL ?? env.INBUCKET_URL ?? "",
  },
});
process.exit(result.status ?? 1);
