import { requireAdmin } from "@/lib/supabase";
import { NotAdmin } from "./not-admin";

export const dynamic = "force-dynamic";

type Funnel = {
  day: string; domains: number; pending_check: number; has_site: number; parked: number; no_site: number;
  check_error: number; leads: number; leads_new: number; qualified: number; rejected: number;
};

const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)} %` : "—");

export default async function Dashboard() {
  const { sb, isAdmin } = await requireAdmin();
  if (!isAdmin) return <NotAdmin />;

  const since = new Date(Date.now() - 14 * 86400_000).toISOString().slice(0, 10);
  const [{ data: funnel }, { data: reasons }] = await Promise.all([
    sb.from("v_daily_funnel").select("*").gte("day", since).order("day", { ascending: false }),
    sb.from("v_reject_reasons").select("*").gte("day", since),
  ]);
  const rows = (funnel ?? []) as Funnel[];
  const tot = rows.reduce(
    (a, r) => ({ domains: a.domains + r.domains, noSite: a.noSite + r.no_site + r.parked, qualified: a.qualified + r.qualified, rejected: a.rejected + r.rejected }),
    { domains: 0, noSite: 0, qualified: 0, rejected: 0 },
  );
  const byReason = new Map<string, number>();
  for (const r of (reasons ?? []) as { reject_reason: string; n: number }[]) {
    byReason.set(r.reject_reason, (byReason.get(r.reject_reason) ?? 0) + r.n);
  }

  return (
    <>
      <h1>Tableau de bord · 14 derniers jours</h1>
      <div className="kpis">
        <div className="kpi"><div className="v">{tot.domains.toLocaleString("fr-FR")}</div><div className="l">domaines ingérés</div></div>
        <div className="kpi"><div className="v">{tot.noSite.toLocaleString("fr-FR")}</div><div className="l">sans site ou parking ({pct(tot.noSite, tot.domains)})</div></div>
        <div className="kpi"><div className="v">{tot.qualified.toLocaleString("fr-FR")}</div><div className="l">leads qualifiés ({pct(tot.qualified, tot.domains)} des domaines)</div></div>
        <div className="kpi"><div className="v">{tot.rejected.toLocaleString("fr-FR")}</div><div className="l">leads rejetés</div></div>
      </div>

      <h2>Entonnoir par date d&apos;enregistrement</h2>
      <table>
        <thead><tr><th>Jour</th><th>Domaines</th><th>À vérifier</th><th>Site</th><th>Parking</th><th>Sans site</th><th>Erreur</th><th>Leads (SIREN)</th><th>En attente contact</th><th>Qualifiés</th><th>Taux qualif.</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.day}>
              <td>{r.day}</td><td className="n">{r.domains}</td><td className="n">{r.pending_check}</td><td className="n">{r.has_site}</td>
              <td className="n">{r.parked}</td><td className="n">{r.no_site}</td><td className="n">{r.check_error}</td>
              <td className="n">{r.leads - r.rejected}</td><td className="n">{r.leads_new}</td><td className="n">{r.qualified}</td>
              <td className="n">{pct(r.qualified, r.domains)}</td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={11} className="muted">Aucune donnée pour l&apos;instant.</td></tr>}
        </tbody>
      </table>

      <h2>Raisons de rejet</h2>
      <table>
        <thead><tr><th>Raison</th><th>Nombre</th></tr></thead>
        <tbody>
          {[...byReason.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => (
            <tr key={k}><td><code>{k}</code></td><td className="n">{v}</td></tr>
          ))}
          {!byReason.size && <tr><td colSpan={2} className="muted">—</td></tr>}
        </tbody>
      </table>
    </>
  );
}
