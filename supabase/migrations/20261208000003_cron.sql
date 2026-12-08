-- Planification du pipeline (pg_cron + pg_net).
-- Prérequis (une fois, dans le SQL editor — NE PAS committer les valeurs) :
--   select vault.create_secret('https://<ref>.supabase.co', 'project_url');
--   select vault.create_secret('<valeur aléatoire>',          'cron_secret');
-- et la même valeur de cron_secret dans les secrets des Edge Functions (CRON_SECRET).

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create or replace function public.invoke_pipeline_step(p_function text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_secret text;
begin
  if p_function not in ('ingest-domains', 'check-website', 'match-company', 'find-contact') then
    raise exception 'étape inconnue : %', p_function;
  end if;
  select decrypted_secret into v_url    from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
  if v_url is null or v_secret is null then
    raise exception 'secrets vault project_url / cron_secret manquants';
  end if;
  return net.http_post(
    url     := v_url || '/functions/v1/' || p_function,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body    := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
end $$;
revoke all on function public.invoke_pipeline_step(text) from public, anon, authenticated;

-- Horaires en UTC. Le fichier Afnic du jour J-1 est en ligne le matin.
select cron.schedule('iofacto-ingest-morning',   '10 7 * * *',   $$select public.invoke_pipeline_step('ingest-domains')$$);
select cron.schedule('iofacto-ingest-afternoon', '10 13 * * *',  $$select public.invoke_pipeline_step('ingest-domains')$$);
select cron.schedule('iofacto-check-website',    '*/2 * * * *',  $$select public.invoke_pipeline_step('check-website')$$);
select cron.schedule('iofacto-match-company',    '1-59/2 * * * *', $$select public.invoke_pipeline_step('match-company')$$);
select cron.schedule('iofacto-find-contact',     '*/5 * * * *',  $$select public.invoke_pipeline_step('find-contact')$$);
select cron.schedule('iofacto-retention-purge',  '17 3 * * *',   $$select public.run_retention_purge()$$);
