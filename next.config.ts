import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Always inline the demo flag as "true" or "false", so in a production build every demo-only
  // branch (demo sign-in buttons, "Reset demo data") is a constant false and is left out of the bundle.
  env: { NEXT_PUBLIC_DEMO_MODE: process.env.NEXT_PUBLIC_DEMO_MODE === "true" ? "true" : "false" },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    root: process.cwd(),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
