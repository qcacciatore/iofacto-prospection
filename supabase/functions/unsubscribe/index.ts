// Désinscription (R5/R6). Fonction publique (verify_jwt = false) : la sécurité
// repose sur le jeton signé (HMAC, clé dans Vault) vérifié en base.
//
//  * POST JSON {"t": "..."}            : bouton de la page iofacto.com/unsubscribe
//  * POST ?t=... (List-Unsubscribe=One-Click, RFC 8058) : désinscription en un clic
//    depuis Gmail / Outlook, déclenchée par l'en-tête List-Unsubscribe-Post.
//  * GET ?t=...                       : ne modifie rien (les antivirus de messagerie
//    ouvrent les liens) ; redirige vers la page de confirmation du site.
import { serviceClient } from "../_shared/supabase.ts";

const SITE = "https://iofacto.com";
const ALLOWED_ORIGINS = new Set([SITE, "https://www.iofacto.com"]);
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  return ALLOWED_ORIGINS.has(origin)
    ? { "access-control-allow-origin": origin, "access-control-allow-methods": "POST, OPTIONS",
        "access-control-allow-headers": "content-type", "vary": "origin" }
    : {};
}

function reply(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status, headers: { "content-type": "application/json", "cache-control": "no-store", ...cors(req) },
  });
}

async function tokenFrom(req: Request, url: URL): Promise<{ token: string | null; source: "unsubscribe_link" | "one_click" }> {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    try {
      const body = await req.json();
      return { token: typeof body?.t === "string" ? body.t : null, source: "unsubscribe_link" };
    } catch {
      return { token: null, source: "unsubscribe_link" };
    }
  }
  // RFC 8058 : corps « List-Unsubscribe=One-Click », jeton dans l'URL.
  return { token: url.searchParams.get("t"), source: "one_click" };
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method === "GET") {
    const t = url.searchParams.get("t") ?? "";
    const target = TOKEN_RE.test(t) ? `${SITE}/unsubscribe?t=${t}` : `${SITE}/unsubscribe`;
    return new Response(null, { status: 303, headers: { location: target } });
  }
  if (req.method !== "POST") return reply(req, { error: "method not allowed" }, 405);

  const { token, source } = await tokenFrom(req, url);
  if (!token || !TOKEN_RE.test(token)) return reply(req, { ok: false, error: "invalid" }, 400);

  const db = serviceClient();
  const { data, error } = await db.rpc("unsubscribe_by_token", { p_token: token, p_source: source });
  if (error) {
    console.error("unsubscribe", error.message);
    return reply(req, { ok: false, error: "server" }, 500);
  }
  if (data !== "ok") return reply(req, { ok: false, error: "invalid" }, 400);
  return reply(req, { ok: true });
});
