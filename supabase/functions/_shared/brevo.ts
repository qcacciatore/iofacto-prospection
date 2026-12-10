// Envoi d'un email via l'API transactionnelle Brevo (POST /v3/smtp/email).
// Clé : secret Supabase BREVO_API_KEY (jamais en base, jamais dans le dépôt).
// Schéma vérifié dans le SDK officiel @getbrevo/brevo 6.2.0 (SendTransacEmailRequest).

export const BREVO_URL = "https://api.brevo.com/v3/smtp/email";

export type OutgoingEmail = {
  to: string;
  senderName: string;
  senderEmail: string;
  replyTo: string;
  subject: string;
  text: string;
  htmlFragment: string;
  unsubscribeUrl: string;
  idempotencyKey: string;
};

/**
 * Issue d'un échec :
 *  - "lead"      : le problème tient au message ou au destinataire (tentative comptée) ;
 *  - "transient" : Brevo indisponible / limite de débit (tentative rendue, on réessaiera) ;
 *  - "config"    : clé refusée, compte bloqué ou sans crédit (tentative rendue, on arrête tout) ;
 *  - "ambiguous" : on ne sait pas si le message est parti (délai dépassé) : ne jamais réessayer.
 */
export type FailureKind = "lead" | "transient" | "config" | "ambiguous";

export class SendError extends Error {
  constructor(message: string, readonly kind: FailureKind) {
    super(message);
  }
}

export function wrapHtml(fragment: string, subject: string): string {
  const esc = subject.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${esc}</title></head>` +
    `<body style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#222">${fragment}</body></html>`;
}

export function buildPayload(m: OutgoingEmail, withListUnsubscribe = true): Record<string, unknown> {
  const headers: Record<string, string> = { "IdempotencyKey": m.idempotencyKey };
  if (withListUnsubscribe) {
    // RFC 2369 / RFC 8058 : bouton « se désabonner » de Gmail et Outlook, traité par la fonction unsubscribe.
    headers["List-Unsubscribe"] = `<${m.unsubscribeUrl}>`;
    headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }
  return {
    sender: { name: m.senderName, email: m.senderEmail },
    // Pas de nom affiché pour le destinataire (minimisation) ; consentement au suivi : non
    // (ouvertures et clics anonymisés si l'option est active sur le compte).
    to: [{ email: m.to, contactPixelTrackingConsent: false }],
    replyTo: { email: m.replyTo, name: m.senderName },
    subject: m.subject,
    textContent: m.text,
    htmlContent: wrapHtml(m.htmlFragment, m.subject),
    headers,
    tags: ["prospection"],
  };
}

export function classify(status: number): FailureKind {
  if (status === 401 || status === 402 || status === 403) return "config";
  if (status === 429 || status >= 500) return "transient";
  return "lead";
}

export async function sendEmail(
  m: OutgoingEmail,
  opts: { apiKey: string; fetchFn?: typeof fetch; timeoutMs?: number },
): Promise<{ messageId: string; listUnsubscribeHeader: boolean }> {
  const fetchFn = opts.fetchFn ?? fetch;
  const attempt = async (withLU: boolean) => {
    try {
      return await fetchFn(BREVO_URL, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json", "api-key": opts.apiKey },
        body: JSON.stringify(buildPayload(m, withLU)),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
      });
    } catch (e) {
      const err = e as Error;
      // Requête partie mais réponse perdue : le message a pu être envoyé.
      if (err.name === "TimeoutError" || err.name === "AbortError") throw new SendError("délai dépassé", "ambiguous");
      // Échec de connexion : rien n'est parti.
      throw new SendError("réseau : " + err.message, "transient");
    }
  };

  let withLU = true;
  let res = await attempt(true);
  if (res.status === 400) {
    // Brevo refuse certains en-têtes « standard » : on réessaie une fois sans List-Unsubscribe
    // (le lien « Ne plus être contacté » reste dans le pied de message).
    const body = await res.text();
    if (/header/i.test(body)) {
      withLU = false;
      res = await attempt(false);
    } else {
      throw new SendError(`HTTP 400 : ${body.slice(0, 300)}`, "lead");
    }
  }
  if (res.status !== 201 && res.status !== 200 && res.status !== 202) {
    const body = (await res.text()).slice(0, 300);
    throw new SendError(`HTTP ${res.status} : ${body}`, classify(res.status));
  }
  const data = await res.json().catch(() => ({}));
  const messageId = data?.messageId ?? data?.messageIds?.[0];
  if (typeof messageId !== "string" || !messageId) throw new SendError("réponse sans messageId", "ambiguous");
  return { messageId, listUnsubscribeHeader: withLU };
}
