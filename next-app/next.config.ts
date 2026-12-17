import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Cache Components (PPR) validates every route that touches request-time
  // state (our auth gate) at build time; the classic dynamic-rendering model
  // is what these per-user pages want. Revisit when adopting-partial-prefetching
  // guidance stabilizes for this Next minor.
  cacheComponents: false,
  partialPrefetching: false,
  allowedDevOrigins: ['10.10.30.130', 'localhost'],
  turbopack: {
    root: process.cwd(),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // The server runtime must require @actual-app/api through Node resolution, not
  // the bundler: the package resolves its migrations dir via __dirname, which a
  // bundled virtual path breaks (ENOENT scandir '.../dist/migrations').
  serverExternalPackages: ['@actual-app/api'],
};

export default nextConfig;
