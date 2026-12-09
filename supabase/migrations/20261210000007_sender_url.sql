-- Signature : « Prénom Nom » puis « IOfacto · <lien vers le site / les offres> ».
-- Le corps garde l'appel à l'action vers la prise de rendez-vous (cta_url).
alter table public.settings add column sender_url text check (sender_url ~ '^https://');

drop function public.admin_update_sender_settings(text, text, text, text, text, text, text, integer);
create function public.admin_update_sender_settings(
  p_sender_name text, p_sender_url text, p_sender_siren text, p_sender_address text,
  p_privacy_url text, p_cta_url text, p_unsubscribe_base_url text, p_draft_daily_cap integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  update public.settings set
    sender_name          = nullif(btrim(p_sender_name), ''),
    sender_url           = nullif(btrim(p_sender_url), ''),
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
