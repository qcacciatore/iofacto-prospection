// Étape 3 : rattachement d'un domaine à une entreprise (SIREN) via l'API
// Recherche d'entreprises (https://recherche-entreprises.api.gouv.fr).
import { domainToUnicode } from "node:url";
import { FetchFn, sleep, USER_AGENT } from "./http.ts";
import { searchQueries, stripGluedLegalForm } from "./segment.ts";

export const RECHERCHE_ENTREPRISES_URL = "https://recherche-entreprises.api.gouv.fr/search";

// ---------------------------------------------------------------------------
// Normalisation
// ---------------------------------------------------------------------------
const LEGAL_FORMS = new Set([
  "sas", "sasu", "sarl", "eurl", "sa", "sci", "snc", "scp", "scm", "selarl", "selas", "selasu", "selafa",
  "scop", "sca", "scs", "ei", "eirl", "gie", "gaec", "earl", "scea", "sem", "spl", "ste", "societe",
]);

export function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** Tokens normalisés d'un nom (minuscules, sans accents ni formes juridiques). */
export function nameTokens(name: string): string[] {
  return stripAccents(name.toLowerCase())
    .replace(/&/g, " et ")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((t) => t && !LEGAL_FORMS.has(t));
}

export function compact(name: string): string {
  return nameTokens(name).join("");
}

/** « mon-entreprise.fr » -> « mon entreprise » (IDN décodé : xn--crpes-isa.fr -> « crêpes »). */
export function domainToQuery(domain: string): string {
  const label = domainToUnicode(domain.toLowerCase()).replace(/\.fr$/, "");
  return label.replace(/-+/g, " ").trim();
}

// ---------------------------------------------------------------------------
// Similarité
// ---------------------------------------------------------------------------
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** Similarité 0..1 entre deux noms, comparés sous forme compacte (sans espaces). */
export function nameSimilarity(a: string, b: string): number {
  const ca = compact(a);
  const cb = compact(b);
  if (!ca || !cb) return 0;
  return 1 - levenshtein(ca, cb) / Math.max(ca.length, cb.length);
}

// ---------------------------------------------------------------------------
// Modèle (sous-ensemble utile de la réponse de l'API)
// ---------------------------------------------------------------------------
export interface ApiEtablissement {
  nom_commercial?: string | null;
  liste_enseignes?: string[] | null;
  activite_principale?: string | null;
}

export interface ApiCompany {
  siren: string;
  nom_complet: string;
  nom_raison_sociale: string | null;
  sigle?: string | null;
  date_creation: string | null;
  etat_administratif: string;
  activite_principale: string | null;
  nature_juridique: string | null;
  statut_diffusion?: string | null;
  opposition_diffusion_commerciale?: boolean | null;
  tranche_effectif_salarie?: string | null;
  caractere_employeur?: string | null;
  siege: ApiEtablissement;
  matching_etablissements?: ApiEtablissement[] | null;
  complements?: {
    est_entrepreneur_individuel?: boolean | null;
    est_administration?: boolean | null;
    collectivite_territoriale?: unknown;
    est_association?: boolean | null;
  } | null;
}

export interface MatchSettings {
  threshold: number;
  ambiguityMargin: number;
  recentMonths: number;
  excludeEiWithoutTradeName: boolean;
  excludeAssociations: boolean;
  keepEmployerAssociations: boolean;
  excludeSci: boolean;
  excludeRealEstate: boolean;
}

export type MatchOutcome =
  | {
    ok: true;
    company: ApiCompany;
    lead: {
      siren: string;
      company_name: string;
      naf_code: string | null;
      company_created_at: string | null;
      match_score: number;
    };
    detail: Record<string, unknown>;
  }
  | { ok: false; reason: string; detail: Record<string, unknown> };

/** Catégorie juridique 92xx (association loi 1901 et assimilées) ou flag API. */
export function isAssociation(c: ApiCompany): boolean {
  return c.complements?.est_association === true || /^92/.test(c.nature_juridique ?? "");
}

/**
 * Structure employeuse : tranche d'effectif SIRENE renseignée et différente de
 * « NN » (non employeur / inconnu) et « 00 » (0 salarié), ou caractère employeur « O ».
 */
export function hasEmployees(c: ApiCompany): boolean {
  const t = c.tranche_effectif_salarie ?? "";
  return c.caractere_employeur === "O" || (/^[0-9]{2}$/.test(t) && t !== "00");
}

/** Sociétés civiles immobilières : catégories juridiques 6540 à 6544. */
export function isSci(c: ApiCompany): boolean {
  return /^654[0-4]$/.test(c.nature_juridique ?? "");
}

