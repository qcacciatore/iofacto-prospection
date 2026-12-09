-- Libellé du lien de pied de message : « Vos données » (la page liée donne la source et les droits).
create or replace function public.render_footer_text(p_lead_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select E'-- \n'
      || s.sender_legal_name || ' · SIREN ' || s.sender_siren
      || coalesce(' · ' || nullif(btrim(s.sender_address), ''), '') || E'\n'
      || 'Vos données : ' || s.privacy_url || E'\n'
      || 'Se désinscrire : ' || public.unsubscribe_url(p_lead_id)
  from public.settings s where s.id
$$;

create or replace function public.render_footer_html(p_lead_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select '<p style="margin-top:24px;font-size:11px;color:#888;line-height:1.5">'
      || public.html_escape(s.sender_legal_name || ' · SIREN ' || s.sender_siren
                            || coalesce(' · ' || nullif(btrim(s.sender_address), ''), '')) || ' · '
      || '<a href="' || public.html_escape(s.privacy_url) || '" style="color:#888">Vos données</a> · '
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
      and strpos(d.body_text, 'Vos données : ' || s.privacy_url) > 0
  )
$$;
