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

-- Corps de brouillon valide (mentionne la source des données, R4).
create or replace function pg_temp.core() returns text language sql as $$
  select 'Bonjour,' || E'\n\n' || 'Je vous écris car votre nom de domaine figure dans l''open data de l''Afnic et votre entreprise '
      || 'dans le répertoire SIRENE de l''INSEE. ' || repeat('Texte de test. ', 12) || E'\n\n' || 'Réservez : https://cal.com/test'
$$;

-- Identité de l'expéditeur (R3) : sans elle, aucun brouillon n'est possible (testé en T16).
update settings set sender_name = 'Prénom Nom', sender_siren = '999888777',
  sender_address = '1 rue du Test, 75000 Paris', privacy_url = 'https://iofacto.com/donnees-personnelles',
  cta_url = 'https://cal.com/iofacto/visio';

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
insert into drafts (lead_id, subject, body_html, body_text, body_core)
  select id, 'Sujet de test', '', '', pg_temp.core() from leads where domain='ok-sarl.fr';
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
insert into drafts (lead_id, subject, body_html, body_text, body_core, reviewed_at, reviewed_by)
  select id, 'Sujet de test', '', '', pg_temp.core(), now(), gen_random_uuid() from leads where domain='bloque.fr';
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
insert into drafts (lead_id, subject, body_html, body_text, body_core, reviewed_at, reviewed_by)
  select id, 'Sujet de test', '', '', pg_temp.core(), now(), gen_random_uuid() from leads where domain='double.fr';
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
insert into drafts (lead_id, subject, body_html, body_text, body_core, reviewed_at, reviewed_by)
  select id, 'Sujet de test', '', '', pg_temp.core(), now(), gen_random_uuid() from leads where domain='cap.fr';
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

-- ---------------------------------------------------------------------------
-- T16 : phase 2 — brouillons (R3, R4, R5, R11)
insert into domains (domain, source, registered_at, site_status) values
  ('plombier.fr','test',current_date,'no_site'), ('salon.fr','test',current_date,'no_site'),
  ('agence.fr','test',current_date,'no_site');
insert into leads (domain, siren, company_name, naf_code) values
  ('plombier.fr','100000001','PLOMBIER SARL','43.22A'),
  ('salon.fr','100000002','SALON SAS','96.02A'),
  ('agence.fr','100000003','AGENCE SAS','68.31Z');
update leads set status='qualified', contact_email='contact@'||domain, contact_source='contact_mx'
  where domain in ('plombier.fr','salon.fr','agence.fr');
do $$ begin
  -- libellé NAF renseigné automatiquement
  if (select naf_label from leads where domain='salon.fr') <> 'Coiffure' then raise exception 'libellé NAF attendu'; end if;
  -- offre : préfixe NAF le plus long
  if (offer_for_naf('68.31Z')).naf_prefix <> '68.31Z' then raise exception 'offre agence attendue'; end if;
  if (offer_for_naf('43.22A')).naf_prefix <> '43' then raise exception 'offre 43 attendue'; end if;
  if (offer_for_naf('96.02A')).naf_prefix <> '96.02' then raise exception 'offre 96.02 attendue'; end if;
  if (offer_for_naf('99.00Z')).naf_prefix <> '' then raise exception 'offre par défaut attendue'; end if;
  if (offer_for_naf(null)).naf_prefix <> '' then raise exception 'offre par défaut attendue (null)'; end if;
end $$;

-- token de désinscription signé
do $$ declare l uuid; t text; begin
  select id into l from leads where domain='plombier.fr';
  t := unsubscribe_token(l);
  if t !~ '^[A-Za-z0-9_-]{43}$' then raise exception 'format de token inattendu: %', t; end if;
  if verify_unsubscribe_token(t) is distinct from l then raise exception 'token valide refusé'; end if;
  if verify_unsubscribe_token(overlay(t placing case when substr(t,40,1)='A' then 'B' else 'A' end from 40 for 1)) is not null
    then raise exception 'token altéré accepté'; end if;
  if verify_unsubscribe_token('x') is not null or verify_unsubscribe_token(null) is not null then raise exception 'token invalide accepté'; end if;
  -- un token d'un autre lead ne vaut pas pour celui-ci
  if verify_unsubscribe_token(unsubscribe_token((select id from leads where domain='salon.fr'))) = l then raise exception 'collision'; end if;
end $$;

-- réservation : plafond journalier de rédaction
update settings set draft_daily_cap = 2;
do $$ begin
  if (select count(*) from claim_leads_for_draft(10)) <> 2 then raise exception 'claim brouillon : 2 attendus (plafond)'; end if;
  if (select count(*) from claim_leads_for_draft(10)) <> 0 then raise exception 'bail : second claim vide attendu'; end if;
