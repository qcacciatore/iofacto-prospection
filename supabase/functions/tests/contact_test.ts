import { assertEquals } from "jsr:@std/assert@1";
import { findContact, parseRdapRegistrant } from "../_shared/contact.ts";
import { Resolver } from "../_shared/dns.ts";

const rdap = (kind: string | null, email: string | null) => ({
  objectClassName: "domain",
  entities: [{
    roles: ["registrar"],
    entities: [],
  }, {
    roles: ["registrant"],
    vcardArray: ["vcard", [
      ["version", {}, "text", "4.0"],
      ["fn", {}, "text", "MENUISERIE DUPONT"],
      ...(kind ? [["kind", {}, "text", kind]] : []),
      ...(email ? [["email", {}, "text", email]] : []),
    ]],
  }],
});

function resolver(mx: Record<string, string[] | null>): Resolver {
  return {
    a: () => Promise.resolve([]),
    aaaa: () => Promise.resolve([]),
    mx: (d) => Promise.resolve(mx[d] === null ? null : (mx[d] ?? []).map((exchange) => ({ preference: 10, exchange }))),
  };
}

const fetchJson = (body: unknown, status = 200) => () =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/rdap+json" } }));

Deno.test("RDAP : personne morale explicite seulement", () => {
  assertEquals(parseRdapRegistrant(rdap("org", "Gerance@Dupont-Bois.FR")), { isOrganization: true, email: "gerance@dupont-bois.fr" });
  assertEquals(parseRdapRegistrant(rdap("individual", "jean@gmail.com")).isOrganization, false);
  assertEquals(parseRdapRegistrant(rdap(null, "jean@gmail.com")).isOrganization, false);
});

Deno.test("RDAP : adresses masquées ignorées", () => {
  assertEquals(parseRdapRegistrant(rdap("org", "redacted@nic.fr")).email, null);
  assertEquals(parseRdapRegistrant(rdap("org", "x@contactprivacy.com")).email, null);
});

Deno.test("personne morale avec email + MX -> source rdap_registrant_org", async () => {
  const r = await findContact("x.fr", { resolver: resolver({ "dupont-bois.fr": ["mx1"] }), fetchFn: fetchJson(rdap("org", "gerance@dupont-bois.fr")) });
  assertEquals(r.ok && [r.email, r.source], ["gerance@dupont-bois.fr", "rdap_registrant_org"]);
});

Deno.test("personne physique : email RDAP jamais utilisé, repli contact@ si MX", async () => {
  const r = await findContact("x.fr", { resolver: resolver({ "x.fr": ["mx1"], "gmail.com": ["mx"] }), fetchFn: fetchJson(rdap("individual", "jean@gmail.com")) });
  assertEquals(r.ok && [r.email, r.source], ["contact@x.fr", "contact_mx"]);
});

Deno.test("RDAP en erreur : repli contact@ si MX", async () => {
  const r = await findContact("x.fr", { resolver: resolver({ "x.fr": ["mx1"] }), fetchFn: fetchJson({}, 503) });
  assertEquals(r.ok && r.source, "contact_mx");
});

Deno.test("pas de MX (ou null MX) -> no_contact ; échec DNS -> retry", async () => {
  let r = await findContact("x.fr", { resolver: resolver({}), fetchFn: fetchJson(rdap(null, null)) });
  assertEquals(!r.ok && r.reason, "no_contact");
  r = await findContact("x.fr", { resolver: resolver({ "x.fr": ["."] }), fetchFn: fetchJson(rdap(null, null)) });
  assertEquals(!r.ok && r.reason, "no_contact");
  r = await findContact("x.fr", { resolver: resolver({ "x.fr": null }), fetchFn: fetchJson(rdap(null, null)) });
  assertEquals(!r.ok && r.reason, "retry");
});

Deno.test("jamais d'adresse nominative devinée", async () => {
  const r = await findContact("dupont.fr", { resolver: resolver({ "dupont.fr": ["mx1"] }), fetchFn: fetchJson(rdap("org", null)) });
  assertEquals(r.ok && r.email, "contact@dupont.fr");
});
