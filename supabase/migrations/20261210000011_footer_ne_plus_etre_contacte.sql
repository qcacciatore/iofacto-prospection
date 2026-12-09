-- Libellé du lien de pied de message : « Ne plus être contacté » pour le lien d'opposition (message unique, sans relance).
create or replace function public.render_footer_text(p_lead_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select E'-- \n'
      || s.sender_legal_name || ' · SIREN ' || s.sender_siren
      || coalesce(' · ' || nullif(btrim(s.sender_address), ''), '') || E'\n'
      || 'Vos données : ' || s.privacy_url || E'\n'
      || 'Ne plus être contacté : ' || public.unsubscribe_url(p_lead_id)
  from public.settings s where s.id
$$;

create or replace function public.render_footer_html(p_lead_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select '<p style="margin-top:24px;font-size:11px;color:#888;line-height:1.5">'
      || public.html_escape(s.sender_legal_name || ' · SIREN ' || s.sender_siren
                            || coalesce(' · ' || nullif(btrim(s.sender_address), ''), '')) || ' · '
      || '<a href="' || public.html_escape(s.privacy_url) || '" style="color:#888">Vos données</a> · '
      || '<a href="' || public.html_escape(public.unsubscribe_url(p_lead_id)) || '" style="color:#888">Ne plus être contacté</a>'
      || '</p>'
  from public.settings s where s.id
$$;