end $$;
update settings set draft_daily_cap = 40;

-- pas d'en-tête injectable dans le sujet
select pg_temp.expect_error($$select save_generated_draft(id, E'Sujet\nBcc: x@y.fr', pg_temp.core(), '{}') from leads where domain='plombier.fr'$$, 'drafts_subject_ok');

-- identité de l'expéditeur incomplète : aucun brouillon (R3)
update settings set sender_siren = null;
select pg_temp.expect_error($$select save_generated_draft(id, 'Sujet ok', pg_temp.core(), '{}') from leads where domain='plombier.fr'$$, 'sender_siren');
update settings set sender_siren = '999888777';

select save_generated_draft(id, 'Site internet pour ' || domain, pg_temp.core() || E'\n\n<script>alert(1)</script>', '{"model":"test"}')
  from leads where domain in ('plombier.fr','salon.fr','agence.fr');
do $$ begin
  if exists (select 1 from leads where domain in ('plombier.fr','salon.fr','agence.fr') and status <> 'pending_review')
    then raise exception 'pending_review attendu'; end if;
  if (select count(*) from audit_log where event = 'draft:generated') < 3 then raise exception 'audit draft:generated attendu'; end if;
  if exists (select 1 from drafts where body_html like '%<script>%') then raise exception 'HTML non échappé'; end if;
end $$;

-- on ne peut pas retirer le pied de message en écrivant directement le rendu
update drafts set body_text = 'rien', body_html = 'rien' where lead_id = (select id from leads where domain='salon.fr');

-- 100 % des brouillons contiennent pied de message + lien de désinscription de LEUR lead
do $$ declare r record; begin
  for r in select d.*, l.domain from drafts d join leads l on l.id = d.lead_id loop
    if not draft_is_compliant(r.lead_id) then raise exception 'brouillon non conforme : %', r.domain; end if;
    if strpos(r.body_text, 'Ne plus être contacté : ') = 0 or strpos(r.body_text, 'Vos données : ') = 0 or strpos(r.body_text, 'IOfacto SASU · SIREN 999888777 · 1 rue du Test') = 0
       or strpos(r.body_text, 'https://iofacto.com/donnees-personnelles') = 0
       or strpos(r.body_text, 'https://iofacto.com/unsubscribe?t=' || unsubscribe_token(r.lead_id)) = 0
       or strpos(r.body_html, 'https://iofacto.com/unsubscribe?t=' || unsubscribe_token(r.lead_id)) = 0
    then raise exception 'pied de message incomplet : %', r.domain; end if;
  end loop;
end $$;

-- adresse postale facultative : absente du pied de message si vide, SIREN toujours présent
update settings set sender_address = null;
do $$ begin
  if public.sender_settings_missing() <> '{}' then raise exception 'adresse ne doit plus être obligatoire'; end if;
  if strpos(render_footer_text((select id from leads where domain='salon.fr')), 'IOfacto SASU · SIREN 999888777' || E'\nVos données : ') = 0
    then raise exception 'pied de message sans adresse incorrect'; end if;
end $$;
update settings set sender_address = '1 rue du Test, 75000 Paris';

-- back-office : réservé aux admins
select id as plombier_id from leads where domain='plombier.fr' \gset
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select pg_temp.expect_error(format('select admin_approve_draft(%L)', :'plombier_id'), 'réservé aux administrateurs');
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
select admin_approve_draft(id) from leads where domain='plombier.fr';
-- un brouillon validé n'est plus modifiable (preuve, R10)
select pg_temp.expect_error($$select admin_update_draft(id, 'Autre sujet', pg_temp.core()) from leads where domain='plombier.fr'$$, 'relecture');
select admin_unapprove_draft(id) from leads where domain='plombier.fr';
-- modifier annule la validation (R11)
select admin_update_draft(id, 'Sujet modifié', pg_temp.core() || ' Ajout.') from leads where domain='salon.fr';
select admin_reject_lead(id, 'hors cible') from leads where domain='agence.fr';
select admin_regenerate_draft(id) from leads where domain='salon.fr';
reset role;
do $$ begin
  if (select status from leads where domain='plombier.fr') <> 'pending_review' then raise exception 'retour en relecture attendu'; end if;
  if (select reviewed_at from drafts d join leads l on l.id=d.lead_id where l.domain='plombier.fr') is not null then raise exception 'validation non annulée'; end if;
  if (select reject_reason from leads where domain='agence.fr') <> 'manual:hors cible' then raise exception 'rejet manuel attendu'; end if;
  if (select status from leads where domain='salon.fr') <> 'qualified' then raise exception 'régénération : qualified attendu'; end if;
  if (select subject from drafts d join leads l on l.id=d.lead_id where l.domain='salon.fr') <> 'Sujet modifié' then raise exception 'édition non enregistrée'; end if;
