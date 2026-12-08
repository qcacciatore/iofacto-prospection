import { assertEquals } from "jsr:@std/assert@1";
import { Resolver } from "../_shared/dns.ts";
import { checkWebsite, Fingerprint } from "../_shared/website.ts";

const FPS: Fingerprint[] = [
  { provider: "sedo", kind: "redirect_host", pattern: "sedoparking.com" },
  { provider: "godaddy", kind: "html", pattern: "this web page is parked" },
  { provider: "generic", kind: "html", pattern: "coming soon" },
];

function resolver(a: string[] | null, mx: string[] = []): Resolver {
  return {
    a: () => Promise.resolve(a),
    aaaa: () => Promise.resolve(a === null ? null : []),
    mx: () => Promise.resolve(mx.map((exchange) => ({ preference: 10, exchange }))),
  };
}

type Route = { status: number; body?: string; location?: string } | "throw";
function fakeFetch(routes: Record<string, Route>) {
  const calls: string[] = [];
  const fn = (input: string | URL) => {
    const url = String(input);
    calls.push(url);
    const r = routes[url];
    if (!r || r === "throw") return Promise.reject(new TypeError("connection refused"));
    const headers = new Headers(r.location ? { location: r.location } : {});
    return Promise.resolve(new Response(r.body ?? "", { status: r.status, headers }));
  };
  return { fn, calls };
}

const longText = "<html><body>" + "Nos services de menuiserie sur mesure. ".repeat(100) + "</body></html>";

Deno.test("pas d'enregistrement A/AAAA -> no_site, aucune requête HTTP", async () => {
  const f = fakeFetch({});
  const r = await checkWebsite("x.fr", { resolver: resolver([], ["mx.x.fr"]), fetchFn: f.fn, fingerprints: FPS });
  assertEquals(r.status, "no_site");
  assertEquals(r.hasMx, true);
  assertEquals(f.calls.length, 0);
});

Deno.test("échec DNS temporaire -> retry", async () => {
  const r = await checkWebsite("x.fr", { resolver: resolver(null), fetchFn: fakeFetch({}).fn, fingerprints: FPS });
  assertEquals(r.status, "retry");
});

Deno.test("serveur injoignable -> no_site", async () => {
  const r = await checkWebsite("x.fr", { resolver: resolver(["1.2.3.4"]), fetchFn: fakeFetch({}).fn, fingerprints: FPS });
  assertEquals(r.status, "no_site");
});

Deno.test("page parking (empreinte html) -> parked", async () => {
  const f = fakeFetch({ "http://x.fr/": { status: 200, body: "<title>x.fr</title><h1>This Web page is parked for FREE</h1>" } });
  const r = await checkWebsite("x.fr", { resolver: resolver(["1.2.3.4"]), fetchFn: f.fn, fingerprints: FPS });
  assertEquals(r.status, "parked");
  assertEquals(r.detail.fingerprint, "godaddy");
  assertEquals(f.calls.length, 1);
});

Deno.test("vrai site contenant une expression d'empreinte -> has_site (page longue)", async () => {
  const body = longText.replace("<body>", "<body>Coming soon : notre nouvelle collection !");
  const f = fakeFetch({ "http://x.fr/": { status: 200, body } });
  const r = await checkWebsite("x.fr", { resolver: resolver(["1.2.3.4"]), fetchFn: f.fn, fingerprints: FPS });
  assertEquals(r.status, "has_site");
});

Deno.test("redirection vers une plateforme de parking -> parked", async () => {
  const f = fakeFetch({ "http://x.fr/": { status: 302, location: "https://ww1.sedoparking.com/x.fr" } });
  const r = await checkWebsite("x.fr", { resolver: resolver(["1.2.3.4"]), fetchFn: f.fn, fingerprints: FPS });
  assertEquals(r.status, "parked");
});

Deno.test("redirection http->https puis contenu réel -> has_site, 2 requêtes max", async () => {
  const f = fakeFetch({
    "http://x.fr/": { status: 301, location: "https://www.x.fr/" },
    "https://www.x.fr/": { status: 200, body: longText },
  });
  const r = await checkWebsite("x.fr", { resolver: resolver(["1.2.3.4"]), fetchFn: f.fn, fingerprints: FPS });
  assertEquals(r.status, "has_site");
  assertEquals(f.calls.length, 2);
});

Deno.test("redirection vers un autre site -> has_site", async () => {
  const f = fakeFetch({ "http://x.fr/": { status: 301, location: "https://grande-marque.com/" } });
  const r = await checkWebsite("x.fr", { resolver: resolver(["1.2.3.4"]), fetchFn: f.fn, fingerprints: FPS });
  assertEquals(r.status, "has_site");
  assertEquals(f.calls.length, 1);
});

Deno.test("403 -> has_site (prudence), 404 -> no_site", async () => {
  let r = await checkWebsite("x.fr", { resolver: resolver(["1.2.3.4"]), fetchFn: fakeFetch({ "http://x.fr/": { status: 403 } }).fn, fingerprints: FPS });
  assertEquals(r.status, "has_site");
  r = await checkWebsite("x.fr", { resolver: resolver(["1.2.3.4"]), fetchFn: fakeFetch({ "http://x.fr/": { status: 404 } }).fn, fingerprints: FPS });
  assertEquals(r.status, "no_site");
});

Deno.test("page vide -> parked ; application JS (SPA) -> has_site", async () => {
  let r = await checkWebsite("x.fr", { resolver: resolver(["1.2.3.4"]), fetchFn: fakeFetch({ "http://x.fr/": { status: 200, body: "<html><body></body></html>" } }).fn, fingerprints: FPS });
  assertEquals(r.status, "parked");
  r = await checkWebsite("x.fr", { resolver: resolver(["1.2.3.4"]), fetchFn: fakeFetch({ "http://x.fr/": { status: 200, body: '<div id="root"></div><script src="/app.js"></script>' } }).fn, fingerprints: FPS });
  assertEquals(r.status, "has_site");
});

Deno.test("null MX (RFC 7505) n'est pas un MX utilisable", async () => {
  const r = await checkWebsite("x.fr", { resolver: resolver([], ["."]), fetchFn: fakeFetch({}).fn, fingerprints: FPS });
  assertEquals(r.hasMx, false);
});

Deno.test("empreinte dans le <title> : parked même si la page est longue", async () => {
  const body = longText.replace("<html>", "<html><head><title>Coming soon</title></head>");
  const r = await checkWebsite("x.fr", { resolver: resolver(["1.2.3.4"]), fetchFn: fakeFetch({ "http://x.fr/": { status: 200, body } }).fn, fingerprints: FPS });
  assertEquals(r.status, "parked");
});
