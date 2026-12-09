import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";

export function serviceClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL");
  // Nouvelles clés (sb_secret_…) si disponibles, sinon clé service_role historique.
  let key: string | undefined;
  try {
    key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
  } catch { /* ignore */ }
  key ??= Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_URL / clé secrète manquantes");
  return createClient(url, key, { auth: { persistSession: false } });
}

/**
 * Les étapes du pipeline ne sont appelables que par pg_cron : l'en-tête
 * x-cron-secret est comparé (en base, à temps constant) au secret généré
 * dans Supabase Vault. Aucun secret à recopier à la main.
 */
export async function authorizeCron(req: Request, db: SupabaseClient): Promise<Response | null> {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  const got = req.headers.get("x-cron-secret") ?? "";
  if (got.length < 32) return json({ error: "unauthorized" }, 401);
  const { data, error } = await db.rpc("verify_cron_secret", { p_secret: got });
  if (error || data !== true) return json({ error: "unauthorized" }, 401);
  return null;
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

export async function audit(
  db: SupabaseClient,
  event: string,
  payload: Record<string, unknown>,
  ref: { lead_id?: string | null; domain?: string | null } = {},
) {
  const { error } = await db.from("audit_log").insert({ event, payload, lead_id: ref.lead_id ?? null, domain: ref.domain ?? null });
  if (error) console.error("audit_log", error.message);
}

export async function loadSettings(db: SupabaseClient) {
  const { data, error } = await db.from("settings").select("*").single();
  if (error) throw new Error("settings: " + error.message);
  return data as {
    match_threshold: number;
    match_ambiguity_margin: number;
    recent_company_months: number;
    exclude_ei_without_trade_name: boolean;
    exclude_associations: boolean;
    keep_employer_associations: boolean;
    exclude_sci: boolean;
    exclude_real_estate: boolean;
    check_batch_size: number;
    match_batch_size: number;
    contact_batch_size: number;
  };
}
