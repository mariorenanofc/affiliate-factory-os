import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  images: {
    unoptimized: true,
  },
  env: {
    NEXT_PUBLIC_API_URL:
      process.env.NEXT_API_BASE ||
      process.env.NEXT_PUBLIC_API_BASE ||
      process.env.NEXT_PUBLIC_API_URL ||
      "http://localhost:8000",
    NEXT_MEDIA_WORKER_URL:
      process.env.NEXT_MEDIA_WORKER_URL || "",
  },
};

export default nextConfig;
