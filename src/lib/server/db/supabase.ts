/**
 * Server-only Supabase access with the secret key (bypasses RLS). Never import this from a client
 * component and never give the key a NEXT_PUBLIC_ prefix. Errors name the host, never the key.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { DbError, type RunStore } from "./repository.ts";

export const DB_ENV_VARS = ["SUPABASE_URL", "SUPABASE_SECRET_KEY"] as const;

/** Names of required DB variables that are missing or empty. */
export function missingDbEnv(env: Record<string, string | undefined>): string[] {
  return DB_ENV_VARS.filter((name) => !env[name]?.trim());
}

/** Creates the client; makes no network call. Throws naming missing variables, not their values. */
export function createServerDb(env: Record<string, string | undefined>): SupabaseClient {
  const missing = missingDbEnv(env);
  if (missing.length) throw new DbError(`${missing.join(" / ")} not set (see .env.example)`);
  return createClient(env.SUPABASE_URL!, env.SUPABASE_SECRET_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Host of the configured DB, safe to print. */
export function dbHost(env: Record<string, string | undefined>): string {
  try {
    return new URL(env.SUPABASE_URL ?? "").host;
  } catch {
    return "invalid SUPABASE_URL";
  }
}

function fail(action: string, error: { message: string; code?: string }): never {
  throw new DbError(`${action}: ${error.message}${error.code ? ` (${error.code})` : ""}`);
}

export function supabaseRunStore(db: SupabaseClient): RunStore {
  return {
    async findQuestion(title, deadline) {
      const { data, error } = await db
        .from("questions")
        .select("id")
        .eq("title_key", title.toLowerCase())
        .eq("deadline", deadline)
        .limit(1)
        .maybeSingle();
      if (error) fail("Finding the question failed", error);
      return data ? { id: String(data.id) } : null;
    },
    async insertQuestion(row) {
      const { data, error } = await db.from("questions").insert(row).select("id").single();
      if (error) fail("Saving the question failed", error);
      return { id: String(data.id) };
    },
    async insertDossier(row) {
      const { data, error } = await db.from("dossiers").insert(row).select("id").single();
      if (error) fail("Saving the dossier failed", error);
      return { id: String(data.id) };
    },
    async insertForecasts(rows) {
      const { data, error } = await db.from("ai_forecasts").insert(rows).select("id");
      if (error) fail("Saving the forecasts failed", error);
      return (data ?? []).map((r) => ({ id: String(r.id) }));
    },
    async insertPredictions(rows) {
      const { data, error } = await db.from("ai_predictions").insert(rows).select("id");
      if (error) fail("Saving the predictions failed", error);
      return (data ?? []).map((r) => ({ id: String(r.id) }));
    },
  };
}
