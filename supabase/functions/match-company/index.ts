// Étape 3 : rattachement SIREN via l'API Recherche d'entreprises.
import { pickCompany, searchCandidates } from "../_shared/company.ts";
import { sleep } from "../_shared/http.ts";
import { authorizeCron, json, loadSettings, serviceClient } from "../_shared/supabase.ts";

const MAX_ATTEMPTS = 5; // doit rester aligné sur claim_domains_for_match
const DELAY_MS = 250; // ~4 req/s, sous la limite publique de 7 req/s
// L'appel pg_net coupe à 150 s : on s'arrête bien avant et on rend les domaines non traités.
const TIME_BUDGET_MS = 50_000; // + pire cas d'un domaine (3 requêtes × 3 essais × 8 s + attentes) ≈ 95 s < 150 s

Deno.serve(async (req) => {
  const db = serviceClient();
  const denied = await authorizeCron(req, db);
  if (denied) return denied;
  const s = await loadSettings(db);
  const settings = {
    threshold: Number(s.match_threshold),
    ambiguityMargin: Number(s.match_ambiguity_margin),
    recentMonths: s.recent_company_months,
    excludeEiWithoutTradeName: s.exclude_ei_without_trade_name,
    excludeAssociations: s.exclude_associations,
    keepEmployerAssociations: s.keep_employer_associations,
    excludeSci: s.exclude_sci,
    excludeRealEstate: s.exclude_real_estate,
  };

  const { data: batch, error } = await db.rpc("claim_domains_for_match", { p_limit: s.match_batch_size });
  if (error) return json({ error: error.message }, 500);

  const started = Date.now();
  const counts: Record<string, number> = {};
  const items = (batch ?? []) as { domain: string; registered_at: string; match_attempts: number }[];
  let done = 0;
  for (const d of items) {
    if (Date.now() - started > TIME_BUDGET_MS) break;
    done++;
    let row: Record<string, unknown>;
    try {
      const { results, queries } = await searchCandidates(d.domain);
      const picked = pickCompany(d.domain, results, settings, new Date(d.registered_at + "T00:00:00Z"));
      const out = { ...picked, detail: { ...picked.detail, queries } } as typeof picked;
      row = out.ok
        ? { domain: d.domain, status: "new", ...out.lead, match_detail: out.detail }
        : { domain: d.domain, status: "rejected", reject_reason: out.reason, match_detail: out.detail };
      counts[out.ok ? "matched" : out.reason] = (counts[out.ok ? "matched" : out.reason] ?? 0) + 1;
    } catch (e) {
      // erreur API : on réessaiera (bail), puis on abandonne sans créer de lead
      counts.api_error = (counts.api_error ?? 0) + 1;
      if (d.match_attempts >= MAX_ATTEMPTS) {
        row = { domain: d.domain, status: "rejected", reject_reason: "match_api_error", match_detail: { error: (e as Error).message } };
      } else {
        await sleep(DELAY_MS);
        continue;
      }
    }
    // unique(domain) : un second passage concurrent échoue proprement
    const { error: insErr } = await db.from("leads").insert(row);
    if (insErr && !insErr.message.includes("duplicate")) console.error(d.domain, insErr.message);
    await sleep(DELAY_MS);
  }
  const leftover = items.slice(done).map((d) => d.domain);
  if (leftover.length) {
    const { error: relErr } = await db.rpc("release_domains_for_match", { p_domains: leftover });
    if (relErr) console.error("release", relErr.message);
  }
  return json({ ok: true, claimed: items.length, processed: done, released: leftover.length, counts });
});
