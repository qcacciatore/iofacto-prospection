import { requireAdmin } from "@/lib/supabase";
import { NotAdmin } from "../not-admin";
import { saveOffer, saveSender, saveSending } from "./actions";

export const dynamic = "force-dynamic";

export default async function Settings({ searchParams }: { searchParams: Promise<{ err?: string; ok?: string }> }) {
  const { sb, isAdmin } = await requireAdmin();
  if (!isAdmin) return <NotAdmin />;
  const { err, ok } = await searchParams;
  const [{ data: st }, { data: offers }] = await Promise.all([
    sb.from("settings").select("sender_name, sender_url, sender_legal_name, sender_siren, sender_address, privacy_url, cta_url, unsubscribe_base_url, draft_daily_cap, llm_model, daily_cap, auto_send_enabled, sending_enabled, sender_email, reply_to_email, min_send_interval_seconds, max_send_interval_seconds, send_window_start, send_window_end, next_send_at").single(),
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
        <p className="muted">Modèle : <code>{st?.llm_model}</code> · envoi automatique : {st?.auto_send_enabled ? "activé" : "désactivé (validation humaine obligatoire)"}</p>
      </section>

      <section className="card" id="envoi">
        <h2>Envoi (Brevo)</h2>
        <p className="muted">Un message à la fois, du lundi au vendredi dans la plage horaire, avec un délai aléatoire entre deux envois. Seuls les brouillons validés partent. Clé Brevo : secret <code>BREVO_API_KEY</code> dans Supabase.</p>
        <p>{st?.sending_enabled
          ? <span className="pill ready">Envoi activé</span>
          : <span className="pill rejected">Envoi désactivé : rien ne part</span>}
          {st?.next_send_at && <span className="muted"> · prochain envoi possible après {new Date(st.next_send_at).toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}</span>}
        </p>
        <form action={saveSending} className="grid2">
          <label>Adresse d&apos;expédition (sous-domaine authentifié dans Brevo)<input name="sender_email" type="email" defaultValue={st?.sender_email ?? ""} placeholder="quentin.cacciatore@studio.iofacto.com" /></label>
          <label>Adresse de réponse (où arrivent les réponses)<input name="reply_to_email" type="email" defaultValue={st?.reply_to_email ?? ""} placeholder="vide = adresse d'expédition" /></label>
          <label>Envois par jour (max.)<input name="daily_cap" type="number" min={0} max={200} defaultValue={st?.daily_cap ?? 10} /></label>
          <label>Plage horaire (heure de Paris)
            <span className="inline"><input name="send_window_start" type="time" defaultValue={st?.send_window_start?.slice(0, 5) ?? "09:00"} /> → <input name="send_window_end" type="time" defaultValue={st?.send_window_end?.slice(0, 5) ?? "17:30"} /></span>
          </label>
          <label>Délai entre deux envois (minutes, min → max)
            <span className="inline"><input name="min_interval_min" type="number" min={1} defaultValue={Math.round((st?.min_send_interval_seconds ?? 900) / 60)} /> → <input name="max_interval_min" type="number" min={1} defaultValue={Math.round((st?.max_send_interval_seconds ?? 2700) / 60)} /></span>
          </label>
          <label className="check"><input type="checkbox" name="sending_enabled" defaultChecked={st?.sending_enabled ?? false} /> Activer l&apos;envoi aux prospects</label>
          <div><button>Enregistrer</button></div>
        </form>
        <p className="muted">Avant d&apos;activer : envoyez-vous des tests depuis une fiche de relecture (bouton « M&apos;envoyer un test »).</p>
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
