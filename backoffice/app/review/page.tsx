import { requireAdmin } from "@/lib/supabase";
import { NotAdmin } from "../not-admin";

export const dynamic = "force-dynamic";

export default async function Review({ searchParams }: { searchParams: Promise<{ status?: string; ok?: string }> }) {
  const { sb, isAdmin } = await requireAdmin();
  if (!isAdmin) return <NotAdmin />;
  const { status, ok } = await searchParams;
  const st = status === "ready" ? "ready" : "pending_review";

  const [{ data, error }, { data: missing }, counts] = await Promise.all([
    sb.from("leads")
      .select("id, domain, company_name, naf_code, naf_label, contact_email, updated_at, drafts(subject, llm_payload, reviewed_at)")
      .eq("status", st).order("updated_at", { ascending: true }).limit(200),
    sb.rpc("sender_settings_missing"),
    Promise.all(["pending_review", "ready", "qualified"].map((s) =>
      sb.from("leads").select("id", { count: "exact", head: true }).eq("status", s).then((r) => r.count ?? 0))),
  ]);

  return (
    <>
      <h1>Relecture des brouillons</h1>
      {ok && <p className="okmsg">{ok}</p>}
      {Array.isArray(missing) && missing.length > 0 && (
        <p className="err">Rédaction en pause : identité de l&apos;expéditeur incomplète ({missing.join(", ")}). <a href="/settings">Compléter les réglages</a></p>
      )}
      <p className="filters">
        <a className={st === "pending_review" ? "tab on" : "tab"} href="/review">À relire ({counts[0]})</a>
        <a className={st === "ready" ? "tab on" : "tab"} href="/review?status=ready">Validés ({counts[1]})</a>
        <span className="muted">· {counts[2]} lead(s) qualifié(s) en attente de rédaction</span>
      </p>
      {error && <p className="err">{error.message}</p>}
      <table>
        <thead><tr><th>Domaine</th><th>Entreprise</th><th>Activité</th><th>Secteur (LLM)</th><th>Objet</th><th>Contact</th><th></th></tr></thead>
        <tbody>
          {(data ?? []).map((l) => {
            const d = (Array.isArray(l.drafts) ? l.drafts[0] : l.drafts) as { subject?: string; llm_payload?: { secteur?: string } } | null;
            return (
              <tr key={l.id}>
                <td>{l.domain}</td>
                <td>{l.company_name ?? "—"}</td>
                <td>{l.naf_code}<div className="muted">{l.naf_label}</div></td>
                <td>{d?.llm_payload?.secteur ?? "—"}</td>
                <td>{d?.subject ?? "—"}</td>
                <td>{l.contact_email}</td>
                <td><a href={`/review/${l.id}`}>{st === "ready" ? "Voir" : "Relire →"}</a></td>
              </tr>
            );
          })}
          {(data ?? []).length === 0 && <tr><td colSpan={7} className="muted">Rien à afficher.</td></tr>}
        </tbody>
      </table>
    </>
  );
}
