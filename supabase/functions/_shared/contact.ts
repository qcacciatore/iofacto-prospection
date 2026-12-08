// Étape 4 : trouver une adresse email PROFESSIONNELLE.
// Ordre :
//   1. email du titulaire publié dans le RDAP Afnic (successeur du WHOIS),
//      UNIQUEMENT si le titulaire est une personne morale (vCard kind = "org") ;
//   2. contact@<domaine> si le domaine a un MX valide.
// Jamais d'adresse devinée de type prenom.nom@. Pas d'email -> rejet no_contact.
import { hasUsableMx, Resolver } from "./dns.ts";
import { FetchFn, USER_AGENT } from "./http.ts";

export const RDAP_BASE = "https://rdap.nic.fr/domain/";

const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** Adresses de masquage / relais / formulaires des registrars : inutilisables. */
const PROXY_HINTS = [
  "redacted", "anonymi", "privacy", "whoisproxy", "contactprivacy", "proxy", "masked",
  "not.disclosed", "nondiffus", "abuse@", "hostmaster@", "dnsadmin@", "noreply", "no-reply", "donotreply",
];

export function normalizeEmail(e: string): string {
  return e.trim().toLowerCase();
}

export function isValidEmailSyntax(e: string): boolean {
  return e.length <= 254 && EMAIL_RE.test(e) && !e.includes("..");
}

export function looksLikeProxyEmail(e: string): boolean {
  return PROXY_HINTS.some((h) => e.includes(h));
}

// --- RDAP (RFC 9083) -------------------------------------------------------
type VcardProp = [string, Record<string, unknown>, string, unknown];
interface RdapEntity {
  roles?: string[];
  vcardArray?: ["vcard", VcardProp[]];
  entities?: RdapEntity[];
}

function vcardValue(e: RdapEntity, prop: string): string[] {
  const props = e.vcardArray?.[1] ?? [];
  return props.filter((p) => p[0] === prop).map((p) => String(p[3] ?? "")).filter(Boolean);
}

export interface RegistrantInfo {
  isOrganization: boolean;
  email: string | null;
}

/**
 * Extrait le titulaire (role "registrant"). Personne morale seulement si
 * kind = "org" est EXPLICITE : en cas de doute, on considère une personne
 * physique et on n'utilise pas l'email.
 */
export function parseRdapRegistrant(rdap: unknown): RegistrantInfo {
  const all: RdapEntity[] = [];
  const walk = (ents?: RdapEntity[]) => {
    for (const e of ents ?? []) {
      all.push(e);
      walk(e.entities);
    }
  };
  walk((rdap as { entities?: RdapEntity[] })?.entities);
  const reg = all.find((e) => e.roles?.includes("registrant"));
  if (!reg) return { isOrganization: false, email: null };
  const kind = vcardValue(reg, "kind")[0]?.toLowerCase();
  const isOrganization = kind === "org";
  const email = vcardValue(reg, "email").map(normalizeEmail)
    .find((m) => isValidEmailSyntax(m) && !looksLikeProxyEmail(m)) ?? null;
  return { isOrganization, email };
}

export async function fetchRdap(domain: string, fetchFn: FetchFn = fetch): Promise<unknown | null> {
  const res = await fetchFn(RDAP_BASE + encodeURIComponent(domain), {
    headers: { accept: "application/rdap+json", "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(8000),
  });
  if (res.status === 404) {
    await res.body?.cancel();
    return null;
  }
  if (!res.ok) throw new Error(`RDAP HTTP ${res.status}`);
  return await res.json();
}

// --- Orchestration ------------------------------------------------------------
export type ContactOutcome =
  | { ok: true; email: string; source: "rdap_registrant_org" | "contact_mx"; detail: Record<string, unknown> }
  | { ok: false; reason: "no_contact"; detail: Record<string, unknown> }
  | { ok: false; reason: "retry"; detail: Record<string, unknown> };

export async function findContact(
  domain: string,
  deps: { resolver: Resolver; fetchFn: FetchFn },
): Promise<ContactOutcome> {
  const detail: Record<string, unknown> = {};

  // 1. RDAP (personne morale uniquement)
  try {
    const rdap = await fetchRdap(domain, deps.fetchFn);
    const reg = parseRdapRegistrant(rdap);
    detail.registrant_org = reg.isOrganization;
    if (reg.isOrganization && reg.email) {
      const emailDomain = reg.email.split("@")[1];
      const mx = await deps.resolver.mx(emailDomain);
      if (hasUsableMx(mx)) {
        return { ok: true, email: reg.email, source: "rdap_registrant_org", detail };
      }
      detail.rdap_email_mx = false;
    }
  } catch (e) {
    detail.rdap_error = (e as Error).message; // non bloquant : on passe au MX
  }

  // 2. contact@domaine si MX valide
  const mx = await deps.resolver.mx(domain);
  if (mx === null) return { ok: false, reason: "retry", detail: { ...detail, mx: "temporary_failure" } };
  if (hasUsableMx(mx)) {
    const email = `contact@${domain}`;
    if (isValidEmailSyntax(email)) return { ok: true, email, source: "contact_mx", detail: { ...detail, mx: true } };
  }
  return { ok: false, reason: "no_contact", detail: { ...detail, mx: false } };
}
