import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@pisolite/shared"],
  serverExternalPackages: ["@electric-sql/pglite", "postgres"],
};

export default nextConfig;
