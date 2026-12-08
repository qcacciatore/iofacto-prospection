-- =============================================================================
-- IOfacto — Prospection des nouveaux domaines .fr
-- Migration 1 : schéma, contraintes légales (garde-fous) et RLS.
--
-- Les règles R1..R12 du plan sont appliquées ICI, au niveau base de données,
-- pour qu'aucun chemin de code (Edge Function, back-office, SQL manuel via
-- l'API) ne puisse les contourner.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.site_status as enum ('pending', 'no_site', 'parked', 'has_site', 'error');

create type public.lead_status as enum (
  'new',            -- rattaché à une entreprise (SIREN), contact pas encore cherché
  'qualified',      -- SIREN + email pro trouvés
  'pending_review', -- brouillon rédigé, en attente de validation humaine (R11)
  'ready',          -- validé, envoyable
  'sent',           -- envoyé (un seul envoi par domaine, R7)
  'rejected',       -- écarté, avec reject_reason
  'unsubscribed'    -- opposition reçue (R5/R6)
);

-- ---------------------------------------------------------------------------
-- settings (une seule ligne)
-- ---------------------------------------------------------------------------
create table public.settings (
  id                             boolean primary key default true check (id),
  daily_cap                      integer not null default 30 check (daily_cap between 0 and 200),   -- R12
  min_send_interval_seconds      integer not null default 90  check (min_send_interval_seconds >= 30),
  max_send_interval_seconds      integer not null default 420 check (max_send_interval_seconds >= min_send_interval_seconds),
  auto_send_enabled              boolean not null default false,                                     -- R11 : désactivé par défaut
  match_threshold                numeric(4,3) not null default 0.850 check (match_threshold between 0.5 and 1.0),
  match_ambiguity_margin         numeric(4,3) not null default 0.050 check (match_ambiguity_margin between 0 and 0.5),
  recent_company_months          integer not null default 12 check (recent_company_months > 0),
  exclude_ei_without_trade_name  boolean not null default true,                                      -- à confirmer (plan §3.3)
  check_batch_size               integer not null default 50  check (check_batch_size between 1 and 500),
  match_batch_size               integer not null default 30  check (match_batch_size between 1 and 200),
  contact_batch_size             integer not null default 30  check (contact_batch_size between 1 and 200),
  updated_at                     timestamptz not null default now()
);
insert into public.settings default values;

