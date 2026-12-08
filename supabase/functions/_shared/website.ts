// Étape 2 : le domaine a-t-il un site ?
//  - pas de A/AAAA                         -> no_site (aucune requête HTTP)
//  - pas de réponse HTTP / 404 / 5xx        -> no_site
//  - page parking / page par défaut / vide  -> parked
//  - redirection vers un autre site         -> has_site (le domaine sert déjà)
//  - 401/403/429, contenu réel              -> has_site (prudence : exclu)
// Une seule visite par domaine : http://<domaine>/, au plus 3 redirections suivies.
import { hasUsableMx, Resolver } from "./dns.ts";
import { FetchFn, USER_AGENT } from "./http.ts";

export type SiteStatus = "no_site" | "parked" | "has_site";

export interface Fingerprint {
  provider: string;
  kind: "html" | "redirect_host";
  pattern: string;
}

export interface SiteCheckResult {
  status: SiteStatus | "retry";
  hasMx: boolean | null;
  detail: Record<string, unknown>;
}

export const HTTP_TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 3;
const MAX_BODY_BYTES = 256 * 1024;
/** Les empreintes html ne s'appliquent qu'aux pages au texte visible court. */
export const SHORT_PAGE_CHARS = 3000;
/** En dessous, la page est considérée vide. */
export const EMPTY_PAGE_CHARS = 40;

export function visibleText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function pageTitle(html: string): string | null {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? m[1].replace(/\s+/g, " ").trim().slice(0, 120) : null;
}

/** Domaine enregistrable simplifié (deux derniers labels) : suffisant pour comparer à un .fr */
export function registrable(host: string): string {
  return host.toLowerCase().replace(/\.$/, "").split(".").slice(-2).join(".");
}

export function matchHtmlFingerprint(html: string, fps: Fingerprint[]): Fingerprint | null {
  const htmlFps = fps.filter((f) => f.kind === "html");
  // 1. Titre de la page : fiable quelle que soit la longueur (pages d'attente OVH très bavardes).
  const title = (pageTitle(html) ?? "").toLowerCase();
  const byTitle = title ? htmlFps.find((f) => title.includes(f.pattern.toLowerCase())) : undefined;
  if (byTitle) return byTitle;
  // 2. Corps de la page : seulement si le texte visible est court (évite les faux positifs).
  if (visibleText(html).length >= SHORT_PAGE_CHARS) return null;
  const hay = html.toLowerCase();
  return htmlFps.find((f) => hay.includes(f.pattern.toLowerCase())) ?? null;
}

export function matchRedirectHost(host: string, fps: Fingerprint[]): Fingerprint | null {
  const h = host.toLowerCase();
  return fps.find((f) => f.kind === "redirect_host" && (h === f.pattern || h.endsWith("." + f.pattern))) ?? null;
}

async function readLimited(res: Response): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < MAX_BODY_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  reader.cancel().catch(() => {});
  const buf = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) {
    buf.set(c.subarray(0, Math.min(c.length, size - off)), off);
    off += c.length;
    if (off >= size) break;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(buf);
}

export async function checkWebsite(
  domain: string,
  deps: { resolver: Resolver; fetchFn: FetchFn; fingerprints: Fingerprint[] },
): Promise<SiteCheckResult> {
  const { resolver, fetchFn, fingerprints } = deps;
  const [a, aaaa, mx] = await Promise.all([resolver.a(domain), resolver.aaaa(domain), resolver.mx(domain)]);
  const hasMx = mx === null ? null : hasUsableMx(mx);
  const dnsDetail = { a: a?.length ?? null, aaaa: aaaa?.length ?? null, mx: hasMx };

  if (a === null && aaaa === null) {
    return { status: "retry", hasMx, detail: { ...dnsDetail, reason: "dns_temporary_failure" } };
  }
  if ((a?.length ?? 0) === 0 && (aaaa?.length ?? 0) === 0) {
    return { status: "no_site", hasMx, detail: { ...dnsDetail, reason: "no_address_record" } };
  }

  // Une visite, redirections suivies manuellement (max 3) dans le même délai de 5 s.
  const deadline = AbortSignal.timeout(HTTP_TIMEOUT_MS);
  let url = new URL(`http://${domain}/`);
  let res: Response | null = null;
  const hops: string[] = [];
  try {
    for (let i = 0; i <= MAX_REDIRECTS; i++) {
      res = await fetchFn(url, {
        redirect: "manual",
        signal: deadline,
        headers: { "user-agent": USER_AGENT, accept: "text/html,*/*;q=0.5" },
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        const next = new URL(res.headers.get("location")!, url);
        await res.body?.cancel().catch(() => {});
        hops.push(next.host);
        const parkingHop = matchRedirectHost(next.hostname, fingerprints);
        if (parkingHop) {
          return {
            status: "parked",
            hasMx,
            detail: { ...dnsDetail, redirect: hops, fingerprint: parkingHop.provider, reason: "redirect_to_parking" },
          };
        }
        if (registrable(next.hostname) !== registrable(domain)) {
          return {
            status: "has_site",
            hasMx,
            detail: { ...dnsDetail, redirect: hops, reason: "redirect_to_other_site" },
          };
        }
        url = next;
        continue;
      }
      break;
    }
  } catch (e) {
    return {
      status: "no_site",
      hasMx,
      detail: { ...dnsDetail, reason: "http_unreachable", error: (e as Error).name },
    };
  }

  if (!res) return { status: "no_site", hasMx, detail: { ...dnsDetail, reason: "http_unreachable" } };
  const httpDetail = { ...dnsDetail, http_status: res.status, redirect: hops.length ? hops : undefined };

  if (res.status >= 300 && res.status < 400) {
    // trop de redirections internes : le domaine est configuré, prudence
    return { status: "has_site", hasMx, detail: { ...httpDetail, reason: "too_many_redirects" } };
  }
  if ([401, 403, 429].includes(res.status)) {
    await res.body?.cancel().catch(() => {});
    return { status: "has_site", hasMx, detail: { ...httpDetail, reason: "access_restricted" } };
  }
  if (res.status >= 400) {
    await res.body?.cancel().catch(() => {});
    return { status: "no_site", hasMx, detail: { ...httpDetail, reason: "http_error" } };
  }

  let html: string;
  try {
    html = await readLimited(res);
  } catch {
    return { status: "no_site", hasMx, detail: { ...httpDetail, reason: "http_body_timeout" } };
  }
  const title = pageTitle(html);
  const fp = matchHtmlFingerprint(html, fingerprints);
  if (fp) {
    return { status: "parked", hasMx, detail: { ...httpDetail, title, fingerprint: fp.provider, pattern: fp.pattern } };
  }
  // Page vide… sauf application JavaScript (SPA) : contenu rendu côté client = vrai site.
  if (visibleText(html).length < EMPTY_PAGE_CHARS && !/<script\b/i.test(html)) {
    return { status: "parked", hasMx, detail: { ...httpDetail, title, reason: "empty_page" } };
  }
  return { status: "has_site", hasMx, detail: { ...httpDetail, title, reason: "content" } };
}
