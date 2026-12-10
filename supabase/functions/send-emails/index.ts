// Étape 6 : envoi (statut ready -> sent), au plus un message par appel.
// La base décide s'il est l'heure d'envoyer (interrupteur, fenêtre, espacement,
// plafond R12, opposition R6, brouillon validé R11) : voir claim_lead_for_send().
import { SendError, sendEmail } from "../_shared/brevo.ts";
import { audit, authorizeCron, json, serviceClient } from "../_shared/supabase.ts";

Deno.serve(async (req) => {
  const db = serviceClient();
  const denied = await authorizeCron(req, db);
  if (denied) return denied;

  const apiKey = Deno.env.get("BREVO_API_KEY");
  if (!apiKey) return json({ ok: true, skipped: "BREVO_API_KEY absent" });
  const projectUrl = Deno.env.get("SUPABASE_URL");

  const { data: rows, error } = await db.rpc("claim_lead_for_send");
  if (error) return json({ error: error.message }, 500);
  const lead = (rows ?? [])[0] as {
    id: string; domain: string; contact_email: string; subject: string; body_text: string; body_html: string;
    unsubscribe_token: string; sender_name: string; sender_email: string; reply_to_email: string;
  } | undefined;
  if (!lead) return json({ ok: true, sent: 0 });

  // R6 : ultime vérification, au plus près de l'envoi.
  const { data: suppressed } = await db.rpc("is_suppressed", { p_email: lead.contact_email, p_domain: lead.domain });
  if (suppressed !== false) {
    await db.rpc("release_lead_for_send", { p_lead_id: lead.id, p_error: "opposition (vérification finale)", p_refund: false, p_block: true });
    return json({ ok: true, sent: 0, skipped: "opposition" });
  }

  let result: { messageId: string; listUnsubscribeHeader: boolean };
  try {
    result = await sendEmail({
      to: lead.contact_email,
      senderName: lead.sender_name,
      senderEmail: lead.sender_email,
      replyTo: lead.reply_to_email,
      subject: lead.subject,
      text: lead.body_text,
      htmlFragment: lead.body_html,
      unsubscribeUrl: `${projectUrl}/functions/v1/unsubscribe?t=${lead.unsubscribe_token}`,
      idempotencyKey: lead.id,
    }, { apiKey });
  } catch (e) {
    const err = e as SendError;
    const kind = err.kind ?? "transient";
    await db.rpc("release_lead_for_send", {
      p_lead_id: lead.id,
      p_error: `${kind} : ${err.message}`,
      p_refund: kind === "transient" || kind === "config",
      p_block: kind === "ambiguous",
    });
    if (kind === "config") await audit(db, "send:config_error", { error: err.message.slice(0, 300) });
    return json({ ok: false, sent: 0, failure: kind, error: err.message.slice(0, 300) }, kind === "config" ? 502 : 200);
  }

  const { error: recErr } = await db.rpc("record_send", { p_lead_id: lead.id, p_provider_message_id: result.messageId });
  if (recErr) {
    // Parti chez Brevo mais non enregistré : on bloque toute nouvelle tentative et on garde la trace.
    await db.rpc("release_lead_for_send", {
      p_lead_id: lead.id, p_error: `envoyé (${result.messageId}) mais non enregistré : ${recErr.message}`,
      p_refund: false, p_block: true,
    });
    return json({ ok: false, sent: 1, error: "record_send: " + recErr.message }, 500);
  }
  if (!result.listUnsubscribeHeader) await audit(db, "send:no_list_unsubscribe_header", {}, { lead_id: lead.id });
  return json({ ok: true, sent: 1 });
});
