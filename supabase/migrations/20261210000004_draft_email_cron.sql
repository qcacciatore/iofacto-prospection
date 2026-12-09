-- Planification de la rédaction des brouillons (pg_cron / pg_net : non rejoué par les tests locaux).
create or replace function public.invoke_pipeline_step(p_function text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_secret text;
begin
  if p_function not in ('ingest-domains', 'check-website', 'match-company', 'find-contact', 'daily-report', 'draft-email') then
    raise exception 'étape inconnue : %', p_function;
  end if;
  select decrypted_secret into v_url    from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
  return net.http_post(
    url     := v_url || '/functions/v1/' || p_function,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body    := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
end $$;
revoke all on function public.invoke_pipeline_step(text) from public, anon, authenticated;

-- Toutes les 10 minutes, par lots de 5, dans la limite de draft_daily_cap par jour.
-- Sans MISTRAL_API_KEY ou sans identité expéditeur complète, la fonction ne fait rien.
select cron.schedule('iofacto-draft-email', '*/10 * * * *', $$select public.invoke_pipeline_step('draft-email')$$);
