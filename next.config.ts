import type { NextConfig } from "next";
import { MCP_HOST } from "./lib/mcp";

export function securityHeaders(nodeEnv: string | undefined = process.env.NODE_ENV) {
  const development = nodeEnv === "development";
  const scriptSrc = ["'self'", "'unsafe-inline'"];
  const connectSrc = ["'self'"];
  if (development) {
    scriptSrc.push("'unsafe-eval'", "https://va.vercel-scripts.com");
    connectSrc.push("https://va.vercel-scripts.com");
  }
  const contentSecurityPolicy = [
    "default-src 'self'",
    `script-src ${scriptSrc.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src ${connectSrc.join(" ")}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");

  return [
    {
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
        { key: "Content-Security-Policy", value: contentSecurityPolicy },
      ],
    },
  ];
}

/** Host-scoped beforeFiles rewrites for the public MCP subdomain. */
export function mcpHostRewrites() {
  return [
    {
      source: "/",
      has: [{ type: "host" as const, value: MCP_HOST }],
      destination: "/api/mcp",
    },
    {
      source: "/mcp",
      has: [{ type: "host" as const, value: MCP_HOST }],
      destination: "/api/mcp",
    },
  ];
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  experimental: {
    serverActions: {
      bodySizeLimit: "4mb",
    },
  },
  async headers() {
    return securityHeaders();
  },
  async rewrites() {
    return {
      beforeFiles: mcpHostRewrites(),
    };
  },
};

export default nextConfig;
