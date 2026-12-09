-- 09/12/2026
-- 1) match-company : lots plus petits, 5 tentatives, libération des domaines non
--    traités quand la fonction arrive au bout de son budget temps.
-- 2) Bilan quotidien : daily_report() + planification de l'Edge Function daily-report.

-- ---------------------------------------------------------------------------
-- 1) Rattachement entreprise
-- ---------------------------------------------------------------------------
update public.settings set match_batch_size = 20, updated_at = now();

create or replace function public.claim_domains_for_match(p_limit integer)
returns setof public.domains language sql security definer set search_path = '' as $$
  update public.domains d
     set match_claimed_at = now(), match_attempts = d.match_attempts + 1
   where d.domain in (
     select dd.domain from public.domains dd
      where dd.site_status in ('no_site', 'parked')
        and not exists (select 1 from public.leads l where l.domain = dd.domain)
        and dd.match_attempts < 5
        and (dd.match_claimed_at is null or dd.match_claimed_at < now() - interval '10 minutes')
      order by dd.checked_at
      limit p_limit
      for update skip locked)
  returning d.*
$$;

-- Domaines réservés mais pas traités faute de temps : on rend la réservation
-- et la tentative (ce n'est pas un échec).
create or replace function public.release_domains_for_match(p_domains text[])
returns void language sql security definer set search_path = '' as $$
  update public.domains
     set match_claimed_at = null, match_attempts = greatest(match_attempts - 1, 0)
   where domain = any(p_domains)
     and not exists (select 1 from public.leads l where l.domain = domains.domain)
$$;
revoke all on function public.release_domains_for_match(text[]) from public, anon, authenticated;
grant execute on function public.release_domains_for_match(text[]) to service_role;

-- ---------------------------------------------------------------------------
-- 2) Bilan quotidien (chiffres agrégés uniquement : aucune donnée de contact)
-- ---------------------------------------------------------------------------
create or replace function public.daily_report()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  alerts text[] := '{}';
  v_ingests int; v_cron_fail int; v_http_err int; v_api_err int; v_stale int; v_stuck int;
begin
  select count(*) into v_ingests from public.audit_log
   where event = 'afnic_ingested' and at > now() - interval '24 hours';
  select count(*) into v_cron_fail from cron.job_run_details
   where status <> 'succeeded' and start_time > now() - interval '24 hours';
  select count(*) into v_http_err from net._http_response
   where status_code is distinct from 200 and created > now() - interval '24 hours';
  select count(*) into v_api_err from public.leads
   where reject_reason = 'match_api_error' and created_at > now() - interval '24 hours';
  select count(*) into v_stale from public.domains
   where site_status = 'pending' and ingested_at < now() - interval '24 hours';
  select count(*) into v_stuck from public.domains d
   where d.site_status in ('no_site', 'parked') and d.match_attempts >= 5
     and not exists (select 1 from public.leads l where l.domain = d.domain);

  if v_ingests = 0 then alerts := alerts || 'Aucun fichier Afnic ingéré depuis 24 h'; end if;
  if v_cron_fail > 0 then alerts := alerts || (v_cron_fail || ' exécution(s) planifiée(s) en échec'); end if;
  if v_http_err > 20 then alerts := alerts || (v_http_err || ' appels de fonctions en erreur ou hors délai'); end if;
  if v_api_err > 5 then alerts := alerts || (v_api_err || ' domaines abandonnés (API entreprises indisponible)'); end if;
  if v_stale > 0 then alerts := alerts || (v_stale || ' domaines en attente de test depuis plus de 24 h'); end if;
  if v_stuck > 0 then alerts := alerts || (v_stuck || ' domaines bloqués au rattachement'); end if;

  select jsonb_build_object(
    'generated_at', now(),
    'alerts', to_jsonb(alerts),
    'afnic', jsonb_build_object(
      'files_24h', v_ingests,
      'domains_inserted_24h', (select coalesce(sum((payload->>'inserted')::int), 0) from public.audit_log
                                where event = 'afnic_ingested' and at > now() - interval '24 hours')),
    'sites_24h', (select coalesce(jsonb_object_agg(site_status, n), '{}') from (
                    select site_status::text, count(*) n from public.domains
                     where checked_at > now() - interval '24 hours' group by 1) s),
    'qualified_24h', (select count(*) from public.audit_log
                       where event = 'lead_status:qualified' and at > now() - interval '24 hours'),
    'rejects_24h', (select coalesce(jsonb_object_agg(reject_reason, n), '{}') from (
                      select payload->>'reject_reason' reject_reason, count(*) n from public.audit_log
                       where event = 'lead_status:rejected' and at > now() - interval '24 hours'
                       group by 1) s),
    'totals', jsonb_build_object(
      'domains', (select count(*) from public.domains),
      'qualified', (select count(*) from public.leads where status = 'qualified'),
      'sent', (select count(*) from public.sends),
      'suppressed', (select count(*) from public.suppression_list)),
    'backlog', jsonb_build_object(
      'check_pending', (select count(*) from public.domains where site_status = 'pending'),
      'match_pending', (select count(*) from public.domains d
                         where d.site_status in ('no_site', 'parked') and d.match_attempts < 5
                           and not exists (select 1 from public.leads l where l.domain = d.domain)),
      'contact_pending', (select count(*) from public.leads where status = 'new')),
    'health', jsonb_build_object(
      'cron_failures_24h', v_cron_fail,
      'http_errors_24h', v_http_err,
      'match_api_errors_24h', v_api_err,
      'stuck_match', v_stuck)
  ) into r;
  return r;
end $$;
revoke all on function public.daily_report() from public, anon, authenticated;
grant execute on function public.daily_report() to service_role;
