// Envoi de TEST d'un brouillon, depuis le back-office (JWT admin) ou depuis la base
// (en-tête x-cron-secret, appel interne via pg_net ; destinataire = l'administrateur). Le message part uniquement à
// l'adresse de l'administrateur connecté ou à une adresse mail-tester.com (jamais au prospect), objet préfixé [TEST],
// lien « Ne plus être contacté » neutralisé (il ne doit pas désinscrire le prospect).
// Rien n'est enregistré dans sends ; le lead ne change pas de statut.
import { SendError, sendEmail } from "../_shared/brevo.ts";
import { audit, authorizeCron, json, serviceClient } from "../_shared/supabase.ts";

const MAX_TESTS_PER_DAY = 20;
const MAIL_TESTER = /^[a-z0-9._-]+@srv1\.mail-tester\.com$/;
const CORS = { "access-control-allow-headers": "authorization, content-type, apikey, x-client-info" };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const db = serviceClient();

  let admin: { user_id: string; email: string } | null = null;
  if (req.headers.has("x-cron-secret")) {
    // Appel interne : seul le secret du Vault l'autorise ; le test part au premier administrateur.
    const denied = await authorizeCron(req, db);
    if (denied) return denied;
    const { data } = await db.from("admin_users").select("user_id, email").order("created_at").limit(1).maybeSingle();
    admin = data;
  } else {
    const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: u, error: uErr } = await db.auth.getUser(jwt);
    if (uErr || !u?.user) return json({ error: "non connecté" }, 401);
    const { data } = await db.from("admin_users").select("user_id, email").eq("user_id", u.user.id).maybeSingle();
    admin = data;
  }
  if (!admin?.email) return json({ error: "réservé aux administrateurs" }, 403);

  const apiKey = Deno.env.get("BREVO_API_KEY");
  if (!apiKey) return json({ error: "Clé Brevo absente : ajoutez le secret BREVO_API_KEY dans Supabase." }, 400);

  const body = await req.json().catch(() => ({}));
  const leadId = typeof body?.lead_id === "string" ? body.lead_id : "";
  if (!/^[0-9a-f-]{36}$/.test(leadId)) return json({ error: "lead_id invalide" }, 400);
  // Seule autre destination permise : une adresse jetable mail-tester.com (score de délivrabilité).
  const extra = typeof body?.to === "string" ? body.to.trim().toLowerCase() : "";
  if (extra && !MAIL_TESTER.test(extra)) return json({ error: "Seule une adresse @srv1.mail-tester.com est acceptée en plus de la vôtre." }, 400);
  const recipient = extra || admin.email;

  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { count } = await db.from("audit_log").select("id", { count: "exact", head: true })
    .eq("event", "send:test").gte("at", since);
  if ((count ?? 0) >= MAX_TESTS_PER_DAY) return json({ error: `Limite de ${MAX_TESTS_PER_DAY} tests par 24 h atteinte.` }, 429);

  const { data: s } = await db.from("settings").select("sender_name, sender_email, reply_to_email").single();
  if (!s?.sender_email) return json({ error: "Adresse d'expédition non renseignée (Réglages → Envoi)." }, 400);
  const { data: d } = await db.from("drafts").select("subject, body_text, body_html, lead_id").eq("lead_id", leadId).maybeSingle();
  if (!d) return json({ error: "Pas de brouillon pour ce lead." }, 404);
  const { data: token } = await db.rpc("unsubscribe_token", { p_lead_id: leadId });

  // Le vrai jeton désinscrirait le prospect : on le remplace par un jeton factice.
  const neutral = "TEST-lien-neutralise";
  const strip = (t: string) => (typeof token === "string" && token ? t.split(token).join(neutral) : t);

  try {
    const r = await sendEmail({
      to: recipient,
      senderName: s.sender_name ?? "IOfacto",
      senderEmail: s.sender_email,
      replyTo: s.reply_to_email ?? s.sender_email,
      subject: "[TEST] " + d.subject,
      text: strip(d.body_text),
      htmlFragment: strip(d.body_html),
      unsubscribeUrl: `${Deno.env.get("SUPABASE_URL")}/functions/v1/unsubscribe?t=${neutral}`,
      idempotencyKey: crypto.randomUUID(),
    }, { apiKey });
    await audit(db, "send:test", { message_id: r.messageId, list_unsubscribe_header: r.listUnsubscribeHeader, by: admin.user_id },
      { lead_id: leadId });
    return json({ ok: true, to: recipient, list_unsubscribe_header: r.listUnsubscribeHeader });
  } catch (e) {
    const err = e as SendError;
    return json({ error: `Échec Brevo (${err.kind ?? "inconnu"}) : ${err.message}` }, 502);
  }
});
