import "server-only";
import { createHmac } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { publicEnv } from "./env";

export function createSecretClient() {
  const env = publicEnv();
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!env || !key) {
    throw new Error("SUPABASE_SECRET_KEY is not set");
  }
  return createClient(env.url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** A server-only salt for one purpose. The key cannot be recovered from it. */
export function secretDerivedSalt(purpose: string): string {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) throw new Error("SUPABASE_SECRET_KEY is not set");
  return createHmac("sha256", key).update(purpose).digest("hex");
}
