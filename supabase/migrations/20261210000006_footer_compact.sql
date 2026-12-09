-- Pied de message réduit au minimum légal : société + SIREN, lien « Vos données »
-- (droits, source, mentions légales sur le site d'IOfacto) et lien de désinscription.
-- La signature se limite à « Prénom Nom / IOfacto » ; cta_url = page des offres de sites.
create or replace function public.render_footer_text(p_lead_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select E'-- \n'
      || s.sender_legal_name || ' · SIREN ' || s.sender_siren
      || coalesce(' · ' || nullif(btrim(s.sender_address), ''), '')
      || ' · Vos données : ' || s.privacy_url || E'\n'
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

update public.settings set sender_title = null, updated_at = now();
