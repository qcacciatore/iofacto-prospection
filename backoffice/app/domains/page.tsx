import { requireAdmin } from "@/lib/supabase";
import { NotAdmin } from "../not-admin";

export const dynamic = "force-dynamic";
const STATUSES = ["pending", "no_site", "parked", "has_site", "error"];

/** Sert aussi à affiner parking_fingerprints : on voit le <title> et la raison du classement. */
export default async function Domains({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  const { sb, isAdmin } = await requireAdmin();
  if (!isAdmin) return <NotAdmin />;
  const { status, q } = await searchParams;

  let query = sb.from("domains")
    .select("domain, registered_at, site_status, site_detail, has_mx, checked_at")
    .order("ingested_at", { ascending: false }).limit(300);
  if (status && STATUSES.includes(status)) query = query.eq("site_status", status);
  if (q) query = query.ilike("domain", `%${q.replace(/[%_]/g, "")}%`);
  const { data, error } = await query;

  return (
    <>
      <h1>Domaines</h1>
      <form className="filters">
        <select name="status" defaultValue={status ?? ""}>
          <option value="">tous</option>
          {STATUSES.map((s) => <option key={s}>{s}</option>)}
        </select>
        <input name="q" placeholder="domaine contient…" defaultValue={q ?? ""} />
        <button>Filtrer</button>
      </form>
      {error && <p className="err">{error.message}</p>}
      <table>
        <thead><tr><th>Domaine</th><th>Enregistré</th><th>Statut</th><th>Raison / empreinte</th><th>HTTP</th><th>Titre de page</th><th>MX</th></tr></thead>
        <tbody>
          {(data ?? []).map((d) => {
            const det = (d.site_detail ?? {}) as Record<string, unknown>;
            return (
              <tr key={d.domain}>
                <td>{d.domain}</td>
                <td>{d.registered_at}</td>
                <td><span className="pill">{d.site_status}</span></td>
                <td className="muted">{String(det.fingerprint ?? det.reason ?? "—")}</td>
                <td className="n">{String(det.http_status ?? "—")}</td>
                <td className="muted">{String(det.title ?? "")}</td>
                <td>{d.has_mx === null ? "—" : d.has_mx ? "oui" : "non"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
