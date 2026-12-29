import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { env, HttpError } from "./http.ts";

/** Service-role client: bypasses RLS, so only use it after checking who is asking. */
export function admin(): SupabaseClient {
  return createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
}

/** Resolves the signed-in student from the request's JWT. */
export async function requireUser(req: Request): Promise<{ id: string }> {
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Sign in first.");
  const { data, error } = await admin().auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, "Your session has expired. Sign in again.");
  return { id: data.user.id };
}

export async function logActivity(db: SupabaseClient, userId: string, kind: string, title: string, detail?: string) {
  const { error } = await db.from("activity").insert({ user_id: userId, kind, title, detail: detail ?? null });
  if (error) console.error("activity log failed", error);
}
