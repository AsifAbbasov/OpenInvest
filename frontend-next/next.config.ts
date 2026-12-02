import type { NextConfig } from "next";
import { validateDemoBuildEnvironment } from "./src/features/demo/serverDemoConfig";

validateDemoBuildEnvironment(process.env);
const isDemoBuild = process.env.NEXT_PUBLIC_OPENINVEST_DEMO_BUILD === "1";

const documentSecurityHeaders = [
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'",
  },
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // Demo-only Next 16 proxy/trailing-slash controls. NOT a wire-level ingress proof.
  ...(isDemoBuild ? { skipTrailingSlashRedirect: true, skipProxyUrlNormalize: true } : {}),
  async headers() {
    return [
      {
        // Keep document-only anti-framing policy off immutable Next static assets.
        source: "/((?!_next/static|_next/image|favicon.ico).*)",
        headers: documentSecurityHeaders,
      },
    ];
  },
  turbopack: {
    root: process.cwd(),
  },
};

export default nextConfig;
