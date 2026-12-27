import { handleMcpRequest } from "@/lib/mcp-server/handle-request";
import type { AnonClient } from "@/lib/mcp-server/anon-db";
import { createPublicClient } from "@/lib/supabase/public";

export const dynamic = "force-dynamic";

const rateLimitEnv = {
  get(name: string): string | undefined {
    return process.env[name];
  },
};

function getClient(): AnonClient | null {
  const client = createPublicClient();
  return client as AnonClient | null;
}

async function handle(request: Request): Promise<Response> {
  return handleMcpRequest(request, {
    getClient,
    env: rateLimitEnv,
    // Vercel sets x-vercel-forwarded-for; Supabase Edge Function must not trust it.
    trustVercelHeader: true,
  });
}

export async function GET(request: Request): Promise<Response> {
  return handle(request);
}

export async function POST(request: Request): Promise<Response> {
  return handle(request);
}

export async function DELETE(request: Request): Promise<Response> {
  return handle(request);
}

export async function OPTIONS(): Promise<Response> {
  return handle(new Request("http://localhost/api/mcp", { method: "OPTIONS" }));
}
