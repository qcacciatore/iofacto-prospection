import { requireAdmin } from "@/lib/supabase";
import { NotAdmin } from "../../not-admin";
import { approveDraft, regenerateDraft, rejectLead, saveDraft, sendTest, unapproveDraft } from "../actions";

export const dynamic = "force-dynamic";

type Payload = { secteur?: string; besoin_probable?: string; accroche?: string; model?: string; offer_prefix?: string };

export default async function ReviewOne({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ err?: string; ok?: string }>;
}) {
  const { sb, isAdmin } = await requireAdmin();
  if (!isAdmin) return <NotAdmin />;
  const { id } = await params;
  const { err, ok } = await searchParams;

  const { data: l, error } = await sb.from("leads")
    .select("id, domain, siren, company_name, naf_code, naf_label, company_created_at, contact_email, contact_source, status, drafts(subject, body_core, body_text, body_html, llm_payload, reviewed_at, updated_at)")
    .eq("id", id).maybeSingle();
  if (error || !l) return <p className="err">{error?.message ?? "Lead introuvable"}</p>;
  const d = (Array.isArray(l.drafts) ? l.drafts[0] : l.drafts) as {
    subject: string; body_core: string; body_text: string; body_html: string; llm_payload: Payload | null; reviewed_at: string | null;
  } | null;
  const editable = l.status === "pending_review";
  const footer = d ? d.body_text.slice(d.body_text.lastIndexOf("\n-- \n") + 1) : "";

  return (
    <>
      <p><a href="/review">← Retour à la liste</a></p>
      <h1>{l.domain} <span className={`pill ${l.status}`}>{l.status}</span></h1>
      {err && <p className="err">{err}</p>}
      {ok && <p className="okmsg">{ok}</p>}

      <div className="cols">
        <section className="card">
          <h2>Entreprise</h2>
          <dl>
            <dt>Raison sociale</dt><dd>{l.company_name}</dd>
            <dt>SIREN</dt><dd><a href={`https://annuaire-entreprises.data.gouv.fr/entreprise/${l.siren}`} target="_blank" rel="noreferrer">{l.siren}</a></dd>
            <dt>Activité</dt><dd>{l.naf_code} — {l.naf_label}</dd>
            <dt>Créée le</dt><dd>{l.company_created_at ?? "—"}</dd>
            <dt>Destinataire</dt><dd>{l.contact_email} <span className="muted">({l.contact_source})</span></dd>
          </dl>
          <h2>Analyse du LLM (non envoyée)</h2>
          <dl>
            <dt>Secteur</dt><dd>{d?.llm_payload?.secteur ?? "—"}</dd>
            <dt>Besoin probable</dt><dd>{d?.llm_payload?.besoin_probable ?? "—"}</dd>
            <dt>Offre utilisée</dt><dd><code>{d?.llm_payload?.offer_prefix || "défaut"}</code> · modèle <code>{d?.llm_payload?.model}</code></dd>
          </dl>
        </section>

        <section className="card">
          <h2>Message</h2>
          {!d && <p className="muted">Pas encore de brouillon.</p>}
          {d && (
            <form action={saveDraft} className="draft">
              <input type="hidden" name="lead_id" value={l.id} />
              <label>Objet<input name="subject" defaultValue={d.subject} maxLength={150} disabled={!editable} /></label>
              <label>Corps (modifiable)
                <textarea name="body_core" defaultValue={d.body_core} rows={18} disabled={!editable} />
              </label>
              <label>Pied de message (ajouté automatiquement, non modifiable)
                <pre className="footer">{footer}</pre>
              </label>
              {editable && <button>Enregistrer les modifications</button>}
            </form>
          )}
          {d && (
            <details>
              <summary>Aperçu HTML</summary>
              <iframe className="preview" sandbox="" srcDoc={d.body_html} title="Aperçu" />
            </details>
          )}
        </section>
      </div>

      <div className="actions">
        {editable && d && (
          <form action={approveDraft}><input type="hidden" name="lead_id" value={l.id} /><button className="ok">Approuver</button></form>
        )}
        {d && (
          <form action={sendTest} className="reject"><input type="hidden" name="lead_id" value={l.id} /><input name="to" type="email" placeholder="(facultatif) adresse mail-tester.com" pattern=".+@srv1\.mail-tester\.com" /><button className="ghost">M&apos;envoyer un test</button></form>
        )}
        {editable && (
          <form action={regenerateDraft}><input type="hidden" name="lead_id" value={l.id} /><button className="ghost">Régénérer</button></form>
        )}
        {l.status === "ready" && (
          <form action={unapproveDraft}><input type="hidden" name="lead_id" value={l.id} /><button className="ghost">Repasser en relecture</button></form>
        )}
        {["qualified", "pending_review", "ready"].includes(l.status) && (
          <form action={rejectLead} className="reject">
            <input type="hidden" name="lead_id" value={l.id} />
            <input name="reason" placeholder="raison du rejet (obligatoire)" required maxLength={120} />
            <button className="ko">Rejeter</button>
          </form>
        )}
      </div>
      {d?.reviewed_at && <p className="muted">Validé le {new Date(d.reviewed_at).toLocaleString("fr-FR")}</p>}
    </>
  );
}
