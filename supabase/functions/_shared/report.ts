// Bilan quotidien : mise en forme et envoi (Resend ou Brevo, selon le secret configuré).
// Le bilan ne contient que des chiffres agrégés : aucune donnée de contact ne transite.
import { FetchFn } from "./http.ts";

export interface DailyReport {
  generated_at: string;
  alerts: string[];
  afnic: { files_24h: number; domains_inserted_24h: number };
  sites_24h: Record<string, number>;
  qualified_24h: number;
  rejects_24h: Record<string, number>;
  totals: { domains: number; qualified: number; sent: number; suppressed: number };
  backlog: { check_pending: number; match_pending: number; contact_pending: number };
  drafts?: { generated_24h: number; failed_24h: number; pending_review: number; ready: number };
  health: { cron_failures_24h: number; http_errors_24h: number; match_api_errors_24h: number; stuck_match: number };
}

const SITE_LABELS: Record<string, string> = {
  no_site: "sans site",
  parked: "parqués",
  has_site: "avec site",
  error: "en erreur",
};

const n = (x: number) => x.toLocaleString("fr-FR");

export function formatReport(r: DailyReport): { subject: string; text: string } {
  const day = new Date(r.generated_at).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
  const subject = r.alerts.length
    ? `[IOfacto] ⚠ ${r.alerts.length} alerte(s) — bilan du ${day}`
    : `[IOfacto] OK — ${r.qualified_24h} lead(s) qualifié(s) — bilan du ${day}`;

  const lines: string[] = [];
  lines.push(`Bilan du pipeline de prospection — ${day} (24 dernières heures)`, "");
  if (r.alerts.length) {
    lines.push("ALERTES", ...r.alerts.map((a) => `  ⚠ ${a}`), "");
  } else {
    lines.push("Aucune alerte : toutes les tâches ont tourné normalement.", "");
  }
  lines.push(
    "ACTIVITÉ",
    `  Fichiers Afnic ingérés : ${r.afnic.files_24h} (${n(r.afnic.domains_inserted_24h)} nouveaux domaines)`,
    `  Domaines testés : ${
      Object.entries(r.sites_24h).map(([k, v]) => `${n(v)} ${SITE_LABELS[k] ?? k}`).join(", ") || "aucun"
    }`,
    `  Leads qualifiés : ${n(r.qualified_24h)}`,
  );
  const rej = Object.entries(r.rejects_24h).sort((a, b) => b[1] - a[1]);
  if (rej.length) lines.push(`  Rejets : ${rej.map(([k, v]) => `${k} ${n(v)}`).join(", ")}`);
  lines.push(
    "",
    "FILES D'ATTENTE",
    `  À tester : ${n(r.backlog.check_pending)} · À rattacher : ${n(r.backlog.match_pending)} · Contact à chercher : ${
      n(r.backlog.contact_pending)
    }`,
    ...(r.drafts
      ? [
        "",
        "BROUILLONS",
        `  Rédigés (24 h) : ${n(r.drafts.generated_24h)} · Échecs : ${n(r.drafts.failed_24h)} · À relire : ${
          n(r.drafts.pending_review)
        } · Validés, prêts à partir : ${n(r.drafts.ready)}`,
      ]
      : []),
    "",
    "TOTAUX",
    `  Domaines : ${n(r.totals.domains)} · Leads qualifiés en stock : ${n(r.totals.qualified)} · Emails envoyés : ${
      n(r.totals.sent)
    } · Oppositions : ${n(r.totals.suppressed)}`,
    "",
    "SANTÉ TECHNIQUE",
    `  Exécutions planifiées en échec : ${r.health.cron_failures_24h} · Appels en erreur/hors délai : ${r.health.http_errors_24h}`,
    `  Domaines abandonnés (API entreprises) : ${r.health.match_api_errors_24h} · Bloqués au rattachement : ${r.health.stuck_match}`,
  );
  return { subject, text: lines.join("\n") };
}

export interface MailConfig {
  provider: "resend" | "brevo";
  apiKey: string;
  to: string;
  from: string;
}

/** Lit la configuration dans les secrets ; null si l'envoi n'est pas (encore) configuré. */
export function mailConfigFromEnv(get: (k: string) => string | undefined): MailConfig | null {
  const to = get("ALERT_EMAIL_TO");
  if (!to) return null;
  const resend = get("RESEND_API_KEY");
  const brevo = get("BREVO_API_KEY");
  if (resend) {
    return { provider: "resend", apiKey: resend, to, from: get("ALERT_EMAIL_FROM") ?? "IOfacto pipeline <onboarding@resend.dev>" };
  }
  const from = get("ALERT_EMAIL_FROM");
  if (brevo && from) return { provider: "brevo", apiKey: brevo, to, from };
  return null;
}

function parseFrom(from: string): { name?: string; email: string } {
  const m = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  return m ? { name: m[1] || undefined, email: m[2] } : { email: from.trim() };
}

export async function sendMail(cfg: MailConfig, subject: string, text: string, fetchFn: FetchFn = fetch): Promise<void> {
  const res = cfg.provider === "resend"
    ? await fetchFn("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${cfg.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ from: cfg.from, to: [cfg.to], subject, text }),
    })
    : await fetchFn("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": cfg.apiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ sender: parseFrom(cfg.from), to: [{ email: cfg.to }], subject, textContent: text }),
    });
  if (!res.ok) throw new Error(`${cfg.provider} HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  await res.body?.cancel().catch(() => {});
}
