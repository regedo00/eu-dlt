import "server-only";
import { createClient } from "@supabase/supabase-js";
import { publicEnv } from "./env";

// A stateless publishable client for public reads. It reads no cookies, so the
// result does not depend on who is signed in and can be cached across requests.
// The secret key is not read here.
export function createPublicClient() {
  const env = publicEnv();
  if (!env) return null;
  return createClient(env.url, env.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
