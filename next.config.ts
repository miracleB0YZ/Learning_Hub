import type { NextConfig } from "next";

// Build-log check for the hosting dashboard: NEXT_PUBLIC_ values are baked
// in at build time, so report whether they were present. Names only.
if (process.env.NODE_ENV === "production" || process.env.VERCEL) {
  const has = (name: string) => Boolean(process.env[name]?.trim());
  console.log(
    `[learning-hub] Supabase env at build: NEXT_PUBLIC_SUPABASE_URL ${has("NEXT_PUBLIC_SUPABASE_URL") ? "set" : "MISSING"}, ` +
      `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ${has("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") ? "set" : "MISSING"}`,
  );
}

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
