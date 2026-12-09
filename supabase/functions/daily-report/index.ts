// Bilan quotidien : chiffres des 24 dernières heures + alertes, envoyé par email.
// Sans configuration d'envoi, le bilan est seulement consigné dans audit_log.
import { DailyReport, formatReport, mailConfigFromEnv, sendMail } from "../_shared/report.ts";
import { audit, authorizeCron, json, serviceClient } from "../_shared/supabase.ts";

Deno.serve(async (req) => {
  const db = serviceClient();
  const denied = await authorizeCron(req, db);
  if (denied) return denied;

  const { data, error } = await db.rpc("daily_report");
  if (error) return json({ error: error.message }, 500);
  const report = data as DailyReport;
  const { subject, text } = formatReport(report);

  const cfg = mailConfigFromEnv((k) => Deno.env.get(k));
  let sent = false;
  let sendError: string | undefined;
  if (cfg) {
    try {
      await sendMail(cfg, subject, text);
      sent = true;
    } catch (e) {
      sendError = (e as Error).message;
      console.error("daily-report", sendError);
    }
  }
  await audit(db, "daily_report", {
    alerts: report.alerts,
    sent,
    provider: cfg?.provider ?? null,
    error: sendError ?? (cfg ? undefined : "envoi non configuré (ALERT_EMAIL_TO + RESEND_API_KEY ou BREVO_API_KEY)"),
  });
  return json({ ok: true, sent, alerts: report.alerts.length, subject });
});
