-- Planification du bilan quotidien (pg_cron / pg_net : non rejoué par les tests locaux).
-- ---------------------------------------------------------------------------
-- Planification : 7 h 40 UTC (après l'ingestion Afnic de 7 h 10)
-- ---------------------------------------------------------------------------
create or replace function public.invoke_pipeline_step(p_function text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_secret text;
begin
  if p_function not in ('ingest-domains', 'check-website', 'match-company', 'find-contact', 'daily-report') then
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

select cron.schedule('iofacto-daily-report', '40 7 * * *', $$select public.invoke_pipeline_step('daily-report')$$);
