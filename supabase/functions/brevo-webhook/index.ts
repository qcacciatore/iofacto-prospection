// Webhook transactionnel Brevo : rebonds définitifs, blocages, plaintes, désinscriptions
// -> liste d'opposition (R6). Ouvertures et clics ne sont jamais enregistrés.
// Authentification : URL configurée dans Brevo avec ?k=<secret Vault brevo_webhook_secret>.
import { json, serviceClient } from "../_shared/supabase.ts";

type BrevoEvent = { event?: string; email?: string; "message-id"?: string; reason?: string };

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const db = serviceClient();
  const url = new URL(req.url);
  const secret = url.searchParams.get("k") ?? req.headers.get("x-webhook-secret") ?? "";
  const { data: ok } = await db.rpc("verify_webhook_secret", { p_secret: secret });
  if (ok !== true) return json({ error: "unauthorized" }, 401);

  const body = await req.json().catch(() => null);
  const events: BrevoEvent[] = Array.isArray(body) ? body : body ? [body] : [];
  const results: Record<string, number> = {};
  for (const ev of events.slice(0, 500)) {
    const { data, error } = await db.rpc("record_provider_event", {
      p_event: ev.event ?? null,
      p_email: typeof ev.email === "string" ? ev.email : null,
      p_message_id: ev["message-id"] ?? null,
      p_reason: typeof ev.reason === "string" ? ev.reason : null,
    });
    const k = error ? "error" : String(data);
    results[k] = (results[k] ?? 0) + 1;
    if (error) console.error("record_provider_event", error.message);
  }
  // 200 même en cas d'erreur partielle : Brevo ne doit pas rejouer en boucle ; les erreurs sont journalisées.
  return json({ ok: true, results });
});
