import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { DailyReport, formatReport, mailConfigFromEnv, sendMail } from "../_shared/report.ts";

const base: DailyReport = {
  generated_at: "2026-12-09T07:40:00Z",
  alerts: [],
  afnic: { files_24h: 1, domains_inserted_24h: 4321 },
  sites_24h: { has_site: 3000, parked: 900, no_site: 400 },
  qualified_24h: 25,
  rejects_24h: { no_company: 700, association: 5 },
  totals: { domains: 30000, qualified: 200, sent: 0, suppressed: 0 },
  backlog: { check_pending: 10, match_pending: 3, contact_pending: 1 },
  health: { cron_failures_24h: 0, http_errors_24h: 0, match_api_errors_24h: 0, stuck_match: 0 },
};

Deno.test("bilan sans alerte", () => {
  const { subject, text } = formatReport(base);
  assertStringIncludes(subject, "OK");
  assertStringIncludes(subject, "25 lead(s)");
  assertStringIncludes(subject, "09/12/2026");
  assertStringIncludes(text, "Aucune alerte");
  assertStringIncludes(text, "400 sans site");
  assert(text.indexOf("no_company") < text.indexOf("association")); // rejets triés
});

Deno.test("bilan avec alertes", () => {
  const { subject, text } = formatReport({ ...base, alerts: ["Aucun fichier Afnic ingéré depuis 24 h"] });
  assertStringIncludes(subject, "1 alerte(s)");
  assertStringIncludes(text, "⚠ Aucun fichier Afnic");
});

Deno.test("configuration d'envoi", () => {
  const env = (m: Record<string, string>) => (k: string) => m[k];
  assertEquals(mailConfigFromEnv(env({})), null);
  assertEquals(mailConfigFromEnv(env({ RESEND_API_KEY: "k" })), null); // destinataire obligatoire
  assertEquals(mailConfigFromEnv(env({ ALERT_EMAIL_TO: "a@b.fr", RESEND_API_KEY: "k" }))?.provider, "resend");
  assertEquals(mailConfigFromEnv(env({ ALERT_EMAIL_TO: "a@b.fr", BREVO_API_KEY: "k" })), null); // Brevo : expéditeur obligatoire
  assertEquals(
    mailConfigFromEnv(env({ ALERT_EMAIL_TO: "a@b.fr", BREVO_API_KEY: "k", ALERT_EMAIL_FROM: "X <x@iofacto.com>" }))?.provider,
    "brevo",
  );
});

Deno.test("envoi Brevo : format de la requête", async () => {
  let body: any, url = "";
  await sendMail(
    { provider: "brevo", apiKey: "k", to: "a@b.fr", from: "IOfacto <x@iofacto.com>" },
    "s",
    "t",
    (u, init) => {
      url = String(u);
      body = JSON.parse(String(init?.body));
      return Promise.resolve(new Response("{}", { status: 201 }));
    },
  );
  assertEquals(url, "https://api.brevo.com/v3/smtp/email");
  assertEquals(body.sender, { name: "IOfacto", email: "x@iofacto.com" });
  assertEquals(body.to, [{ email: "a@b.fr" }]);
});
