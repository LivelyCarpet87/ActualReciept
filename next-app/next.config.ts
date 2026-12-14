import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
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
