import { assert, assertEquals } from "jsr:@std/assert@1";
import { ApiCompany, distinctTradeNames, domainToQuery, MatchSettings, nameSimilarity, pickCompany } from "../_shared/company.ts";

const S: MatchSettings = { threshold: 0.85, ambiguityMargin: 0.05, recentMonths: 12, excludeEiWithoutTradeName: true, excludeAssociations: true, keepEmployerAssociations: true, excludeSci: true, excludeRealEstate: true };
const REF = new Date("2026-12-07T00:00:00Z");

function co(p: Partial<ApiCompany> & { siren: string; nom_raison_sociale: string | null }): ApiCompany {
  return {
    nom_complet: p.nom_raison_sociale ?? "",
    sigle: null,
    date_creation: "2026-10-01",
    etat_administratif: "A",
    activite_principale: "43.32A",
    nature_juridique: "5710",
    statut_diffusion: "O",
    opposition_diffusion_commerciale: false,
    siege: { nom_commercial: null, liste_enseignes: null },
    matching_etablissements: [],
    complements: { est_entrepreneur_individuel: false },
    ...p,
  };
}

Deno.test("normalisation du nom de domaine", () => {
  assertEquals(domainToQuery("menuiserie-dupont.fr"), "menuiserie dupont");
  assertEquals(domainToQuery("xn--crpes-isa.fr"), "crêpes");
});

Deno.test("similarité : formes juridiques et accents ignorés", () => {
  assertEquals(nameSimilarity("menuiserie dupont", "MENUISERIE DUPONT SARL"), 1);
  assertEquals(nameSimilarity("creperie lea", "Crêperie Léa"), 1);
  assert(nameSimilarity("menuiserie dupont", "PLOMBERIE MARTIN") < 0.5);
});

Deno.test("match fiable : société récente et active", () => {
  const r = pickCompany("menuiserie-dupont.fr", [co({ siren: "123456789", nom_raison_sociale: "MENUISERIE DUPONT" })], S, REF);
  assert(r.ok);
  if (r.ok) {
    assertEquals(r.lead.siren, "123456789");
    assertEquals(r.lead.match_score, 1);
  }
});

Deno.test("aucun résultat ou nom trop différent -> no_company (R1)", () => {
  assertEquals(pickCompany("menuiserie-dupont.fr", [], S, REF), { ok: false, reason: "no_company", detail: pickCompany("menuiserie-dupont.fr", [], S, REF).detail });
  const r = pickCompany("menuiserie-dupont.fr", [co({ siren: "1", nom_raison_sociale: "DUPONT HOLDING INVEST" })], S, REF);
  assertEquals(r.ok ? "ok" : r.reason, "no_company");
});

Deno.test("société ancienne : seuil plus exigeant mais atteignable par un nom identique", () => {
  const r = pickCompany("menuiserie-dupont.fr", [co({ siren: "1", nom_raison_sociale: "MENUISERIE DUPONT", date_creation: "1998-01-01" })], S, REF);
  assert(r.ok);
});

Deno.test("deux entreprises homonymes -> ambiguous_company", () => {
  const r = pickCompany("menuiserie-dupont.fr", [
    co({ siren: "111111111", nom_raison_sociale: "MENUISERIE DUPONT" }),
    co({ siren: "222222222", nom_raison_sociale: "MENUISERIE DUPONT" }),
  ], S, REF);
  assertEquals(r.ok ? "ok" : r.reason, "ambiguous_company");
});

