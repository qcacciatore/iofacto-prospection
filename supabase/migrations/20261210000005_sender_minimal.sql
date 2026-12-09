-- Signature minimale : nom, métier, société. L'adresse postale devient facultative
-- dans l'email (elle figure sur la page « Mentions légales / Données personnelles »
-- liée depuis le pied de message). Le SIREN reste obligatoire (R3, mention exigée
-- sur la correspondance commerciale).
alter table public.settings add column sender_title text;

create or replace function public.sender_settings_missing()
returns text[] language sql stable set search_path = '' as $$
  select array_remove(array[
    case when nullif(btrim(s.sender_name), '') is null then 'sender_name' end,
    case when s.sender_siren                    is null then 'sender_siren' end,
    case when s.privacy_url                     is null then 'privacy_url' end,
    case when s.cta_url                         is null then 'cta_url' end
  ], null)
  from public.settings s where s.id
$$;

create or replace function public.render_footer_text(p_lead_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select E'-- \n'
      || s.sender_legal_name || ' · SIREN ' || s.sender_siren
      || coalesce(' · ' || nullif(btrim(s.sender_address), ''), '') || E'\n'
      || 'Mentions légales, vos données et vos droits : ' || s.privacy_url || E'\n'
      || 'Ne plus recevoir de message d''IOfacto : ' || public.unsubscribe_url(p_lead_id)
  from public.settings s where s.id
$$;

create or replace function public.render_footer_html(p_lead_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select '<hr style="border:none;border-top:1px solid #ddd;margin:24px 0 12px">'
      || '<p style="font-size:12px;color:#666;line-height:1.5">'
      || public.html_escape(s.sender_legal_name || ' · SIREN ' || s.sender_siren
                            || coalesce(' · ' || nullif(btrim(s.sender_address), ''), '')) || '<br>'
      || '<a href="' || public.html_escape(s.privacy_url) || '" style="color:#666">Mentions légales, vos données et vos droits</a> · '
      || '<a href="' || public.html_escape(public.unsubscribe_url(p_lead_id)) || '" style="color:#666">Ne plus recevoir de message d''IOfacto</a>'
      || '</p>'
  from public.settings s where s.id
$$;

drop function public.admin_update_sender_settings(text, text, text, text, text, text, integer);
create function public.admin_update_sender_settings(
  p_sender_name text, p_sender_title text, p_sender_siren text, p_sender_address text,
  p_privacy_url text, p_cta_url text, p_unsubscribe_base_url text, p_draft_daily_cap integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  update public.settings set
    sender_name          = nullif(btrim(p_sender_name), ''),
    sender_title         = nullif(btrim(p_sender_title), ''),
    sender_siren         = nullif(regexp_replace(p_sender_siren, '\s', '', 'g'), ''),
    sender_address       = nullif(btrim(p_sender_address), ''),
    privacy_url          = nullif(btrim(p_privacy_url), ''),
    cta_url              = nullif(btrim(p_cta_url), ''),
    unsubscribe_base_url = coalesce(nullif(btrim(p_unsubscribe_base_url), ''), unsubscribe_base_url),
    draft_daily_cap      = coalesce(p_draft_daily_cap, draft_daily_cap),
    updated_at           = now()
  where id;
  insert into public.audit_log (event, payload) values ('settings:sender_updated', jsonb_build_object('by', auth.uid()));
end $$;
revoke all on function public.admin_update_sender_settings(text, text, text, text, text, text, text, integer) from public, anon;
grant execute on function public.admin_update_sender_settings(text, text, text, text, text, text, text, integer) to authenticated;

update public.settings set sender_name = 'Quentin Cacciatore', sender_title = 'Développeur web', updated_at = now();
