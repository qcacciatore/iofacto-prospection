import { requireAdmin } from "@/lib/supabase";
import { NotAdmin } from "../not-admin";
import { saveOffer, saveSender } from "./actions";

export const dynamic = "force-dynamic";

export default async function Settings({ searchParams }: { searchParams: Promise<{ err?: string; ok?: string }> }) {
  const { sb, isAdmin } = await requireAdmin();
  if (!isAdmin) return <NotAdmin />;
  const { err, ok } = await searchParams;
  const [{ data: st }, { data: offers }] = await Promise.all([
    sb.from("settings").select("sender_name, sender_url, sender_legal_name, sender_siren, sender_address, privacy_url, cta_url, unsubscribe_base_url, draft_daily_cap, llm_model, daily_cap, auto_send_enabled").single(),
    sb.from("sector_offers").select("*").order("naf_prefix"),
  ]);

  return (
    <>
      <h1>Réglages</h1>
      {err && <p className="err">{err}</p>}
      {ok && <p className="okmsg">{ok}</p>}

      <section className="card">
        <h2>Expéditeur et pied de message (R3)</h2>
        <p className="muted">Ces informations composent le pied de message ajouté par la base à chaque email. Tant qu&apos;elles sont incomplètes, aucun brouillon n&apos;est rédigé.</p>
        <form action={saveSender} className="grid2">
          <label>Signature (prénom nom)<input name="sender_name" defaultValue={st?.sender_name ?? ""} /></label>
          <label>Lien dans la signature (site / offres, https://…)<input name="sender_url" type="url" defaultValue={st?.sender_url ?? ""} /></label>
          <label>Raison sociale<input value={st?.sender_legal_name ?? ""} disabled /></label>
          <label>SIREN d&apos;IOfacto<input name="sender_siren" defaultValue={st?.sender_siren ?? ""} pattern="[0-9 ]{9,11}" /></label>
          <label>Adresse postale (facultative, sinon sur la page liée)<input name="sender_address" defaultValue={st?.sender_address ?? ""} /></label>
          <label>Page « Vos données » : droits, source des données, mentions légales (https://…)<input name="privacy_url" type="url" defaultValue={st?.privacy_url ?? ""} /></label>
          <label>Lien de prise de rendez-vous (Cal.com, https://…)<input name="cta_url" type="url" defaultValue={st?.cta_url ?? ""} /></label>
          <label>Adresse de la page de désinscription<input name="unsubscribe_base_url" type="url" defaultValue={st?.unsubscribe_base_url ?? ""} /></label>
          <label>Brouillons rédigés par jour (max.)<input name="draft_daily_cap" type="number" min={0} max={300} defaultValue={st?.draft_daily_cap ?? 40} /></label>
          <div><button>Enregistrer</button></div>
        </form>
        <p className="muted">Modèle : <code>{st?.llm_model}</code> · plafond d&apos;envoi : {st?.daily_cap}/jour · envoi automatique : {st?.auto_send_enabled ? "activé" : "désactivé (validation humaine obligatoire)"}</p>
      </section>

      <h2 id="offres">Offres par secteur (R2)</h2>
      <p className="muted">Le préfixe NAF le plus long l&apos;emporte (ex. <code>96.02</code> avant <code>96</code>) ; préfixe vide = offre par défaut. Pas de lien dans le texte.</p>
      <table>
        <thead><tr><th>Préfixe NAF</th><th>Secteur</th><th>Texte de l&apos;offre</th><th>Active</th><th></th></tr></thead>
        <tbody>
          {[...(offers ?? []), { naf_prefix: null, label: "", offer: "", enabled: true }].map((o) => (
            <tr key={o.naf_prefix ?? "new"}>
              <td colSpan={5}>
                <form action={saveOffer} className="offer">
                  <input name="naf_prefix" defaultValue={o.naf_prefix ?? ""} placeholder={o.naf_prefix === null ? "nouveau préfixe" : "(défaut)"} readOnly={o.naf_prefix !== null} size={8} />
                  <input name="label" defaultValue={o.label} placeholder="secteur" required />
                  <textarea name="offer" defaultValue={o.offer} rows={2} required minLength={40} maxLength={800} />
                  <label className="muted"><input type="checkbox" name="enabled" defaultChecked={o.enabled} /> active</label>
                  <button>{o.naf_prefix === null ? "Ajouter" : "Enregistrer"}</button>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
