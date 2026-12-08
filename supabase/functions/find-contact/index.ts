// Étape 4 : email professionnel (RDAP personne morale, sinon contact@ si MX).
import { findContact } from "../_shared/contact.ts";
import { denoResolver } from "../_shared/dns.ts";
import { sleep } from "../_shared/http.ts";
import { authorizeCron, json, loadSettings, serviceClient } from "../_shared/supabase.ts";

const MAX_ATTEMPTS = 3;
const RDAP_DELAY_MS = 1000; // politesse envers le RDAP Afnic

Deno.serve(async (req) => {
  const db = serviceClient();
  const denied = await authorizeCron(req, db);
  if (denied) return denied;
  const s = await loadSettings(db);

  const { data: batch, error } = await db.rpc("claim_leads_for_contact", { p_limit: s.contact_batch_size });
  if (error) return json({ error: error.message }, 500);

  const resolver = denoResolver();
  const counts: Record<string, number> = {};
  for (const lead of (batch ?? []) as { id: string; domain: string; contact_attempts: number; match_detail: Record<string, unknown> }[]) {
    const out = await findContact(lead.domain, { resolver, fetchFn: fetch });
    let update: Record<string, unknown>;

    if (out.ok) {
      // R6 : inutile de qualifier un destinataire opposé
      const { data: suppressed } = await db.rpc("is_suppressed", { p_email: out.email, p_domain: lead.domain });
      update = suppressed
        ? { status: "rejected", reject_reason: "opposition" }
        : { status: "qualified", contact_email: out.email, contact_source: out.source };
      counts[suppressed ? "opposition" : out.source] = (counts[suppressed ? "opposition" : out.source] ?? 0) + 1;
    } else if (out.reason === "retry" && lead.contact_attempts < MAX_ATTEMPTS) {
      counts.retry = (counts.retry ?? 0) + 1;
      await sleep(RDAP_DELAY_MS);
      continue;
    } else {
      update = { status: "rejected", reject_reason: "no_contact" };
      counts.no_contact = (counts.no_contact ?? 0) + 1;
    }

    const { error: upErr } = await db.from("leads")
      .update({ ...update, contact_claimed_at: null, match_detail: { ...lead.match_detail, contact: out.detail } })
      .eq("id", lead.id).eq("status", "new");
    if (upErr) console.error(lead.domain, upErr.message);
    await sleep(RDAP_DELAY_MS);
  }
  return json({ ok: true, processed: batch?.length ?? 0, counts });
});
