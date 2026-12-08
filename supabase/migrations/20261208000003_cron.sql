-- Planification du pipeline (pg_cron + pg_net).
-- Le secret partagé cron -> Edge Functions est généré ici, dans Supabase Vault :
-- il n'est jamais affiché ni recopié. Les fonctions le vérifient via
-- public.verify_cron_secret() (service role uniquement).

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'cron_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'cron_secret',
                                'Secret partagé pg_cron -> Edge Functions (IOfacto)');
  end if;
  if not exists (select 1 from vault.secrets where name = 'project_url') then
    perform vault.create_secret('https://xupgqryjoxvknravorwc.supabase.co', 'project_url', 'URL du projet');
  end if;
end $$;

create or replace function public.verify_cron_secret(p_secret text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v text;
  diff integer := 0;
begin
  select decrypted_secret into v from vault.decrypted_secrets where name = 'cron_secret';
  if v is null or p_secret is null or length(p_secret) <> length(v) then
    return false;
  end if;
  for i in 1..length(v) loop
    diff := diff | (ascii(substr(v, i, 1)) # ascii(substr(p_secret, i, 1)));
  end loop;
  return diff = 0;
end $$;
revoke all on function public.verify_cron_secret(text) from public, anon, authenticated;
grant execute on function public.verify_cron_secret(text) to service_role;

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
  return net.http_post(
    url     := v_url || '/functions/v1/' || p_function,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body    := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
end $$;
revoke all on function public.invoke_pipeline_step(text) from public, anon, authenticated;

-- Horaires en UTC. Le fichier Afnic de J-1 est publié le matin.
select cron.schedule('iofacto-ingest-morning',   '10 7 * * *',     $$select public.invoke_pipeline_step('ingest-domains')$$);
select cron.schedule('iofacto-ingest-afternoon', '10 13 * * *',    $$select public.invoke_pipeline_step('ingest-domains')$$);
select cron.schedule('iofacto-check-website',    '*/2 * * * *',    $$select public.invoke_pipeline_step('check-website')$$);
select cron.schedule('iofacto-match-company',    '1-59/2 * * * *', $$select public.invoke_pipeline_step('match-company')$$);
select cron.schedule('iofacto-find-contact',     '*/5 * * * *',    $$select public.invoke_pipeline_step('find-contact')$$);
select cron.schedule('iofacto-retention-purge',  '17 3 * * *',     $$select public.run_retention_purge()$$);
update public.settings set check_batch_size = 100, updated_at = now(); -- rattrapage du stock initial
