import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  outputFileTracingIncludes: {
    "/api/payment-batch-receipts/*/pdf": ["./public/fonts/Source*.ttf"],
    "/api/payment-batches/*/notice/pdf": ["./public/fonts/DejaVuSans.ttf"],
    "/api/payment-batches/notice/pdf": ["./public/fonts/DejaVuSans.ttf"],
    "/api/tuition-receipts/*/pdf": ["./public/fonts/Source*.ttf"],
    "/api/classes/[id]/tuition-notice/pdf": ["./public/fonts/DejaVuSans.ttf"],
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
};

export default nextConfig;
