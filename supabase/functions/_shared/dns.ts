// Résolution DNS : Deno.resolveDns (runtime Supabase), repli DNS-over-HTTPS.
import { FetchFn } from "./http.ts";

export type RecordType = "A" | "AAAA" | "MX";

export interface MxRecord {
  preference: number;
  exchange: string;
}

/** Résultat : liste (vide = pas d'enregistrement / NXDOMAIN), ou null = échec temporaire. */
export interface Resolver {
  a(domain: string): Promise<string[] | null>;
  aaaa(domain: string): Promise<string[] | null>;
  mx(domain: string): Promise<MxRecord[] | null>;
}

const DOH_TYPES: Record<RecordType, number> = { A: 1, AAAA: 28, MX: 15 };

export function dohResolver(fetchFn: FetchFn = fetch, endpoint = "https://cloudflare-dns.com/dns-query"): Resolver {
  async function query(domain: string, type: RecordType): Promise<string[] | null> {
    try {
      const url = `${endpoint}?name=${encodeURIComponent(domain)}&type=${type}`;
      const res = await fetchFn(url, {
        headers: { accept: "application/dns-json" },
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) return null;
      const body = await res.json();
      // Status 0 = NOERROR, 3 = NXDOMAIN ; autres = échec temporaire
      if (body.Status === 3) return [];
      if (body.Status !== 0) return null;
      return (body.Answer ?? [])
        .filter((a: { type: number }) => a.type === DOH_TYPES[type])
        .map((a: { data: string }) => a.data);
    } catch {
      return null;
    }
  }
  return {
    a: (d) => query(d, "A"),
    aaaa: (d) => query(d, "AAAA"),
    mx: async (d) => {
      const raw = await query(d, "MX");
      if (raw === null) return null;
      return raw.map((r) => {
        const [pref, host] = r.split(/\s+/);
        return { preference: Number(pref), exchange: (host ?? "").replace(/\.$/, "") };
      });
    },
  };
}

export function denoResolver(fallback: Resolver = dohResolver()): Resolver {
  // deno-lint-ignore no-explicit-any
  const D = (globalThis as any).Deno;
  async function run<T>(domain: string, type: RecordType, fb: () => Promise<T[] | null>): Promise<T[] | null> {
    if (!D?.resolveDns) return fb();
    try {
      return await D.resolveDns(domain, type, { signal: AbortSignal.timeout(4000) });
    } catch (e) {
      // NotFound = NXDOMAIN ou aucune donnée pour ce type
      if (e instanceof D.errors.NotFound) return [];
      return fb();
    }
  }
  return {
    a: (d) => run<string>(d, "A", () => fallback.a(d)),
    aaaa: (d) => run<string>(d, "AAAA", () => fallback.aaaa(d)),
    mx: (d) => run<MxRecord>(d, "MX", () => fallback.mx(d)),
  };
}

/** MX utilisable : au moins un enregistrement, et pas de « null MX » (RFC 7505). */
export function hasUsableMx(mx: MxRecord[] | null): boolean {
  if (!mx || mx.length === 0) return false;
  return mx.some((r) => r.exchange !== "" && r.exchange !== ".");
}
