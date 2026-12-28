import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@replay4d/contracts", "three"],
};

export default nextConfig;
