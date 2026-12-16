import "server-only";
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