Deno.test("entreprise fermée, non diffusible, opposée, publique -> rejet", () => {
  const n = { siren: "1", nom_raison_sociale: "MENUISERIE DUPONT" };
  const reason = (c: ApiCompany) => {
    const r = pickCompany("menuiserie-dupont.fr", [c], S, REF);
    return r.ok ? "ok" : r.reason;
  };
  assertEquals(reason(co({ ...n, etat_administratif: "C" })), "company_closed");
  assertEquals(reason(co({ ...n, statut_diffusion: "P" })), "sirene_non_diffusible");
  assertEquals(reason(co({ ...n, opposition_diffusion_commerciale: true })), "sirene_opposition");
  assertEquals(reason(co({ ...n, complements: { est_administration: true } })), "public_entity");
  assertEquals(reason(co({ ...n, nature_juridique: "9220" })), "association");
  assertEquals(reason(co({ ...n, complements: { est_association: true } })), "association");
  // associations employeuses conservées ; sans salarié ou effectif inconnu : exclues
  assertEquals(reason(co({ ...n, nature_juridique: "9220", tranche_effectif_salarie: "11" })), "ok");
  assertEquals(reason(co({ ...n, nature_juridique: "9220", caractere_employeur: "O" })), "ok");
  assertEquals(reason(co({ ...n, nature_juridique: "9220", tranche_effectif_salarie: "NN" })), "association");
  assertEquals(reason(co({ ...n, nature_juridique: "9220", tranche_effectif_salarie: "00" })), "association");
  assertEquals(
    pickCompany("menuiserie-dupont.fr", [co({ ...n, nature_juridique: "9220", tranche_effectif_salarie: "11" })],
      { ...S, keepEmployerAssociations: false }, REF).ok,
    false,
  );
  assertEquals(reason(co({ ...n, nature_juridique: "6540" })), "sci");
  assertEquals(reason(co({ ...n, nature_juridique: "5710" })), "ok");
  assertEquals(reason(co({ ...n, activite_principale: "68.10Z" })), "immobilier");
  assertEquals(reason(co({ ...n, nature_juridique: "2110", activite_principale: "68.20A" })), "immobilier");
  assertEquals(reason(co({ ...n, activite_principale: "43.34Z" })), "ok");
  assertEquals(reason(co({ ...n, activite_principale: "68.31Z" })), "ok"); // agence immobilière conservée
});

Deno.test("entreprise fermée avec nom identique et récente -> company_closed", () => {
  const r = pickCompany("menuiserie-dupont.fr", [co({ siren: "1", nom_raison_sociale: "MENUISERIE DUPONT", etat_administratif: "C" })], S, REF);
  assertEquals(r.ok ? "ok" : r.reason, "company_closed");
});

// Formes réelles observées dans l'API (entrepreneurs individuels, nature_juridique 1000)
const eiAvecNom = co({
  siren: "792557654", nom_raison_sociale: null, nature_juridique: "1000",
  nom_complet: "EMMANUEL MANU PLOMBERIE (LELEU) (MANU PLOMBERIE)",
  siege: { nom_commercial: "MANU PLOMBERIE" },
  matching_etablissements: [{ nom_commercial: "MANU PLOMBERIE" }, { nom_commercial: "EMMANUEL LELEU" }],
  complements: { est_entrepreneur_individuel: true },
});
const eiSansNom = co({
  siren: "822053203", nom_raison_sociale: null, nature_juridique: "1000",
  nom_complet: "LUCAS LP PLOMBERIE (PESCE)", siege: { nom_commercial: null },
  complements: { est_entrepreneur_individuel: true },
});

Deno.test("EI : le nom de la personne n'est jamais un nom commercial distinct", () => {
  assertEquals(distinctTradeNames(eiAvecNom), ["MANU PLOMBERIE"]);
  assertEquals(distinctTradeNames(eiSansNom), []);
});

Deno.test("EI avec nom commercial distinct : rattaché, sans stocker le nom de la personne", () => {
  const r = pickCompany("manu-plomberie.fr", [eiAvecNom], S, REF);
  assert(r.ok);
  if (r.ok) assertEquals(r.lead.company_name, "MANU PLOMBERIE");
});

Deno.test("EI : domaine au nom de la personne -> jamais rattaché", () => {
  const r = pickCompany("emmanuel-leleu.fr", [eiAvecNom], S, REF);
  assertEquals(r.ok ? "ok" : r.reason, "no_company");
});

Deno.test("EI sans nom commercial distinct -> jamais rattaché (risque B2C)", () => {
  const r = pickCompany("lp-plomberie.fr", [eiSansNom], S, REF);
  assert(!r.ok);
});

Deno.test("nom trop générique (court / numérique) -> rejet", () => {
  assertEquals((pickCompany("12.fr", [], S, REF) as { reason: string }).reason, "name_too_generic");
  assertEquals((pickCompany("123456.fr", [], S, REF) as { reason: string }).reason, "name_too_generic");
});

Deno.test("forme juridique collée au nom de domaine", () => {
  const r = pickCompany("abrialsarl.fr", [co({ siren: "123456789", nom_raison_sociale: "ABRIAL" })], S, REF);
  assert(r.ok);
});
