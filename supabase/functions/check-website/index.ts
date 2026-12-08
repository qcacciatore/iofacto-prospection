// Étape 2 : DNS + HTTP -> no_site / parked / has_site.
import { denoResolver } from "../_shared/dns.ts";
import { mapLimit } from "../_shared/http.ts";
import { authorizeCron, json, loadSettings, serviceClient } from "../_shared/supabase.ts";
import { checkWebsite, Fingerprint } from "../_shared/website.ts";

const CONCURRENCY = 10;
const MAX_ATTEMPTS = 3;

Deno.serve(async (req) => {
  const db = serviceClient();
  const denied = await authorizeCron(req, db);
  if (denied) return denied;
  const settings = await loadSettings(db);

  const { data: fps, error: fpErr } = await db.from("parking_fingerprints")
    .select("provider, kind, pattern").eq("enabled", true);
  if (fpErr) return json({ error: fpErr.message }, 500);

  const { data: batch, error } = await db.rpc("claim_domains_for_check", { p_limit: settings.check_batch_size });
  if (error) return json({ error: error.message }, 500);

  const resolver = denoResolver();
  const counts: Record<string, number> = {};
  await mapLimit(batch ?? [], CONCURRENCY, async (d: { domain: string; check_attempts: number }) => {
    let status: string;
    let detail: Record<string, unknown>;
    let hasMx: boolean | null = null;
    try {
      const r = await checkWebsite(d.domain, { resolver, fetchFn: fetch, fingerprints: (fps ?? []) as Fingerprint[] });
      status = r.status;
      detail = r.detail;
      hasMx = r.hasMx;
    } catch (e) {
      status = "retry";
      detail = { reason: "exception", error: (e as Error).message };
    }
    if (status === "retry") {
      if (d.check_attempts < MAX_ATTEMPTS) {
        counts.retry = (counts.retry ?? 0) + 1;
        return; // le bail expire, le domaine sera repris
      }
      status = "error";
    }
    counts[status] = (counts[status] ?? 0) + 1;
    const { error: upErr } = await db.from("domains").update({
      site_status: status,
      site_detail: detail,
      has_mx: hasMx,
      checked_at: new Date().toISOString(),
      check_claimed_at: null,
    }).eq("domain", d.domain);
    if (upErr) console.error(d.domain, upErr.message);
  });

  return json({ ok: true, processed: batch?.length ?? 0, counts });
});