end $$;
-- un ready sans brouillon conforme est refusé, même avec auto_send
update settings set auto_send_enabled = true;
insert into domains (domain, source, registered_at, site_status) values ('nodraft.fr','test',current_date,'no_site');
insert into leads (domain, siren, company_name) values ('nodraft.fr','100000004','NODRAFT SAS');
update leads set status='qualified', contact_email='contact@nodraft.fr', contact_source='contact_mx' where domain='nodraft.fr';
update leads set status='pending_review' where domain='nodraft.fr';
select pg_temp.expect_error($$update leads set status='ready' where domain='nodraft.fr'$$, 'R3/R5');
update settings set auto_send_enabled = false;

-- T17 : désinscription par jeton (R5/R6)
do $$
declare l uuid; t text;
begin
  select id into l from leads where domain='plombier.fr';
  t := unsubscribe_token(l);
  if unsubscribe_by_token('faux', 'unsubscribe_link') <> 'invalid' then raise exception 'jeton faux accepté'; end if;
  if unsubscribe_by_token(t, 'unsubscribe_link') <> 'ok' then raise exception 'désinscription refusée'; end if;
  if (select status from leads where id=l) <> 'unsubscribed' then raise exception 'statut unsubscribed attendu'; end if;
  if not is_suppressed('contact@plombier.fr', null) or not is_suppressed(null, 'plombier.fr') then raise exception 'opposition non enregistrée'; end if;
  -- idempotent (double clic, ou en-tête one-click puis lien)
  if unsubscribe_by_token(t, 'one_click') <> 'ok' then raise exception 'second appel refusé'; end if;
  -- un lead rejeté reste rejeté mais son adresse est bloquée
  select id into l from leads where domain='agence.fr';
  if unsubscribe_by_token(unsubscribe_token(l), 'unsubscribe_link') <> 'ok' then raise exception 'rejeté : refus'; end if;
  if (select status from leads where id=l) <> 'rejected' then raise exception 'rejeté : statut modifié'; end if;
  if not is_suppressed(null, 'agence.fr') then raise exception 'rejeté : domaine non bloqué'; end if;
  -- lead déjà purgé : réponse neutre
  if unsubscribe_by_token(unsubscribe_token(gen_random_uuid()), 'unsubscribe_link') <> 'ok' then raise exception 'lead inconnu'; end if;
  if (select count(*) from audit_log where event like 'unsubscribe%') < 4 then raise exception 'audit manquant'; end if;
end $$;
set role authenticated;
select pg_temp.expect_error($$select unsubscribe_by_token('x','one_click')$$, 'permission denied');
reset role;

-- T18 : phase 3 — envoi (R6, R7, R11, R12)
-- fenêtre : lundi-vendredi 9h-17h30, heure de Paris
do $$ begin
  if not send_window_open('2026-12-09 10:00 Europe/Paris') then raise exception 'mercredi 10h : ouvert attendu'; end if;
  if send_window_open('2026-12-09 08:59 Europe/Paris') then raise exception '8h59 : fermé attendu'; end if;
  if send_window_open('2026-12-09 17:30 Europe/Paris') then raise exception '17h30 : fermé attendu'; end if;
  if send_window_open('2026-12-12 10:00 Europe/Paris') then raise exception 'samedi : fermé attendu'; end if;
end $$;
-- pour la suite, la fenêtre est toujours ouverte (les tests tournent à toute heure)
create or replace function public.send_window_open(p_at timestamptz) returns boolean language sql as $$ select true $$;

insert into domains (domain, source, registered_at, site_status) values
  ('envoi1.fr','test',current_date,'no_site'), ('envoi2.fr','test',current_date,'no_site');
insert into leads (domain, siren, company_name, naf_code) values
  ('envoi1.fr','100000011','ENVOI UN SAS','43.22A'), ('envoi2.fr','100000012','ENVOI DEUX SAS','56.10A');
update leads set status='qualified', contact_email='contact@'||domain, contact_source='contact_mx' where domain like 'envoi_.fr';
select save_generated_draft(id, 'Site internet pour ' || domain, pg_temp.core(), '{}') from leads where domain like 'envoi_.fr' order by domain;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
select admin_approve_draft(id) from leads where domain = 'envoi1.fr';
select admin_approve_draft(id) from leads where domain = 'envoi2.fr';
reset role;
update settings set daily_cap = 100, next_send_at = null, sender_email = null, sending_enabled = false;
-- les leads prêts des tests précédents sont mis de côté
update leads set status = 'rejected', reject_reason = 'test' where status = 'ready' and domain not like 'envoi_.fr';

