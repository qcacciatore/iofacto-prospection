import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";

export function serviceClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY manquants");
  return createClient(url, key, { auth: { persistSession: false } });
}

/** Comparaison à temps constant. */
function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

/** Les étapes du pipeline ne sont appelables que par pg_cron (en-tête x-cron-secret). */
export function authorizeCron(req: Request): Response | null {
  const expected = Deno.env.get("CRON_SECRET");
  const got = req.headers.get("x-cron-secret") ?? "";
  if (!expected || expected.length < 32 || !safeEqual(got, expected)) {
    return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
  }
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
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
    check_batch_size: number;
    match_batch_size: number;
    contact_batch_size: number;
  };
}
