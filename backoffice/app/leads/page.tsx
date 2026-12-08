import { requireAdmin } from "@/lib/supabase";
import { NotAdmin } from "../not-admin";

export const dynamic = "force-dynamic";
const STATUSES = ["new", "qualified", "pending_review", "ready", "sent", "rejected", "unsubscribed"];

export default async function Leads({ searchParams }: { searchParams: Promise<{ status?: string; reason?: string; q?: string }> }) {
  const { sb, isAdmin } = await requireAdmin();
  if (!isAdmin) return <NotAdmin />;
  const { status, reason, q } = await searchParams;

  let query = sb.from("leads")
    .select("id, domain, siren, company_name, naf_code, company_created_at, match_score, contact_email, contact_source, status, reject_reason, created_at, match_detail")
    .order("created_at", { ascending: false }).limit(200);
  if (status && STATUSES.includes(status)) query = query.eq("status", status);
  if (reason) query = query.eq("reject_reason", reason);
  if (q) query = query.ilike("domain", `%${q.replace(/[%_]/g, "")}%`);
  const { data, error } = await query;

  return (
    <>
      <h1>Leads</h1>
      <form className="filters">
        <select name="status" defaultValue={status ?? ""}>
          <option value="">tous statuts</option>
          {STATUSES.map((s) => <option key={s}>{s}</option>)}
        </select>
        <input name="reason" placeholder="raison de rejet" defaultValue={reason ?? ""} />
        <input name="q" placeholder="domaine contient…" defaultValue={q ?? ""} />
        <button>Filtrer</button>
      </form>
      {error && <p className="err">{error.message}</p>}
      <table>
        <thead><tr><th>Domaine</th><th>Statut</th><th>Entreprise</th><th>SIREN</th><th>NAF</th><th>Créée le</th><th>Score</th><th>Nom rapproché</th><th>Contact</th><th>Créé</th></tr></thead>
        <tbody>
          {(data ?? []).map((l) => {
            const best = (l.match_detail as { best?: { matched_name?: string; matched_field?: string } } | null)?.best;
            return (
              <tr key={l.id}>
                <td>{l.domain}</td>
                <td><span className={`pill ${l.status}`}>{l.status}</span>{l.reject_reason && <div className="muted"><code>{l.reject_reason}</code></div>}</td>
                <td>{l.company_name ?? "—"}</td>
                <td>{l.siren ? <a href={`https://annuaire-entreprises.data.gouv.fr/entreprise/${l.siren}`} target="_blank" rel="noreferrer">{l.siren}</a> : "—"}</td>
                <td>{l.naf_code ?? "—"}</td>
                <td>{l.company_created_at ?? "—"}</td>
                <td className="n">{l.match_score ?? "—"}</td>
                <td className="muted">{best?.matched_name ? `${best.matched_name} (${best.matched_field})` : "—"}</td>
                <td>{l.contact_email ?? "—"}{l.contact_source && <div className="muted">{l.contact_source}</div>}</td>
                <td className="muted">{new Date(l.created_at).toLocaleString("fr-FR")}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="muted">200 lignes max.</p>
    </>
  );
}
