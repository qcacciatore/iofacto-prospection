-- Appel à l'action : le prospect est invité à répondre à l'email (plus de lien de
-- prise de rendez-vous dans le premier message). cta_url devient facultatif et
-- n'est plus utilisé par le gabarit.
create or replace function public.sender_settings_missing()
returns text[] language sql stable set search_path = '' as $$
  select array_remove(array[
    case when nullif(btrim(s.sender_name), '') is null then 'sender_name' end,
    case when s.sender_siren                    is null then 'sender_siren' end,
    case when s.privacy_url                     is null then 'privacy_url' end
  ], null)
  from public.settings s where s.id
$$;