do $$ declare r record; begin
  if (select status from leads where domain='envoi1.fr') <> 'ready' then raise exception 'ready attendu'; end if;
  -- désactivé par défaut : rien ne part
  if exists (select 1 from claim_lead_for_send()) then raise exception 'envoi désactivé : rien attendu'; end if;
  update settings set sending_enabled = true;
  if exists (select 1 from claim_lead_for_send()) then raise exception 'sans adresse d''expédition : rien attendu'; end if;
  update settings set sender_email = 'quentin.cacciatore@studio.iofacto.com';
  select * into r from claim_lead_for_send();
  if r.domain <> 'envoi1.fr' then raise exception 'envoi1 attendu (validé en premier), reçu %', r.domain; end if;
  if r.unsubscribe_token is distinct from unsubscribe_token(r.id) or strpos(r.body_text, r.unsubscribe_token) = 0
    then raise exception 'jeton de désinscription incohérent'; end if;
  -- espacement : pas de second envoi avant next_send_at
  if (select next_send_at from settings) < now() + interval '900 seconds' - interval '5 seconds' then raise exception 'espacement attendu'; end if;
  if exists (select 1 from claim_lead_for_send()) then raise exception 'espacement : rien attendu'; end if;
  update settings set next_send_at = null;
  -- un lead déjà réservé n'est pas repris
  select * into r from claim_lead_for_send();
  if r.domain <> 'envoi2.fr' then raise exception 'envoi2 attendu, reçu %', r.domain; end if;
  perform release_lead_for_send(r.id, 'brevo 503', true);
  if (select send_attempts from leads where id = r.id) <> 0 then raise exception 'tentative rendue attendue'; end if;
  -- envoi enregistré
  perform record_send((select id from leads where domain='envoi1.fr'), 'msg-envoi1');
  if (select status from leads where domain='envoi1.fr') <> 'sent' then raise exception 'sent attendu'; end if;
  -- plafond (R12) : envois du jour + envois en cours
  update settings set next_send_at = null, daily_cap = (select count(*) from sends where sent_at >= date_trunc('day', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris');
  if exists (select 1 from claim_lead_for_send()) then raise exception 'plafond : rien attendu'; end if;
  update settings set daily_cap = 100;
  -- R6 : opposition survenue après validation -> lead écarté, rien n'est envoyé
  perform suppress('contact@envoi2.fr', null, 'manual');
  if exists (select 1 from claim_lead_for_send()) then raise exception 'opposition : rien attendu'; end if;
  if (select reject_reason from leads where domain='envoi2.fr') <> 'opposition' then raise exception 'rejet opposition attendu'; end if;
  -- échec ambigu (message peut-être parti) : jamais retenté
  perform release_lead_for_send((select id from leads where domain='envoi1.fr'), 'x', false, true);
end $$;

-- R7 : un second envoi sur le même domaine est impossible
select pg_temp.expect_error($$select record_send((select id from leads where domain='envoi1.fr'), 'msg-bis')$$, 'ready');

-- événements Brevo : ouvertures ignorées, rebond -> adresse bloquée, plainte -> adresse + domaine + unsubscribed
do $$ begin
  if record_provider_event('opened', 'contact@envoi1.fr', 'msg-envoi1', null) <> 'ignored' then raise exception 'opened ignoré attendu'; end if;
  if record_provider_event('hardBounce', 'Contact@Envoi1.fr', 'msg-envoi1', 'user unknown') <> 'hard_bounce' then raise exception 'hard_bounce attendu'; end if;
  if not is_suppressed('contact@envoi1.fr', null) then raise exception 'rebond : adresse non bloquée'; end if;
  if is_suppressed(null, 'envoi1.fr') then raise exception 'rebond : le domaine ne doit pas être bloqué'; end if;
  if record_provider_event('spam', null, 'msg-envoi1', null) <> 'complaint' then raise exception 'complaint attendu'; end if;
  if not is_suppressed(null, 'envoi1.fr') then raise exception 'plainte : domaine non bloqué'; end if;
  if (select status from leads where domain='envoi1.fr') <> 'unsubscribed' then raise exception 'plainte : unsubscribed attendu'; end if;
  if not exists (select 1 from audit_log where event = 'provider:complaint') then raise exception 'audit plainte attendu'; end if;
end $$;

-- droits : ni les utilisateurs connectés ni les non-admins
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select pg_temp.expect_error($$select claim_lead_for_send()$$, 'permission denied');
select pg_temp.expect_error($$select record_provider_event('spam','a@b.fr',null,null)$$, 'permission denied');
select pg_temp.expect_error($$select admin_update_send_settings(true, 'a@b.fr', null, 5, null, null, null, null)$$, 'réservé aux administrateurs');
reset role;

select 'TOUS LES TESTS SQL SONT PASSÉS' as resultat;
