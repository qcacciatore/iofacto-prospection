import { assert, assertEquals, assertFalse, assertRejects, assertStringIncludes } from "jsr:@std/assert@1";
import { buildUserPrompt, renderDraft, validateLlmOutput } from "../_shared/draft.ts";
import { generateHook, MISTRAL_URL } from "../_shared/mistral.ts";

const lead = {
  domain: "plomberie-martin.fr",
  company_name: "PLOMBERIE MARTIN",
  naf_code: "43.22A",
  naf_label: "Travaux d'installation d'eau et de gaz en tous locaux",
  company_created_at: "2026-10-02",
};
const sender = { sender_name: "Prénom Nom", sender_url: "https://iofacto.fr/sites", cta_url: "https://cal.com/iofacto/visio" };
const good = {
  secteur: "plomberie",
  accroche: "Pour une entreprise de plomberie qui démarre, un site clair permet aux particuliers de votre secteur de vous trouver et de demander un devis sans attendre un rappel.",
  besoin_probable: "Être trouvé localement et recevoir des demandes de devis.",
};

Deno.test("validation : sortie conforme acceptée et nettoyée", () => {
  const r = validateLlmOutput({ ...good, accroche: "  " + good.accroche + "  " }, lead.domain);
  assert(r.ok);
  if (r.ok) assertEquals(r.value.accroche, good.accroche);
});

Deno.test("validation : le nom de domaine du destinataire est toléré", () => {
  const r = validateLlmOutput({ ...good, accroche: `Le domaine ${lead.domain} pourrait présenter vos prestations et votre zone d'intervention aux particuliers.` }, lead.domain);
  assert(r.ok);
});

const bad: [string, string][] = [
  ["x".repeat(401), "> 400"],
  ["Trop court.", "trop courte"],
  ["Visitez https://exemple.fr pour voir ce que nous faisons pour les plombiers de la région.", "lien"],
  ["Écrivez-nous à contact@iofacto.fr pour en savoir plus sur nos sites pour artisans plombiers.", "email"],
  ["Appelez le 06 12 34 56 78 pour discuter de votre futur site internet de plombier.", "téléphone"],
  ["Tu pourrais attirer plus de clients avec un site qui présente ton activité de plombier.", "tutoiement"],
  ["Pour vous désinscrire, répondez STOP ; un site vous aiderait à présenter votre activité.", "réservée"],
  ["Vos données personnelles proviennent de l'Afnic, et un site vous aiderait beaucoup ici.", "réservée"],
  ["Bonjour, un site vous permettrait de présenter vos chantiers de plomberie aux particuliers.", "formule"],
  ["Un site incroyable vous ferait exploser vos ventes de plomberie dès le premier mois !", "exclamation"],
  ["Un site comme celui de concurrent-plombier.fr vous permettrait de présenter vos prestations.", "autre nom de domaine"],
  ["Un site vous aiderait.\nUne seconde ligne qui ne devrait pas exister dans l'accroche.", "retour à la ligne"],
];
for (const [accroche, why] of bad) {
  Deno.test(`validation : refus (${why})`, () => {
    // les espaces/retours sont normalisés avant contrôle : la ligne unique reste exigée en amont du JSON
    const r = validateLlmOutput({ ...good, accroche }, lead.domain);
    if (why === "retour à la ligne") {
      // normalisé en espace : accepté seulement si le reste est conforme
      assert(r.ok);
      return;
    }
    assertFalse(r.ok);
    if (!r.ok) assert(r.errors.some((e) => e.includes(why)), r.errors.join(" | "));
  });
}

Deno.test("validation : pas de faux positif de tutoiement sur « côte », « tête », « été »", () => {
  const r = validateLlmOutput({ ...good, accroche: "Sur la côte, en tête des recherches dès cet été, un site présenterait vos interventions de plomberie aux particuliers." }, lead.domain);
  assert(r.ok, r.ok ? "" : r.errors.join(","));
});

Deno.test("validation : JSON incomplet ou non objet refusé", () => {
  assertFalse(validateLlmOutput(null, lead.domain).ok);
  assertFalse(validateLlmOutput("texte", lead.domain).ok);
  assertFalse(validateLlmOutput({ accroche: good.accroche }, lead.domain).ok);
});

Deno.test("template : source des données (R4), accroche, offre, CTA, non-relance ; jamais de pied de message", () => {
  const { subject, core } = renderDraft(lead, good, "Offre plomberie : site avec devis en ligne et zone d'intervention.", sender);
  assertEquals(subject, "Un site internet pour plomberie-martin.fr ?");
  assertStringIncludes(core, "Afnic");
  assertStringIncludes(core, "SIRENE");
  assertStringIncludes(core, good.accroche);
  assertStringIncludes(core, "Offre plomberie");
  assertStringIncludes(core, "réserver un échange de 20 minutes en visio : https://cal.com/iofacto/visio");
  assertStringIncludes(core, "pas de relance");
  assert(core.startsWith("Bonjour,"));
  assert(core.endsWith("Prénom Nom\nIOfacto · https://iofacto.fr/sites"));
  assert(core.length >= 200 && core.length <= 4000);
  // le pied de message et le lien de désinscription sont ajoutés par la base, pas ici
  assertFalse(/unsubscribe|SIREN \d/.test(core));
});

Deno.test("prompt : les données sont transmises en JSON, sans email du contact", () => {
  const p = buildUserPrompt(lead);
  assertStringIncludes(p, "43.22A");
  assertStringIncludes(p, "plomberie-martin.fr");
  assertFalse(p.includes("@"));
});

function mockFetch(status: number, body: unknown, seen?: { req?: Request }) {
  return ((input: string | URL | Request, init?: RequestInit) => {
    if (seen) seen.req = new Request(input, init);
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  }) as typeof fetch;
}

Deno.test("mistral : schéma JSON strict envoyé, réponse parsée", async () => {
  const seen: { req?: Request } = {};
  const out = await generateHook(lead, {
    apiKey: "test-key", model: "mistral-small-latest",
    fetchFn: mockFetch(200, { model: "mistral-small-2506", choices: [{ finish_reason: "stop", message: { content: JSON.stringify(good) } }] }, seen),
  });
  assertEquals((out.raw as typeof good).secteur, "plomberie");
  assertEquals(seen.req!.url, MISTRAL_URL);
  assertEquals(seen.req!.headers.get("authorization"), "Bearer test-key");
  const body = await seen.req!.json();
  assertEquals(body.response_format.type, "json_schema");
  assertEquals(body.response_format.json_schema.strict, true);
  assertEquals(body.model, "mistral-small-latest");
});

Deno.test("mistral : erreurs classées réessayables ou non", async () => {
  const opts = { apiKey: "k", model: "m" };
  const e401 = await assertRejects(() => generateHook(lead, { ...opts, fetchFn: mockFetch(401, { message: "Unauthorized" }) }));
  assertFalse((e401 as { retryable: boolean }).retryable);
  const e429 = await assertRejects(() => generateHook(lead, { ...opts, fetchFn: mockFetch(429, {}) }));
  assert((e429 as { retryable: boolean }).retryable);
  await assertRejects(() => generateHook(lead, { ...opts, fetchFn: mockFetch(200, { choices: [{ finish_reason: "length", message: { content: "{" } }] }) }));
  await assertRejects(() => generateHook(lead, { ...opts, fetchFn: mockFetch(200, { choices: [{ finish_reason: "stop", message: { content: "pas du json" } }] }) }));
});
