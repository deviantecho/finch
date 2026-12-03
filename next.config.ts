import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  serverExternalPackages: ["pg"],
  headers() {
    if (!process.env.NEXT_PUBLIC_FINCH_GMAIL_CLIENT_ID?.trim()) return [];
    return [{
      source: "/",
      headers: [{ key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" }],
    }];
  },
};

export default nextConfig;
