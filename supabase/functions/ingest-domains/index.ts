// Étape 1 : ingestion des listes quotidiennes Afnic (.fr).
// Idempotent : rejoue les 7 derniers jours disponibles, ON CONFLICT DO NOTHING.
import { AFNIC_RETENTION_DAYS, afnicDailyFileName, afnicDailyUrl, parseAfnicDaily } from "../_shared/afnic.ts";
import { USER_AGENT } from "../_shared/http.ts";
import { audit, authorizeCron, json, serviceClient } from "../_shared/supabase.ts";

const CHUNK = 1000;

Deno.serve(async (req) => {
  const db = serviceClient();
  const denied = await authorizeCron(req, db);
  if (denied) return denied;
  const report: Record<string, unknown>[] = [];

  for (let back = AFNIC_RETENTION_DAYS - 1; back >= 1; back--) {
    const day = new Date(Date.now() - back * 86_400_000);
    const file = afnicDailyFileName(day);
    const source = `afnic:${file}`;

    // déjà ingéré entièrement ?
    const { count } = await db.from("audit_log").select("id", { count: "exact", head: true })
      .eq("event", "afnic_ingested").eq("payload->>source", source);
    if ((count ?? 0) > 0) continue;

    try {
      const res = await fetch(afnicDailyUrl(day), {
        headers: { "user-agent": USER_AGENT },
        signal: AbortSignal.timeout(30_000),
      });
      if (res.status === 404) {
        report.push({ file, status: "not_published" });
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const parsed = parseAfnicDaily(await res.text());

      let inserted = 0;
      for (let i = 0; i < parsed.domains.length; i += CHUNK) {
        const rows = parsed.domains.slice(i, i + CHUNK).map((domain) => ({
          domain,
          source,
          registered_at: parsed.createdOn,
        }));
        const { data, error } = await db.from("domains")
          .upsert(rows, { onConflict: "domain", ignoreDuplicates: true })
          .select("domain");
        if (error) throw new Error(error.message);
        inserted += data?.length ?? 0;
      }
      await audit(db, "afnic_ingested", { source, created_on: parsed.createdOn, total: parsed.domains.length, inserted });
      report.push({ file, total: parsed.domains.length, inserted });
    } catch (e) {
      report.push({ file, error: (e as Error).message });
      await audit(db, "afnic_ingest_error", { source, error: (e as Error).message });
    }
  }
  return json({ ok: true, report });
});
