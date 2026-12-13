import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { BREVO_URL, buildPayload, classify, type OutgoingEmail, SendError, sendEmail } from "../_shared/brevo.ts";

const msg: OutgoingEmail = {
  to: "contact@exemple.fr",
  senderName: "Quentin Cacciatore",
  senderEmail: "quentin.cacciatore@studio.iofacto.com",
  replyTo: "quentin@iofacto.com",
  subject: "Un site internet pour exemple.fr ?",
  text: "Bonjour,\n\nTexte.\n-- \nNe plus être contacté : https://iofacto.com/unsubscribe?t=abc",
  htmlFragment: "<div><p>Bonjour,</p></div>",
  unsubscribeUrl: "https://x.supabase.co/functions/v1/unsubscribe?t=abc",
  idempotencyKey: "11111111-1111-1111-1111-111111111111",
};

Deno.test("payload : texte + HTML, réponse, en-têtes de désinscription, pas de nom destinataire", () => {
  const p = buildPayload(msg) as any;
  assertEquals(p.sender, { name: "Quentin Cacciatore", email: "quentin.cacciatore@studio.iofacto.com" });
  assertEquals(p.to, [{ email: "contact@exemple.fr", contactPixelTrackingConsent: false }]);
  assertEquals(p.replyTo.email, "quentin@iofacto.com");
  assertEquals(p.textContent, msg.text);
  assert(p.htmlContent.startsWith("<!doctype html>") && p.htmlContent.includes("<p>Bonjour,</p>"));
  assertEquals(p.headers["List-Unsubscribe"], "<https://x.supabase.co/functions/v1/unsubscribe?t=abc>");
  assertEquals(p.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assertEquals(p.headers["IdempotencyKey"], msg.idempotencyKey);
  const sans = buildPayload(msg, false) as any;
  assertEquals(sans.headers["List-Unsubscribe"], undefined);
});

Deno.test("classement des erreurs HTTP", () => {
  assertEquals(classify(400), "lead");
  assertEquals(classify(401), "config");
  assertEquals(classify(402), "config");
  assertEquals(classify(403), "config");
  assertEquals(classify(429), "transient");
  assertEquals(classify(503), "transient");
});

function mockFetch(responses: Response[], calls: unknown[] = []): typeof fetch {
  return ((url: string, init: RequestInit) => {
    assertEquals(url, BREVO_URL);
    assertEquals((init.headers as Record<string, string>)["api-key"], "k");
    calls.push(JSON.parse(String(init.body)));
    return Promise.resolve(responses.shift()!);
  }) as unknown as typeof fetch;
}

Deno.test("succès : messageId renvoyé", async () => {
  const r = await sendEmail(msg, { apiKey: "k", fetchFn: mockFetch([new Response(JSON.stringify({ messageId: "<m1@brevo>" }), { status: 201 })]) });
  assertEquals(r, { messageId: "<m1@brevo>", listUnsubscribeHeader: true });
});

Deno.test("400 sur un en-tête : nouvel essai sans List-Unsubscribe", async () => {
  const calls: any[] = [];
  const r = await sendEmail(msg, {
    apiKey: "k",
    fetchFn: mockFetch([
      new Response(JSON.stringify({ code: "invalid_parameter", message: "Standard header not allowed" }), { status: 400 }),
      new Response(JSON.stringify({ messageId: "<m2@brevo>" }), { status: 201 }),
    ], calls),
  });
  assertEquals(r.listUnsubscribeHeader, false);
  assertEquals(calls.length, 2);
  assertEquals(calls[1].headers["List-Unsubscribe"], undefined);
});

Deno.test("400 autre : erreur imputable au lead", async () => {
  const e = await assertRejects(() =>
    sendEmail(msg, { apiKey: "k", fetchFn: mockFetch([new Response('{"message":"invalid email"}', { status: 400 })]) }), SendError);
  assertEquals((e as SendError).kind, "lead");
});

Deno.test("clé refusée : config ; délai dépassé : ambigu ; 201 sans messageId : ambigu", async () => {
  const e1 = await assertRejects(() => sendEmail(msg, { apiKey: "k", fetchFn: mockFetch([new Response("no", { status: 401 })]) }), SendError);
  assertEquals((e1 as SendError).kind, "config");
  const timeout = (() => Promise.reject(new DOMException("t", "TimeoutError"))) as unknown as typeof fetch;
  const e2 = await assertRejects(() => sendEmail(msg, { apiKey: "k", fetchFn: timeout }), SendError);
  assertEquals((e2 as SendError).kind, "ambiguous");
  const e3 = await assertRejects(() => sendEmail(msg, { apiKey: "k", fetchFn: mockFetch([new Response("{}", { status: 201 })]) }), SendError);
  assertEquals((e3 as SendError).kind, "ambiguous");
  const refused = (() => Promise.reject(new TypeError("connection refused"))) as unknown as typeof fetch;
  const e4 = await assertRejects(() => sendEmail(msg, { apiKey: "k", fetchFn: refused }), SendError);
  assertEquals((e4 as SendError).kind, "transient");
});
