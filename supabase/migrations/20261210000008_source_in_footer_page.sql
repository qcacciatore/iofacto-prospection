-- R4 (choix du 09/12/2026) : la source des données n'est plus citée dans le corps
-- de l'email. Elle est donnée sur la page « Vos données » (information en deux
-- niveaux), liée depuis le pied de message par « Origine des données et vos droits ».
-- Le pied de message et ce lien restent imposés par la base.
alter table public.drafts drop constraint drafts_source_sentence;

create or replace function public.render_footer_text(p_lead_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select E'-- \n'
      || s.sender_legal_name || ' · SIREN ' || s.sender_siren
      || coalesce(' · ' || nullif(btrim(s.sender_address), ''), '') || E'\n'
      || 'Origine des données et vos droits : ' || s.privacy_url || E'\n'
      || 'Se désinscrire : ' || public.unsubscribe_url(p_lead_id)
  from public.settings s where s.id
$$;

create or replace function public.render_footer_html(p_lead_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select '<p style="margin-top:24px;font-size:11px;color:#888;line-height:1.5">'
      || public.html_escape(s.sender_legal_name || ' · SIREN ' || s.sender_siren
                            || coalesce(' · ' || nullif(btrim(s.sender_address), ''), '')) || ' · '
      || '<a href="' || public.html_escape(s.privacy_url) || '" style="color:#888">Origine des données et vos droits</a> · '
      || '<a href="' || public.html_escape(public.unsubscribe_url(p_lead_id)) || '" style="color:#888">Se désinscrire</a>'
      || '</p>'
  from public.settings s where s.id
$$;

create or replace function public.draft_is_compliant(p_lead_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.drafts d, public.settings s
    where d.lead_id = p_lead_id and s.id
      and strpos(d.body_text, public.unsubscribe_url(p_lead_id)) > 0
      and strpos(d.body_html, public.html_escape(public.unsubscribe_url(p_lead_id))) > 0
      and strpos(d.body_text, 'SIREN ' || s.sender_siren) > 0
      and strpos(d.body_text, 'Origine des données et vos droits : ' || s.privacy_url) > 0
  )
$$;
