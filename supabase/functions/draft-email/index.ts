// Étape 5 : rédaction des brouillons (statut qualified -> pending_review, R11).
// Le LLM (Mistral) ne fournit que l'accroche ; le template est fixe et la base
// ajoute le pied de message légal + le lien de désinscription (trigger drafts_guard).
import { renderDraft, validateLlmOutput } from "../_shared/draft.ts";
import { generateHook, LlmError } from "../_shared/mistral.ts";
import { audit, authorizeCron, json, serviceClient } from "../_shared/supabase.ts";

const TIME_BUDGET_MS = 100_000;

Deno.serve(async (req) => {
  const db = serviceClient();
  const denied = await authorizeCron(req, db);
  if (denied) return denied;

  const apiKey = Deno.env.get("MISTRAL_API_KEY");
  if (!apiKey) return json({ ok: true, skipped: "MISTRAL_API_KEY absent" });
  const { data: missing } = await db.rpc("sender_settings_missing");
  if (Array.isArray(missing) && missing.length) return json({ ok: true, skipped: "identité expéditeur incomplète", missing });

  const { data: s, error: sErr } = await db.from("settings")
    .select("draft_batch_size, llm_model, sender_name, sender_title, cta_url").single();
  if (sErr) return json({ error: sErr.message }, 500);

  const { data: batch, error } = await db.rpc("claim_leads_for_draft", { p_limit: s.draft_batch_size });
  if (error) return json({ error: error.message }, 500);

  const started = Date.now();
  const counts: Record<string, number> = {};
  const bump = (k: string) => (counts[k] = (counts[k] ?? 0) + 1);

  let stop = false;
  for (const lead of (batch ?? []) as {
    id: string; domain: string; company_name: string | null; naf_code: string | null; naf_label: string | null;
    company_created_at: string | null; contact_email: string; draft_attempts: number;
  }[]) {
    if (stop || Date.now() - started > TIME_BUDGET_MS) {
      await db.rpc("release_lead_for_draft", { p_lead_id: lead.id, p_error: stop ? "lot interrompu" : "budget temps", p_refund: true });
      bump("released");
      continue;
    }
    // R6 : aucune rédaction pour un destinataire opposé entre-temps.
    const { data: suppressed } = await db.rpc("is_suppressed", { p_email: lead.contact_email, p_domain: lead.domain });
    if (suppressed) {
      await db.from("leads").update({ status: "rejected", reject_reason: "opposition", draft_claimed_at: null })
        .eq("id", lead.id).eq("status", "qualified");
      bump("opposition");
      continue;
    }

    try {
      const { data: offer, error: oErr } = await db.rpc("offer_for_naf", { p_naf: lead.naf_code });
      if (oErr || !offer?.offer) throw new LlmError("offre introuvable : " + (oErr?.message ?? "aucune"), false);

      const out = await generateHook(lead, { apiKey, model: s.llm_model });
      const checked = validateLlmOutput(out.raw, lead.domain);
      if (!checked.ok) throw new LlmError("sortie refusée : " + checked.errors.join(", "), true);

      const { subject, core } = renderDraft(lead, checked.value, offer.offer, s);
      const { error: saveErr } = await db.rpc("save_generated_draft", {
        p_lead_id: lead.id,
        p_subject: subject,
        p_core: core,
        p_payload: { ...checked.value, model: out.model, offer_prefix: offer.naf_prefix, usage: out.usage },
      });
      if (saveErr) throw new LlmError("enregistrement : " + saveErr.message, false);
      bump("drafted");
    } catch (e) {
      const msg = (e as Error).message;
      const authError = /HTTP (401|403)/.test(msg);
      console.error(lead.domain, msg);
      await db.rpc("release_lead_for_draft", { p_lead_id: lead.id, p_error: msg, p_refund: authError });
      bump(authError ? "auth_error" : e instanceof LlmError && e.retryable ? "retry" : "failed");
      // Clé invalide : inutile d'insister sur le reste du lot.
      if (authError) {
        await audit(db, "draft:llm_auth_error", { error: msg.slice(0, 200) });
        stop = true;
      }
    }
  }
  return json({ ok: true, claimed: batch?.length ?? 0, counts });
});
