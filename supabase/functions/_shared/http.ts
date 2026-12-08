export const USER_AGENT =
  "IOfactoBot/1.0 (+https://iofacto.fr/donnees-personnelles; verification de mise en ligne de nouveaux domaines)";

export type FetchFn = (input: string | URL, init?: RequestInit) => Promise<Response>;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Exécute fn sur chaque élément avec au plus `limit` appels simultanés. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return out;
}