-- ---------------------------------------------------------------------------
-- domains
-- ---------------------------------------------------------------------------
create table public.domains (
  domain            text primary key
                    check (domain = lower(domain) and domain ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.fr$'),
  source            text not null,                 -- ex. 'afnic:20261207_CREA_fr.txt'
  registered_at     date not null,                 -- date de création indiquée par l'Afnic
  ingested_at       timestamptz not null default now(),
  site_status       public.site_status not null default 'pending',
  site_detail       jsonb,                         -- minimal : dns flags, http status, empreinte détectée
  has_mx            boolean,
  checked_at        timestamptz,
  check_claimed_at  timestamptz,                   -- bail de traitement (idempotence / concurrence)
  check_attempts    smallint not null default 0,
  match_claimed_at  timestamptz,
  match_attempts    smallint not null default 0
);
create index domains_pending_check_idx on public.domains (ingested_at) where site_status = 'pending';
create index domains_ingested_idx on public.domains (ingested_at);

-- ---------------------------------------------------------------------------
-- leads
-- ---------------------------------------------------------------------------
create table public.leads (
  id                   uuid primary key default gen_random_uuid(),
  domain               text not null unique references public.domains(domain) on delete cascade,
  siren                text check (siren ~ '^[0-9]{9}$'),
  company_name         text,
  naf_code             text,
  naf_label            text,
  company_created_at   date,
  match_score          numeric(4,3),
  match_detail         jsonb,                      -- nom comparé, bonus appliqués (preuve de qualification, R10)
  contact_email        text check (contact_email is null or contact_email = lower(contact_email)),
  contact_source       text check (contact_source in ('rdap_registrant_org', 'contact_mx')),
  status               public.lead_status not null default 'new',
  reject_reason        text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  last_contact_at      timestamptz,
  contact_claimed_at   timestamptz,
  contact_attempts     smallint not null default 0,

  -- R1 : un lead non rejeté est TOUJOURS rattaché à un SIREN.
  constraint leads_siren_required check (status = 'rejected' or siren is not null),
  -- Un lead rejeté a toujours une raison.
  constraint leads_reject_reason check ((status = 'rejected') = (reject_reason is not null)),
  -- À partir de 'qualified', un email pro et sa source sont obligatoires.
  constraint leads_contact_required check (
    status not in ('qualified', 'pending_review', 'ready', 'sent')
    or (contact_email is not null and contact_source is not null)
  )
);
create index leads_status_idx on public.leads (status);
create index leads_created_idx on public.leads (created_at);

-- ---------------------------------------------------------------------------
-- drafts (phase 2, créée dès maintenant pour les contraintes de R11)
-- ---------------------------------------------------------------------------
create table public.drafts (
  lead_id      uuid primary key references public.leads(id) on delete cascade,
  subject      text not null,
  body_html    text not null,
  body_text    text not null,
  llm_payload  jsonb,
  created_at   timestamptz not null default now(),
  reviewed_by  uuid,
  reviewed_at  timestamptz
);

-- ---------------------------------------------------------------------------
-- sends (R7 : un seul envoi par domaine, un seul par lead)
-- ---------------------------------------------------------------------------
create table public.sends (
  id                   bigint generated always as identity primary key,
  lead_id              uuid not null unique references public.leads(id) on delete cascade,
  domain               text not null unique,
  provider_message_id  text,
  sent_at              timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- suppression_list (R6 : permanente, jamais purgée)
-- ---------------------------------------------------------------------------
create table public.suppression_list (
  hash        text primary key check (hash ~ '^[0-9a-f]{64}$'),
  kind        text not null check (kind in ('email', 'domain')),
  created_at  timestamptz not null default now(),
  source      text not null                  -- 'unsubscribe_link', 'one_click', 'reply', 'manual'
);

-- ---------------------------------------------------------------------------
-- audit_log (R10 : append-only)
-- ---------------------------------------------------------------------------
create table public.audit_log (
  id       bigint generated always as identity primary key,
  lead_id  uuid,                              -- pas de FK : le journal survit aux mises à jour
  domain   text,
  event    text not null,
  payload  jsonb,
  at       timestamptz not null default now()
);
create index audit_log_lead_idx on public.audit_log (lead_id);
create index audit_log_domain_idx on public.audit_log (domain);
create index audit_log_at_idx on public.audit_log (at);

-- ---------------------------------------------------------------------------
-- parking_fingerprints (modifiable sans redéploiement)
-- ---------------------------------------------------------------------------
create table public.parking_fingerprints (
  id        bigint generated always as identity primary key,
  provider  text not null,
  kind      text not null default 'html' check (kind in ('html', 'redirect_host')),
  pattern   text not null,                     -- sous-chaîne, insensible à la casse
  enabled   boolean not null default true,
  note      text,
  unique (kind, pattern)
);

-- ---------------------------------------------------------------------------
-- admin_users (accès back-office)
-- ---------------------------------------------------------------------------
create table public.admin_users (
  user_id     uuid primary key,
  email       text not null,
  created_at  timestamptz not null default now()
);

-- =============================================================================
-- Fonctions utilitaires
-- =============================================================================

-- Normalisation + hash SHA-256 pour la liste d'opposition (R6).
create or replace function public.normalize_email(p text)
returns text language sql immutable set search_path = '' as $$
  select lower(btrim(p))
$$;

create or replace function public.normalize_domain(p text)
returns text language sql immutable set search_path = '' as $$
  select rtrim(lower(btrim(p)), '.')
$$;

create or replace function public.suppression_hash(p_kind text, p_value text)
returns text language sql immutable set search_path = '' as $$
  select encode(
    extensions.digest(
      case p_kind
        when 'email'  then public.normalize_email(p_value)
        when 'domain' then public.normalize_domain(p_value)
        else null
      end, 'sha256'),
    'hex')
$$;

create or replace function public.is_suppressed(p_email text, p_domain text)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.suppression_list s
    where (p_email  is not null and s.hash = public.suppression_hash('email',  p_email))
       or (p_domain is not null and s.hash = public.suppression_hash('domain', p_domain))
       -- le domaine de l'adresse email est aussi bloqué
       or (p_email  is not null and s.hash = public.suppression_hash('domain', split_part(p_email, '@', 2)))
  )
$$;

create or replace function public.suppress(p_email text, p_domain text, p_source text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_email is not null then
    insert into public.suppression_list (hash, kind, source)
    values (public.suppression_hash('email', p_email), 'email', p_source)
    on conflict (hash) do nothing;
  end if;
  if p_domain is not null then
    insert into public.suppression_list (hash, kind, source)
    values (public.suppression_hash('domain', p_domain), 'domain', p_source)
    on conflict (hash) do nothing;
  end if;
end $$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admin_users where user_id = auth.uid())
$$;

-- =============================================================================
-- Garde-fous par triggers
-- =============================================================================

-- --- audit_log : append-only (R10) -------------------------------------------
-- Seule la purge de rétention (R9) peut supprimer, via le flag de session
-- 'iofacto.purge' positionné uniquement par public.run_retention_purge().
create or replace function public.audit_log_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and current_setting('iofacto.purge', true) = 'on' then
    return old;
  end if;
  raise exception 'audit_log est en écriture seule (R10)';
end $$;

create trigger audit_log_no_update before update on public.audit_log
  for each row execute function public.audit_log_guard();
create trigger audit_log_no_delete before delete on public.audit_log
  for each row execute function public.audit_log_guard();
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function public.audit_log_guard();

-- --- suppression_list : jamais purgée (R6) ------------------------------------
create or replace function public.suppression_list_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'suppression_list ne peut être ni modifiée ni purgée (R6)';
end $$;

create trigger suppression_no_update before update on public.suppression_list
  for each row execute function public.suppression_list_guard();
create trigger suppression_no_delete before delete on public.suppression_list
  for each row execute function public.suppression_list_guard();
create trigger suppression_no_truncate before truncate on public.suppression_list
  for each statement execute function public.suppression_list_guard();

-- --- leads : transitions de statut autorisées + journalisation ---------------
create or replace function public.leads_guard()
returns trigger language plpgsql set search_path = '' as $$
declare
  allowed boolean;
  s public.settings;
begin
  new.updated_at := now();

  if tg_op = 'INSERT' then
    if new.status not in ('new', 'rejected') then
      raise exception 'un lead doit être créé au statut new ou rejected (reçu: %)', new.status;
    end if;
    return new;
  end if;

  if new.status is distinct from old.status then
    allowed := case old.status
      when 'new'            then new.status in ('qualified', 'rejected', 'unsubscribed')
      when 'qualified'      then new.status in ('pending_review', 'rejected', 'unsubscribed')
      when 'pending_review' then new.status in ('ready', 'rejected', 'unsubscribed', 'qualified')
      when 'ready'          then new.status in ('sent', 'pending_review', 'rejected', 'unsubscribed')
      when 'sent'           then new.status in ('unsubscribed')
      when 'rejected'       then new.status in ('unsubscribed')
      when 'unsubscribed'   then false
    end;
    if not allowed then
      raise exception 'transition de statut interdite : % -> %', old.status, new.status;
    end if;

    -- 'sent' n'est atteignable qu'via public.record_send() (qui insère dans sends).
    if new.status = 'sent' and not exists (select 1 from public.sends where lead_id = new.id) then
      raise exception 'statut sent interdit sans ligne dans sends';
    end if;

    -- R11 : passage à ready = brouillon validé par un humain, sauf envoi auto activé.
    if new.status = 'ready' then
      select * into s from public.settings where id;
      if not s.auto_send_enabled and not exists (
        select 1 from public.drafts d
        where d.lead_id = new.id and d.reviewed_at is not null and d.reviewed_by is not null
      ) then
        raise exception 'R11 : un lead ne passe à ready qu''après validation humaine du brouillon';
      end if;
      if public.is_suppressed(new.contact_email, new.domain) then
        raise exception 'R6 : destinataire ou domaine dans la liste d''opposition';
      end if;
    end if;
  end if;

  return new;
end $$;

create trigger leads_guard before insert or update on public.leads
  for each row execute function public.leads_guard();

create or replace function public.leads_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.audit_log (lead_id, domain, event, payload)
    values (new.id, new.domain, 'lead_status:' || new.status,
            jsonb_strip_nulls(jsonb_build_object(
              'from', case when tg_op = 'UPDATE' then old.status end,
              'siren', new.siren,
              'reject_reason', new.reject_reason,
              'match_score', new.match_score,
              'contact_source', new.contact_source,
              'by', auth.uid()
            )));
  end if;
  return null;
end $$;

create trigger leads_audit after insert or update on public.leads
  for each row execute function public.leads_audit();

-- --- sends : dernière barrière avant envoi (R1, R6, R7, R11, R12) ------------
create or replace function public.sends_guard()
returns trigger language plpgsql set search_path = '' as $$
declare
  l public.leads;
  s public.settings;
  sent_today integer;
begin
  select * into l from public.leads where id = new.lead_id for update;
  if not found then
    raise exception 'lead inconnu';
  end if;
  if l.siren is null then
    raise exception 'R1 : envoi interdit pour un lead sans SIREN';
  end if;
  if l.status <> 'ready' then
    raise exception 'R11 : envoi interdit, statut % (ready requis)', l.status;
  end if;
  if l.contact_email is null then
    raise exception 'envoi interdit sans email de contact';
  end if;
  if new.domain is distinct from l.domain then
    raise exception 'domaine de l''envoi différent du domaine du lead';
  end if;
  if public.is_suppressed(l.contact_email, l.domain) then
    raise exception 'R6 : destinataire ou domaine dans la liste d''opposition';
  end if;

  select * into s from public.settings where id;
  -- verrou global pour sérialiser le comptage du plafond
  perform pg_advisory_xact_lock(hashtext('iofacto.sends.daily_cap'));
  select count(*) into sent_today from public.sends
   where sent_at >= date_trunc('day', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris';
  if sent_today >= s.daily_cap then
    raise exception 'R12 : plafond journalier atteint (%)', s.daily_cap;
  end if;
  return new;
end $$;

create trigger sends_guard before insert on public.sends
  for each row execute function public.sends_guard();

create or replace function public.sends_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.lead_id = old.lead_id and new.domain = old.domain
     and new.sent_at = old.sent_at then
    return new;  -- seul provider_message_id peut être complété
  end if;
  if tg_op = 'DELETE' and current_setting('iofacto.purge', true) = 'on' then
    return old;
  end if;
  raise exception 'sends est immuable (R7/R10)';
end $$;

create trigger sends_no_update before update on public.sends
  for each row execute function public.sends_immutable();
create trigger sends_no_delete before delete on public.sends
  for each row execute function public.sends_immutable();

-- Enregistre un envoi : seul chemin vers le statut 'sent'.
create or replace function public.record_send(p_lead_id uuid, p_provider_message_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  l public.leads;
begin
  select * into l from public.leads where id = p_lead_id;
  insert into public.sends (lead_id, domain, provider_message_id)
  values (p_lead_id, l.domain, p_provider_message_id);
  update public.leads set status = 'sent', last_contact_at = now() where id = p_lead_id;
  insert into public.audit_log (lead_id, domain, event, payload)
  values (p_lead_id, l.domain, 'email_sent', jsonb_build_object('provider_message_id', p_provider_message_id));
end $$;

-- =============================================================================
-- Fonctions de traitement par lots (idempotentes, sûres en concurrence)
-- =============================================================================

-- Étape 2 : réserve un lot de domaines à vérifier (bail de 10 min).
create or replace function public.claim_domains_for_check(p_limit integer)
returns setof public.domains language sql security definer set search_path = '' as $$
  update public.domains d
     set check_claimed_at = now(), check_attempts = d.check_attempts + 1
   where d.domain in (
     select domain from public.domains
      where site_status = 'pending'
        and check_attempts < 3
        and (check_claimed_at is null or check_claimed_at < now() - interval '10 minutes')
      order by ingested_at
      limit p_limit
      for update skip locked)
  returning d.*
$$;

-- Étape 3 : domaines sans site (no_site / parked) pas encore rattachés.
create or replace function public.claim_domains_for_match(p_limit integer)
returns setof public.domains language sql security definer set search_path = '' as $$
  update public.domains d
     set match_claimed_at = now(), match_attempts = d.match_attempts + 1
   where d.domain in (
     select dd.domain from public.domains dd
      where dd.site_status in ('no_site', 'parked')
        and not exists (select 1 from public.leads l where l.domain = dd.domain)
        and dd.match_attempts < 3
        and (dd.match_claimed_at is null or dd.match_claimed_at < now() - interval '10 minutes')
      order by dd.checked_at
      limit p_limit
      for update skip locked)
  returning d.*
$$;

-- Étape 4 : leads 'new' sans contact.
create or replace function public.claim_leads_for_contact(p_limit integer)
returns setof public.leads language sql security definer set search_path = '' as $$
  update public.leads l
     set contact_claimed_at = now(), contact_attempts = l.contact_attempts + 1
   where l.id in (
     select id from public.leads
      where status = 'new'
        and contact_attempts < 3
        and (contact_claimed_at is null or contact_claimed_at < now() - interval '10 minutes')
      order by created_at
      limit p_limit
      for update skip locked)
  returning l.*
$$;

-- =============================================================================
-- Rétention (R9)
--   * domaines non qualifiés : supprimés 30 jours après ingestion
--     (= aucun lead, ou lead rejeté) ;
--   * leads non convertis : supprimés 3 ans après le dernier contact
--     (ou la création s'il n'y a jamais eu de contact) ;
--   * audit_log des éléments purgés : supprimé avec eux ;
--   * suppression_list : JAMAIS purgée.
-- "Converti" = statut client, à ajouter en phase 4 ; aucun lead n'est converti
-- pour l'instant, donc tous sont soumis à la durée de 3 ans.
-- =============================================================================
create or replace function public.run_retention_purge()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  purged_domains integer;
  purged_leads integer;
  purged_audit integer;
  purged_lead_ids uuid[];
  purged_domain_names text[];
begin
  perform set_config('iofacto.purge', 'on', true);

  -- 1. leads non convertis, 3 ans après le dernier contact
  with del as (
    delete from public.domains d
     using public.leads l
     where l.domain = d.domain
       and l.status <> 'rejected'
       and coalesce(l.last_contact_at, l.created_at) < now() - interval '3 years'
    returning l.id, d.domain
  )
  select array_agg(id), array_agg(domain), count(*) into purged_lead_ids, purged_domain_names, purged_leads from del;

  -- 2. domaines non qualifiés, 30 jours après ingestion
  with del as (
    delete from public.domains d
     where d.ingested_at < now() - interval '30 days'
       and not exists (
         select 1 from public.leads l
          where l.domain = d.domain and l.status <> 'rejected')
    returning d.domain
  )
  select coalesce(purged_domain_names, '{}') || coalesce(array_agg(domain), '{}'), count(*)
    into purged_domain_names, purged_domains from del;

  delete from public.audit_log a
   where (a.lead_id = any(coalesce(purged_lead_ids, '{}')))
      or (a.domain  = any(coalesce(purged_domain_names, '{}')));
  get diagnostics purged_audit = row_count;

  perform set_config('iofacto.purge', 'off', true);

  insert into public.audit_log (event, payload)
  values ('retention_purge', jsonb_build_object(
    'leads', coalesce(purged_leads, 0),
    'domains', coalesce(purged_domains, 0),
    'audit_rows', purged_audit));

  return jsonb_build_object('leads', coalesce(purged_leads, 0),
                            'domains', coalesce(purged_domains, 0),
                            'audit_rows', purged_audit);
end $$;

-- =============================================================================
-- Vues de pilotage (back-office, lecture seule)
-- =============================================================================
create view public.v_daily_funnel with (security_invoker = true) as
select
  d.registered_at                                                    as day,
  count(*)                                                           as domains,
  count(*) filter (where d.site_status = 'pending')                  as pending_check,
  count(*) filter (where d.site_status = 'has_site')                 as has_site,
  count(*) filter (where d.site_status = 'parked')                   as parked,
  count(*) filter (where d.site_status = 'no_site')                  as no_site,
  count(*) filter (where d.site_status = 'error')                    as check_error,
  count(l.id)                                                        as leads,
  count(l.id) filter (where l.status = 'new')                        as leads_new,
  count(l.id) filter (where l.status not in ('new', 'rejected'))     as qualified,
  count(l.id) filter (where l.status = 'rejected')                   as rejected
from public.domains d
left join public.leads l on l.domain = d.domain
group by d.registered_at;

create view public.v_reject_reasons with (security_invoker = true) as
select date_trunc('day', created_at)::date as day, reject_reason, count(*) as n
from public.leads
where status = 'rejected'
group by 1, 2;

-- =============================================================================
-- Sécurité : RLS partout, accès = service role (Edge Functions) + admin
-- =============================================================================
alter table public.settings              enable row level security;
alter table public.domains               enable row level security;
alter table public.leads                 enable row level security;
alter table public.drafts                enable row level security;
alter table public.sends                 enable row level security;
alter table public.suppression_list      enable row level security;
alter table public.audit_log             enable row level security;
alter table public.parking_fingerprints  enable row level security;
alter table public.admin_users           enable row level security;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon, public;
revoke all on all tables    in schema public from authenticated;
revoke all on all functions in schema public from authenticated;

-- Phase 1 : back-office en lecture seule.
grant select on public.settings, public.domains, public.leads, public.drafts, public.sends,
               public.audit_log, public.parking_fingerprints, public.admin_users,
               public.v_daily_funnel, public.v_reject_reasons
  to authenticated;
grant execute on function public.is_admin() to authenticated;

create policy admin_read on public.settings             for select to authenticated using (public.is_admin());
create policy admin_read on public.domains              for select to authenticated using (public.is_admin());
create policy admin_read on public.leads                for select to authenticated using (public.is_admin());
create policy admin_read on public.drafts               for select to authenticated using (public.is_admin());
create policy admin_read on public.sends                for select to authenticated using (public.is_admin());
create policy admin_read on public.audit_log            for select to authenticated using (public.is_admin());
create policy admin_read on public.parking_fingerprints for select to authenticated using (public.is_admin());
create policy admin_read on public.admin_users          for select to authenticated using (user_id = auth.uid());
-- suppression_list : aucun accès hors service role (hashs uniquement, inutile à l'affichage).

-- Défense en profondeur : même le service role ne peut pas modifier audit_log
-- ni suppression_list autrement que par INSERT (triggers ci-dessus).

-- Les Edge Functions utilisent le service role (contourne RLS, mais pas les
-- triggers ni les contraintes ci-dessus).
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant execute on all functions in schema public to service_role;