/**
 * Activités immobilières : division NAF 68 (marchands de biens, location, gestion),
 * SAUF les agences immobilières (68.31Z), conservées comme prospects.
 */
export function isRealEstate(c: ApiCompany): boolean {
  const naf = c.activite_principale ?? "";
  return /^68\./.test(naf) && naf !== "68.31Z";
}

export function isEntrepreneurIndividuel(c: ApiCompany): boolean {
  return c.complements?.est_entrepreneur_individuel === true || c.nature_juridique === "1000";
}

/** Noms commerciaux / enseignes (siège + établissements correspondants). */
export function tradeNames(c: ApiCompany): string[] {
  const names = new Set<string>();
  for (const e of [c.siege, ...(c.matching_etablissements ?? [])]) {
    if (!e) continue;
    if (e.nom_commercial) names.add(e.nom_commercial);
    for (const en of e.liste_enseignes ?? []) if (en) names.add(en);
  }
  return [...names];
}

/**
 * Tokens du nom de la personne pour un EI : premier mot de nom_complet (prénom)
 * et segments entre parenthèses qui ne sont pas un nom commercial (nom de naissance / d'usage).
 */
export function eiPersonTokens(c: ApiCompany): Set<string> {
  const trade = new Set(tradeNames(c).map(compact));
  const tokens = new Set<string>();
  const first = nameTokens(c.nom_complet.split("(")[0])[0];
  if (first) tokens.add(first);
  for (const m of c.nom_complet.matchAll(/\(([^)]+)\)/g)) {
    if (!trade.has(compact(m[1]))) for (const t of nameTokens(m[1])) tokens.add(t);
  }
  return tokens;
}

/** Nom commercial « distinct » = il reste au moins un mot de 3+ lettres hors nom/prénom. */
export function distinctTradeNames(c: ApiCompany): string[] {
  const person = eiPersonTokens(c);
  return tradeNames(c).filter((n) => nameTokens(n).some((t) => !person.has(t) && t.length >= 3));
}

/** Noms auxquels on compare le domaine. Pour un EI : jamais le nom de la personne. */
export function comparableNames(c: ApiCompany, s: MatchSettings): { name: string; field: string }[] {
  if (isEntrepreneurIndividuel(c)) {
    const names = s.excludeEiWithoutTradeName ? distinctTradeNames(c) : tradeNames(c);
    return names.map((name) => ({ name, field: "nom_commercial" }));
  }
  const out: { name: string; field: string }[] = [];
  if (c.nom_raison_sociale) out.push({ name: c.nom_raison_sociale, field: "raison_sociale" });
  if (c.sigle) out.push({ name: c.sigle, field: "sigle" });
  for (const n of tradeNames(c)) out.push({ name: n, field: "nom_commercial" });
  if (!out.length && c.nom_complet) out.push({ name: c.nom_complet, field: "nom_complet" });
  return out;
}

function monthsBetween(fromIso: string, to: Date): number {
  const f = new Date(fromIso + "T00:00:00Z");
  return (to.getUTCFullYear() - f.getUTCFullYear()) * 12 + (to.getUTCMonth() - f.getUTCMonth()) +
    (to.getUTCDate() < f.getUTCDate() ? -1 : 0);
}

export interface ScoredCandidate {
  company: ApiCompany;
  score: number;
  similarity: number;
  matchedName: string | null;
  matchedField: string | null;
  recent: boolean;
  active: boolean;
}

/** score = 0,85 × similarité + 0,10 si créée depuis < N mois + 0,05 si active */
export function scoreCandidate(query: string, c: ApiCompany, s: MatchSettings, refDate: Date): ScoredCandidate {
  let best = { sim: 0, name: null as string | null, field: null as string | null };
  const stripped = stripGluedLegalForm(query);
  for (const { name, field } of comparableNames(c, s)) {
    const sim = Math.max(nameSimilarity(query, name), nameSimilarity(stripped, name));
    if (sim > best.sim) best = { sim, name, field };
  }
  const recent = !!c.date_creation && monthsBetween(c.date_creation, refDate) < s.recentMonths &&
    monthsBetween(c.date_creation, refDate) >= -1;
  const active = c.etat_administratif === "A";
  const score = Math.round((0.85 * best.sim + (recent ? 0.1 : 0) + (active ? 0.05 : 0)) * 1000) / 1000;
  return { company: c, score, similarity: best.sim, matchedName: best.name, matchedField: best.field, recent, active };
}

