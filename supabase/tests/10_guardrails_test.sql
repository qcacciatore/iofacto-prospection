-- Tests des garde-fous en base (plan §7). Exécutés par supabase/tests/run_sql_tests.sh
-- Chaque bloc lève une exception si le garde-fou n'est pas respecté.
\set ON_ERROR_STOP on
set client_min_messages = warning;

create or replace function pg_temp.expect_error(p_sql text, p_like text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm not ilike '%' || p_like || '%' then
      raise exception 'erreur inattendue pour [%] : %', p_sql, sqlerrm;
    end if;
    return;
  end;
  raise exception 'ÉCHEC : [%] aurait dû être refusé (%)', p_sql, p_like;
end $$;

-- Jeu de données
insert into domains (domain, source, registered_at, site_status) values
  ('ok-sarl.fr',      'test', current_date, 'no_site'),
  ('sans-siren.fr',   'test', current_date, 'no_site'),
  ('bloque.fr',       'test', current_date, 'parked'),
  ('double.fr',       'test', current_date, 'no_site'),
  ('vieux.fr',        'test', current_date - 40, 'has_site'),
  ('vieux-lead.fr',   'test', current_date - 1200, 'no_site');

-- ---------------------------------------------------------------------------
-- T0 : format de domaine contrôlé
select pg_temp.expect_error($$insert into domains (domain, source, registered_at) values ('Pas Un Domaine.com','t',current_date)$$, 'domains_domain_check');

-- ---------------------------------------------------------------------------
-- T1 : R1 — un lead non rejeté sans SIREN est impossible
select pg_temp.expect_error($$insert into leads (domain, status) values ('sans-siren.fr','new')$$, 'leads_siren_required');
-- un lead rejeté sans SIREN est autorisé (traçabilité), mais avec raison
select pg_temp.expect_error($$insert into leads (domain, status) values ('sans-siren.fr','rejected')$$, 'leads_reject_reason');
insert into leads (domain, status, reject_reason) values ('sans-siren.fr','rejected','no_company');
-- il ne peut jamais redevenir envoyable
select pg_temp.expect_error($$update leads set status='qualified' where domain='sans-siren.fr'$$, 'transition de statut interdite');
-- et ne peut pas recevoir d'envoi
select pg_temp.expect_error($$insert into sends (lead_id, domain) select id, domain from leads where domain='sans-siren.fr'$$, 'R1');

-- ---------------------------------------------------------------------------
-- T2 : un lead ne peut pas être créé directement à ready/sent
select pg_temp.expect_error($$insert into leads (domain, siren, status, contact_email, contact_source) values ('double.fr','123456789','ready','contact@double.fr','contact_mx')$$, 'créé au statut');

-- ---------------------------------------------------------------------------
-- T3 : qualified exige un email + sa source
insert into leads (domain, siren, company_name) values ('ok-sarl.fr', '123456789', 'OK SARL');
select pg_temp.expect_error($$update leads set status='qualified' where domain='ok-sarl.fr'$$, 'leads_contact_required');
update leads set status='qualified', contact_email='contact@ok-sarl.fr', contact_source='contact_mx' where domain='ok-sarl.fr';
-- l'email doit être normalisé en minuscules
select pg_temp.expect_error($$update leads set contact_email='Contact@ok-sarl.fr' where domain='ok-sarl.fr'$$, 'leads_contact_email_check');

-- ---------------------------------------------------------------------------
-- T4 : R11 — pas de passage à ready sans validation humaine du brouillon
update leads set status='pending_review' where domain='ok-sarl.fr';
select pg_temp.expect_error($$update leads set status='ready' where domain='ok-sarl.fr'$$, 'R11');
insert into drafts (lead_id, subject, body_html, body_text)
  select id, 's', '<p>x</p>', 'x' from leads where domain='ok-sarl.fr';
select pg_temp.expect_error($$update leads set status='ready' where domain='ok-sarl.fr'$$, 'R11');
update drafts set reviewed_at = now(), reviewed_by = gen_random_uuid();
update leads set status='ready' where domain='ok-sarl.fr';

-- R11 : auto_send_enabled est faux par défaut
do $$ begin
  if (select auto_send_enabled from settings) then raise exception 'auto_send_enabled doit être false par défaut'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- T5 : on ne passe pas à 'sent' sans passer par record_send / sends
select pg_temp.expect_error($$update leads set status='sent' where domain='ok-sarl.fr'$$, 'sans ligne dans sends');

-- ---------------------------------------------------------------------------
-- T6 : R6 — un destinataire en liste d'opposition n'est jamais envoyé, même à ready
insert into leads (domain, siren, company_name) values ('bloque.fr', '987654321', 'BLOQUE SAS');
update leads set status='qualified', contact_email='contact@bloque.fr', contact_source='contact_mx' where domain='bloque.fr';
update leads set status='pending_review' where domain='bloque.fr';
insert into drafts (lead_id, subject, body_html, body_text, reviewed_at, reviewed_by)
  select id, 's', 'x', 'x', now(), gen_random_uuid() from leads where domain='bloque.fr';
update leads set status='ready' where domain='bloque.fr';
-- opposition reçue après validation, avec une casse différente
select suppress('  CONTACT@Bloque.FR ', null, 'manual');
select pg_temp.expect_error($$select record_send(id, 'msg-1') from leads where domain='bloque.fr'$$, 'R6');
-- opposition par domaine uniquement
select suppress(null, 'OK-SARL.fr.', 'manual');
select pg_temp.expect_error($$select record_send(id, 'msg-2') from leads where domain='ok-sarl.fr'$$, 'R6');
do $$ begin
  if not is_suppressed('contact@ok-sarl.fr', null) then raise exception 'le domaine de l''email doit bloquer'; end if;
  if exists (select 1 from sends) then raise exception 'aucun envoi ne devait passer'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- T7 : R6 — la liste d'opposition est permanente
select pg_temp.expect_error($$delete from suppression_list$$, 'R6');
select pg_temp.expect_error($$truncate suppression_list$$, 'R6');
select pg_temp.expect_error($$update suppression_list set source='x'$$, 'R6');

-- ---------------------------------------------------------------------------
-- T8 : R7 — un seul envoi par domaine
insert into leads (domain, siren, company_name) values ('double.fr', '111222333', 'DOUBLE SAS');
update leads set status='qualified', contact_email='contact@double.fr', contact_source='contact_mx' where domain='double.fr';
update leads set status='pending_review' where domain='double.fr';
insert into drafts (lead_id, subject, body_html, body_text, reviewed_at, reviewed_by)
  select id, 's', 'x', 'x', now(), gen_random_uuid() from leads where domain='double.fr';
update leads set status='ready' where domain='double.fr';
select record_send(id, 'msg-3') from leads where domain='double.fr';
do $$ begin
  if (select status from leads where domain='double.fr') <> 'sent' then raise exception 'statut sent attendu'; end if;
  if (select last_contact_at from leads where domain='double.fr') is null then raise exception 'last_contact_at attendu'; end if;
end $$;
select pg_temp.expect_error($$select record_send(id, 'msg-4') from leads where domain='double.fr'$$, 'R11');
select pg_temp.expect_error($$insert into sends (lead_id, domain) select id, domain from leads where domain='double.fr'$$, 'R11');
-- même en forçant la contrainte d'unicité directement
select pg_temp.expect_error($$alter table sends disable trigger sends_guard; insert into sends (lead_id, domain) select id, 'double.fr' from leads where domain='ok-sarl.fr'$$, 'sends_domain_key');
-- (le ALTER ci-dessus a été annulé avec l'erreur : le trigger est toujours actif)
do $$ begin
  if not exists (select 1 from pg_trigger where tgname='sends_guard' and tgenabled='O') then raise exception 'sends_guard doit rester actif'; end if;
end $$;
-- envoi immuable
select pg_temp.expect_error($$update sends set domain='x.fr'$$, 'immuable');
select pg_temp.expect_error($$delete from sends$$, 'immuable');

-- ---------------------------------------------------------------------------
-- T9 : R12 — plafond journalier
update settings set daily_cap = 1;
insert into domains (domain, source, registered_at, site_status) values ('cap.fr','test',current_date,'no_site');
insert into leads (domain, siren, company_name) values ('cap.fr', '444555666', 'CAP SAS');
update leads set status='qualified', contact_email='contact@cap.fr', contact_source='contact_mx' where domain='cap.fr';
update leads set status='pending_review' where domain='cap.fr';
insert into drafts (lead_id, subject, body_html, body_text, reviewed_at, reviewed_by)
  select id, 's', 'x', 'x', now(), gen_random_uuid() from leads where domain='cap.fr';
update leads set status='ready' where domain='cap.fr';
select pg_temp.expect_error($$select record_send(id, 'msg-5') from leads where domain='cap.fr'$$, 'R12');
update settings set daily_cap = 30;
select pg_temp.expect_error($$update settings set daily_cap = 5000$$, 'settings_daily_cap_check');

-- ---------------------------------------------------------------------------
-- T10 : R10 — audit_log en écriture seule, alimenté automatiquement
do $$ begin
  if (select count(*) from audit_log where domain='double.fr' and event='email_sent') <> 1 then raise exception 'email_sent attendu dans audit_log'; end if;
  if (select count(*) from audit_log where domain='double.fr' and event like 'lead_status:%') < 4 then raise exception 'transitions attendues dans audit_log'; end if;
end $$;
select pg_temp.expect_error($$update audit_log set event='x'$$, 'écriture seule');
select pg_temp.expect_error($$delete from audit_log$$, 'écriture seule');
select pg_temp.expect_error($$truncate audit_log$$, 'écriture seule');

-- ---------------------------------------------------------------------------
-- T11 : R9 — la purge supprime les données expirées et conserve suppression_list
-- domaine non qualifié ingéré il y a 40 jours
update domains set ingested_at = now() - interval '40 days' where domain in ('vieux.fr', 'sans-siren.fr');
-- lead envoyé il y a plus de 3 ans
insert into leads (domain, siren, company_name) values ('vieux-lead.fr', '777888999', 'VIEUX SAS');
update leads set status='qualified', contact_email='contact@vieux-lead.fr', contact_source='contact_mx' where domain='vieux-lead.fr';
-- simulation d'un dernier contact ancien (champ non contrôlé par le trigger de statut)
update leads set last_contact_at = now() - interval '3 years 1 day' where domain='vieux-lead.fr';
select suppress('contact@vieux-lead.fr', 'vieux-lead.fr', 'manual');

do $$
declare
  before_supp integer := (select count(*) from suppression_list);
  r jsonb;
begin
  r := run_retention_purge();
  if exists (select 1 from domains where domain in ('vieux.fr', 'sans-siren.fr', 'vieux-lead.fr')) then
    raise exception 'domaines expirés non purgés : %', r;
  end if;
  if exists (select 1 from leads where domain in ('sans-siren.fr', 'vieux-lead.fr')) then
    raise exception 'leads expirés non purgés';
  end if;
  if exists (select 1 from audit_log where domain in ('sans-siren.fr', 'vieux-lead.fr')) then
    raise exception 'audit des leads purgés non supprimé';
  end if;
  if (select count(*) from suppression_list) <> before_supp then
    raise exception 'suppression_list ne doit jamais être purgée';
  end if;
  if not is_suppressed('contact@vieux-lead.fr', null) then
    raise exception 'opposition perdue après purge';
  end if;
  -- les données récentes sont conservées
  if (select count(*) from leads where domain in ('ok-sarl.fr','double.fr','bloque.fr','cap.fr')) <> 4 then
    raise exception 'des leads récents ont été purgés à tort';
  end if;
  if (select count(*) from sends) <> 1 then raise exception 'envoi récent purgé à tort'; end if;
  if not exists (select 1 from audit_log where event='retention_purge') then raise exception 'purge non journalisée'; end if;
  -- l'interrupteur de purge est bien refermé
  if coalesce(current_setting('iofacto.purge', true), 'off') <> 'off' then raise exception 'flag de purge resté actif'; end if;
end $$;
select pg_temp.expect_error($$delete from audit_log$$, 'écriture seule');

-- ---------------------------------------------------------------------------
-- T12 : désinscription — un lead envoyé peut passer à unsubscribed, puis plus rien
update leads set status='unsubscribed' where domain='double.fr';
select pg_temp.expect_error($$update leads set status='ready' where domain='double.fr'$$, 'transition de statut interdite');

-- ---------------------------------------------------------------------------
-- T13 : traitement par lots idempotent (bail)
insert into domains (domain, source, registered_at) values ('a1.fr','t',current_date), ('a2.fr','t',current_date);
do $$ begin
  if (select count(*) from claim_domains_for_check(10)) <> 2 then raise exception 'claim attendu: 2'; end if;
  if (select count(*) from claim_domains_for_check(10)) <> 0 then raise exception 'second claim doit être vide (bail)'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- T15 : rattachement — un domaine rendu (budget temps) est repris sans perdre de tentative
update domains set site_status = 'no_site', checked_at = now() where domain in ('a1.fr', 'a2.fr');
do $$ begin
  if (select count(*) from claim_domains_for_match(10)) <> 2 then raise exception 'claim match attendu: 2'; end if;
  perform release_domains_for_match(array['a2.fr']);
  if (select match_attempts from domains where domain = 'a2.fr') <> 0 then raise exception 'tentative non rendue'; end if;
  if (select array_agg(domain) from claim_domains_for_match(10)) <> array['a2.fr'] then raise exception 'a2 doit être repris immédiatement'; end if;
  update domains set match_attempts = 5, match_claimed_at = null where domain = 'a1.fr';
  if exists (select 1 from claim_domains_for_match(10) where domain = 'a1.fr') then raise exception '5 tentatives : abandon attendu'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- T14 : RLS — anon ne lit rien, un authentifié non admin ne voit rien
set role anon;
select pg_temp.expect_error($$select * from leads$$, 'permission denied');
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin
  if (select count(*) from leads) <> 0 then raise exception 'un non-admin ne doit rien voir'; end if;
end $$;
select pg_temp.expect_error($$update leads set status='rejected', reject_reason='x'$$, 'permission denied');
select pg_temp.expect_error($$select * from suppression_list$$, 'permission denied');
reset role;
insert into admin_users (user_id, email) values ('00000000-0000-0000-0000-000000000001', 'admin@example.test');
set role authenticated;
do $$ begin
  if (select count(*) from leads) = 0 then raise exception 'l''admin doit voir les leads'; end if;
end $$;
reset role;

select 'TOUS LES TESTS SQL SONT PASSÉS' as resultat;
