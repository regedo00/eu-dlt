import { type NextRequest, NextResponse } from "next/server";
import { MCP_HOST } from "@/lib/mcp";
import { updateSession } from "@/lib/supabase/proxy";

function requestHost(request: NextRequest): string {
  const host = request.headers.get("host") ?? "";
  return host.split(":")[0]?.toLowerCase() ?? "";
}

function isMcpApiPath(pathname: string): boolean {
  return pathname === "/api/mcp" || pathname.startsWith("/api/mcp/");
}

function isMcpHostPath(pathname: string): boolean {
  return pathname === "/" || pathname === "/mcp" || isMcpApiPath(pathname);
}

export async function proxy(request: NextRequest) {
  const host = requestHost(request);
  const path = request.nextUrl.pathname;

  // Custom MCP subdomain: only the endpoint paths, never the public site HTML.
  if (host === MCP_HOST) {
    if (isMcpHostPath(path)) {
      return NextResponse.next();
    }
    return NextResponse.redirect("https://www.eu-dlt.com", 307);
  }

  // Main site: skip Supabase session work on the MCP API route.
  if (isMcpApiPath(path)) {
    return NextResponse.next();
  }

  return updateSession(request);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