/** Sélectionne l'entreprise, puis applique les règles d'exclusion. */
export function pickCompany(
  domain: string,
  results: ApiCompany[],
  s: MatchSettings,
  refDate: Date,
): MatchOutcome {
  const query = domainToQuery(domain);
  const q = compact(query);
  const base = { query };
  if (q.length < 3 || /^[0-9]+$/.test(q)) return { ok: false, reason: "name_too_generic", detail: base };

  const scored = results.map((c) => scoreCandidate(query, c, s, refDate)).sort((a, b) => b.score - a.score);
  const best = scored[0];
  const detailOf = (c?: ScoredCandidate) =>
    c && {
      siren: c.company.siren,
      matched_name: c.matchedName,
      matched_field: c.matchedField,
      similarity: Math.round(c.similarity * 1000) / 1000,
      score: c.score,
      recent: c.recent,
      active: c.active,
    };
  const detail = { ...base, candidates: results.length, best: detailOf(best), second: detailOf(scored[1]) };

  if (!best || best.score < s.threshold) return { ok: false, reason: "no_company", detail };
  const rival = scored.find((c) => c.company.siren !== best.company.siren && c.score >= s.threshold);
  if (rival && best.score - rival.score < s.ambiguityMargin) {
    return { ok: false, reason: "ambiguous_company", detail };
  }

  const c = best.company;
  if (!best.active) return { ok: false, reason: "company_closed", detail };
  if (c.statut_diffusion && c.statut_diffusion !== "O") return { ok: false, reason: "sirene_non_diffusible", detail };
  if (c.opposition_diffusion_commerciale === true) return { ok: false, reason: "sirene_opposition", detail };
  if (c.complements?.est_administration || c.complements?.collectivite_territoriale) {
    return { ok: false, reason: "public_entity", detail };
  }
  if (s.excludeAssociations && isAssociation(c) && !(s.keepEmployerAssociations && hasEmployees(c))) {
    return { ok: false, reason: "association", detail };
  }
  if (s.excludeSci && isSci(c)) return { ok: false, reason: "sci", detail };
  if (s.excludeRealEstate && isRealEstate(c)) return { ok: false, reason: "immobilier", detail };
  if (isEntrepreneurIndividuel(c) && s.excludeEiWithoutTradeName && distinctTradeNames(c).length === 0) {
    return { ok: false, reason: "ei_without_trade_name", detail };
  }

  // Minimisation : pour un EI on conserve le nom commercial, jamais le nom de la personne.
  const companyName = isEntrepreneurIndividuel(c)
    ? (best.matchedName ?? distinctTradeNames(c)[0])
    : (c.nom_raison_sociale ?? c.nom_complet);

  return {
    ok: true,
    company: c,
    lead: {
      siren: c.siren,
      company_name: companyName,
      naf_code: c.activite_principale,
      company_created_at: c.date_creation,
      match_score: best.score,
    },
    detail: { ...detail, ei: isEntrepreneurIndividuel(c) },
  };
}

// ---------------------------------------------------------------------------
// Appel API (limite publique : 7 req/s ; on reste à ~4 req/s, avec reprises)
// ---------------------------------------------------------------------------
export async function searchCompanies(query: string, fetchFn: FetchFn = fetch): Promise<ApiCompany[]> {
  const url = new URL(RECHERCHE_ENTREPRISES_URL);
  url.searchParams.set("q", query);
  url.searchParams.set("per_page", "10");
  url.searchParams.set("page", "1");
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetchFn(url, {
        headers: { "user-agent": USER_AGENT, accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 429 || res.status >= 500) {
        await res.body?.cancel();
        lastError = new Error(`HTTP ${res.status}`);
        await sleep(1000 * 2 ** attempt);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      return (body.results ?? []) as ApiCompany[];
    } catch (e) {
      lastError = e;
      await sleep(500 * 2 ** attempt);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/**
 * Interroge l'API avec les variantes de requête (mots séparés, sans forme
 * juridique…) et fusionne les candidats par SIREN. S'arrête dès qu'une requête
 * renvoie des résultats exploitables.
 */
export async function searchCandidates(
  domain: string,
  fetchFn: FetchFn = fetch,
  delayMs = 250,
): Promise<{ results: ApiCompany[]; queries: string[] }> {
  const bySiren = new Map<string, ApiCompany>();
  const used: string[] = [];
  for (const q of searchQueries(domainToQuery(domain))) {
    used.push(q);
    for (const c of await searchCompanies(q, fetchFn)) if (!bySiren.has(c.siren)) bySiren.set(c.siren, c);
    if (bySiren.size > 0) break;
    await sleep(delayMs);
  }
  return { results: [...bySiren.values()], queries: used };
}
