-- =============================================================================
-- Phase 2 — Étape 5 : rédaction des brouillons et validation humaine (R11).
--
-- Principe : le LLM ne produit qu'une accroche ; l'Edge Function draft-email
-- l'insère dans un template fixe qui donne le « corps » (body_core). Le pied de
-- message légal (R3) et le lien de désinscription signé (R5) sont ajoutés ICI,
-- par un trigger, à chaque écriture d'un brouillon : ni le LLM, ni l'Edge
-- Function, ni le back-office ne peuvent les omettre ou les modifier.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Réglages : identité de l'expéditeur (R3) et rédaction
-- ---------------------------------------------------------------------------
alter table public.settings
  add column sender_name           text,                                   -- signature (prénom nom)
  add column sender_legal_name     text not null default 'IOfacto SASU',
  add column sender_siren          text check (sender_siren ~ '^[0-9]{9}$'),
  add column sender_address        text,
  add column privacy_url           text check (privacy_url ~ '^https://'),  -- page « Données personnelles »
  add column cta_url               text check (cta_url ~ '^https://'),      -- lien Cal.com / visio
  add column unsubscribe_base_url  text not null default 'https://iofacto.fr/unsubscribe'
                                   check (unsubscribe_base_url ~ '^https://[^?#]+$'),
  add column draft_batch_size      integer not null default 5  check (draft_batch_size between 1 and 20),
  add column draft_daily_cap       integer not null default 40 check (draft_daily_cap between 0 and 300),
  add column llm_model             text not null default 'mistral-small-latest' check (llm_model ~ '^[a-z0-9.:-]+$');

-- Brouillons impossibles tant que l'identité de l'expéditeur est incomplète.
create or replace function public.sender_settings_missing()
returns text[] language sql stable set search_path = '' as $$
  select array_remove(array[
    case when nullif(btrim(s.sender_name), '')    is null then 'sender_name' end,
    case when s.sender_siren                       is null then 'sender_siren' end,
    case when nullif(btrim(s.sender_address), '') is null then 'sender_address' end,
    case when s.privacy_url                        is null then 'privacy_url' end,
    case when s.cta_url                            is null then 'cta_url' end
  ], null)
  from public.settings s where s.id
$$;

-- ---------------------------------------------------------------------------
-- Offres par secteur (R2) : préfixe NAF le plus long qui correspond.
-- '' = offre par défaut. Modifiable depuis le back-office.
-- ---------------------------------------------------------------------------
create table public.sector_offers (
  naf_prefix  text primary key check (naf_prefix ~ '^([0-9]{2}(\.[0-9]{1,2}[A-Z]?)?)?$'),
  label       text not null,
  offer       text not null check (length(offer) between 40 and 800 and offer !~* 'https?://'),
  enabled     boolean not null default true,
  updated_at  timestamptz not null default now()
);

insert into public.sector_offers (naf_prefix, label, offer) values
  ('',       'Par défaut',
   'IOfacto conçoit des sites vitrines sobres et rapides, mis en ligne en quelques semaines, et peut automatiser les tâches répétitives du démarrage d''une activité : demandes de devis, prise de rendez-vous, relances de factures.'),
  ('01',     'Agriculture',
   'Pour une exploitation, IOfacto réalise un site simple qui présente vos produits, vos points de vente et la vente directe, avec un formulaire de commande ou de réservation qui arrive directement dans votre boîte mail.'),
  ('41',     'Construction de bâtiments',
   'Pour une entreprise du bâtiment, IOfacto réalise un site qui met en avant vos chantiers, votre zone d''intervention et un formulaire de demande de devis, et peut automatiser le suivi de ces demandes.'),
  ('42',     'Génie civil',
   'Pour une entreprise de travaux, IOfacto réalise un site qui présente vos références, vos moyens et votre zone d''intervention, avec un formulaire de consultation adapté aux maîtres d''ouvrage.'),
  ('43',     'Travaux spécialisés',
   'Pour un artisan du bâtiment, IOfacto réalise un site qui présente vos réalisations, votre zone d''intervention et un formulaire de demande de devis, et peut automatiser les relances des devis en attente.'),
  ('45',     'Commerce et réparation automobile',
   'Pour un garage ou un négoce automobile, IOfacto réalise un site avec vos prestations, la prise de rendez-vous en ligne et, si besoin, la présentation de vos véhicules disponibles.'),
  ('47',     'Commerce de détail',
   'Pour un commerce, IOfacto réalise un site vitrine (horaires, accès, produits phares) ou une petite boutique en ligne avec retrait en magasin, simple à mettre à jour vous-même.'),
  ('49',     'Transport',
   'Pour une entreprise de transport, IOfacto réalise un site qui présente vos services et votre zone desservie, avec un formulaire de demande de devis ou de réservation traité automatiquement.'),
  ('55',     'Hébergement',
   'Pour un hébergement, IOfacto réalise un site avec photos, tarifs et réservation directe, pour limiter la dépendance aux plateformes et leurs commissions.'),
  ('56',     'Restauration',
   'Pour un restaurant, IOfacto réalise un site avec votre carte, vos horaires, l''accès et la réservation en ligne, facile à mettre à jour quand la carte change.'),
  ('68.31Z', 'Agences immobilières',
   'Pour une agence immobilière, IOfacto réalise un site qui présente vos biens et votre secteur, et peut automatiser la qualification des demandes entrantes (estimation, visite, mandat).'),
  ('69',     'Activités juridiques et comptables',
   'Pour un cabinet, IOfacto réalise un site professionnel sobre (expertises, équipe, contact) et peut automatiser la collecte des pièces et documents de vos clients.'),
  ('70',     'Conseil de gestion',
   'Pour un cabinet de conseil, IOfacto réalise un site qui présente clairement vos expertises et vos références, avec une prise de rendez-vous en ligne.'),
  ('71',     'Architecture et ingénierie',
   'Pour un cabinet d''architecture ou d''ingénierie, IOfacto réalise un site portfolio qui met en valeur vos projets, avec un formulaire de consultation.'),
  ('74',     'Activités spécialisées (design, photo…)',
   'Pour une activité créative, IOfacto réalise un site portfolio rapide et soigné qui met vos travaux en avant, avec un formulaire de demande de devis.'),
  ('81',     'Services aux bâtiments, nettoyage, paysage',
   'Pour une entreprise de services, IOfacto réalise un site avec vos prestations, votre zone d''intervention et un formulaire de devis, et peut automatiser la planification des interventions.'),
  ('85',     'Enseignement et formation',
   'Pour un organisme de formation, IOfacto réalise un site avec votre catalogue, vos dates de session et les inscriptions en ligne, et peut automatiser les convocations et attestations.'),
  ('86',     'Santé',
   'Pour un cabinet de santé, IOfacto réalise un site d''information sobre, conforme aux règles de votre profession, avec accès, horaires et lien vers votre prise de rendez-vous.'),
  ('93',     'Sport et loisirs',
   'Pour une activité de sport ou de loisirs, IOfacto réalise un site avec vos activités, vos tarifs et la réservation ou l''inscription en ligne.'),
  ('96.02',  'Coiffure et soins de beauté',
   'Pour un salon, IOfacto réalise un site avec vos prestations, vos tarifs et la prise de rendez-vous en ligne avec rappels automatiques pour limiter les absences.');

create or replace function public.offer_for_naf(p_naf text)
returns public.sector_offers language sql stable set search_path = '' as $$
  select o.* from public.sector_offers o
  where o.enabled and coalesce(p_naf, '') like o.naf_prefix || '%'
  order by length(o.naf_prefix) desc
  limit 1
$$;

-- ---------------------------------------------------------------------------
-- Lien de désinscription (R5) : token = base64url(lead_id ‖ HMAC-SHA256 tronqué)
-- La clé HMAC est générée dans Vault et n'en sort jamais.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'unsubscribe_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'unsubscribe_secret',
                                'Clé HMAC des liens de désinscription (IOfacto)');
  end if;
end $$;

create or replace function public.unsubscribe_token(p_lead_id uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_key text;
  v_id  bytea := decode(replace(p_lead_id::text, '-', ''), 'hex');
begin
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'unsubscribe_secret';
  if v_key is null then raise exception 'clé de désinscription absente (vault: unsubscribe_secret)'; end if;
  return rtrim(translate(encode(
    v_id || substring(extensions.hmac(v_id, convert_to(v_key, 'UTF8'), 'sha256') from 1 for 16),
    'base64'), '+/', '-_'), '=');
end $$;

-- Renvoie le lead_id si le token est authentique, sinon null (utilisée en phase 3).
create or replace function public.verify_unsubscribe_token(p_token text)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  v_raw bytea;
  v_id  bytea;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then return null; end if;
  v_raw := decode(translate(p_token, '-_', '+/') || '=', 'base64');
  v_id  := substring(v_raw from 1 for 16);
  if public.unsubscribe_token(encode(v_id, 'hex')::uuid) is distinct from p_token then return null; end if;
  return encode(v_id, 'hex')::uuid;
end $$;

create or replace function public.unsubscribe_url(p_lead_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select s.unsubscribe_base_url || '?t=' || public.unsubscribe_token(p_lead_id)
  from public.settings s where s.id
$$;

-- ---------------------------------------------------------------------------
-- Brouillons : corps éditable + rendu imposé par la base
-- ---------------------------------------------------------------------------
alter table public.leads
  add column draft_claimed_at  timestamptz,
  add column draft_attempts    smallint not null default 0;

alter table public.drafts
  add column body_core   text not null check (length(body_core) between 200 and 4000),
  add column updated_at  timestamptz not null default now(),
  add column edited_by   uuid;
alter table public.drafts
  add constraint drafts_subject_ok check (length(subject) between 5 and 150 and subject !~ '[\r\n]'),
  -- R4 : la phrase sur la source des données doit rester dans le corps.
  add constraint drafts_source_sentence check (body_core ~* 'afnic' and body_core ~* 'sirene');

create or replace function public.html_escape(p text)
returns text language sql immutable set search_path = '' as $$
  select replace(replace(replace(replace(replace(p, '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;'), '''', '&#39;')
$$;

-- Texte brut -> paragraphes HTML ; les URL https sont rendues cliquables.
create or replace function public.text_to_html(p text)
returns text language sql immutable set search_path = '' as $$
  select string_agg(
    '<p>' || regexp_replace(
               replace(public.html_escape(btrim(para, E'\n')), E'\n', '<br>'),
               '(https://[^[:space:]<]+)', '<a href="\1">\1</a>', 'g')
    || '</p>', E'\n' order by n)
  from regexp_split_to_table(replace(p, E'\r', ''), E'\n[ \t]*\n') with ordinality as t(para, n)
  where btrim(para, E' \t\n') <> ''
$$;

create or replace function public.render_footer_text(p_lead_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select E'-- \n'
      || s.sender_legal_name || ' · SIREN ' || s.sender_siren || ' · ' || s.sender_address || E'\n'
      || 'Vos données et vos droits : ' || s.privacy_url || E'\n'
      || 'Ne plus recevoir de message d''IOfacto : ' || public.unsubscribe_url(p_lead_id)
  from public.settings s where s.id
$$;

create or replace function public.render_footer_html(p_lead_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select '<hr style="border:none;border-top:1px solid #ddd;margin:24px 0 12px">'
      || '<p style="font-size:12px;color:#666;line-height:1.5">'
      || public.html_escape(s.sender_legal_name || ' · SIREN ' || s.sender_siren || ' · ' || s.sender_address) || '<br>'
      || '<a href="' || public.html_escape(s.privacy_url) || '" style="color:#666">Vos données et vos droits</a> · '
      || '<a href="' || public.html_escape(public.unsubscribe_url(p_lead_id)) || '" style="color:#666">Ne plus recevoir de message d''IOfacto</a>'
      || '</p>'
  from public.settings s where s.id
$$;

create or replace function public.drafts_guard()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_status  public.lead_status;
  v_missing text[];
begin
  select status into v_status from public.leads where id = new.lead_id;

  if tg_op = 'UPDATE' and (new.subject, new.body_core) is distinct from (old.subject, old.body_core) then
    -- Preuve (R10) : le texte d'un brouillon validé ou envoyé ne change plus.
    if v_status not in ('qualified', 'pending_review') then
      raise exception 'brouillon non modifiable au statut % (repasser en relecture d''abord)', v_status;
    end if;
    -- Toute modification annule la validation précédente (R11).
    new.reviewed_at := null;
    new.reviewed_by := null;
  end if;
  if tg_op = 'INSERT' and v_status not in ('qualified', 'pending_review') then
    raise exception 'brouillon impossible pour un lead au statut %', v_status;
  end if;
  if tg_op = 'UPDATE' and v_status not in ('qualified', 'pending_review') then
    -- Validé / envoyé : le rendu stocké est la preuve de ce qui part, on n'y touche plus.
    new.body_text := old.body_text;
    new.body_html := old.body_html;
    return new;
  end if;

  v_missing := public.sender_settings_missing();
  if cardinality(v_missing) > 0 then
    raise exception 'R3 : identité de l''expéditeur incomplète (%)', array_to_string(v_missing, ', ');
  end if;

  -- R3 / R5 : rendu imposé, quelles que soient les valeurs envoyées.
  new.body_text  := btrim(new.body_core, E' \t\r\n') || E'\n\n' || public.render_footer_text(new.lead_id);
  new.body_html  := '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#222">'
                 || public.text_to_html(new.body_core)
                 || public.render_footer_html(new.lead_id) || '</div>';
  new.updated_at := now();
  return new;
end $$;

create trigger drafts_guard before insert or update on public.drafts
  for each row execute function public.drafts_guard();

-- Contrôle final avant passage à ready : le rendu stocké contient bien le pied
-- de message et le lien de désinscription de CE lead (R3, R5).
create or replace function public.draft_is_compliant(p_lead_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.drafts d, public.settings s
    where d.lead_id = p_lead_id and s.id
      and strpos(d.body_text, public.unsubscribe_url(p_lead_id)) > 0
      and strpos(d.body_html, public.html_escape(public.unsubscribe_url(p_lead_id))) > 0
      and strpos(d.body_text, 'SIREN ' || s.sender_siren) > 0
      and strpos(d.body_text, s.privacy_url) > 0
      and d.body_core ~* 'afnic' and d.body_core ~* 'sirene'
  )
$$;

create or replace function public.leads_guard_draft()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'ready' and old.status is distinct from 'ready' and not public.draft_is_compliant(new.id) then
    raise exception 'R3/R5 : brouillon absent ou sans pied de message légal / lien de désinscription';
  end if;
  return new;
end $$;
create trigger leads_guard_draft before update of status on public.leads
  for each row execute function public.leads_guard_draft();

-- ---------------------------------------------------------------------------
-- Pipeline (service role) : réservation et enregistrement des brouillons
-- ---------------------------------------------------------------------------
create or replace function public.claim_leads_for_draft(p_limit integer)
returns table (id uuid, domain text, siren text, company_name text, naf_code text, naf_label text,
               company_created_at date, contact_email text, draft_attempts smallint)
language plpgsql security definer set search_path = '' as $$
declare
  v_cap  integer;
  v_done integer;
begin
  select draft_daily_cap into v_cap from public.settings where settings.id;
  select count(*) into v_done from public.audit_log a
  where a.event = 'draft:generated' and a.at >= date_trunc('day', now());
  -- les rédactions en cours comptent aussi dans le plafond
  v_done := v_done + (select count(*) from public.leads c
                      where c.status = 'qualified' and c.draft_claimed_at >= now() - interval '10 minutes');
  return query
  update public.leads l set draft_claimed_at = now(), draft_attempts = l.draft_attempts + 1
  where l.id in (
    select c.id from public.leads c
    where c.status = 'qualified' and c.draft_attempts < 3
      and (c.draft_claimed_at is null or c.draft_claimed_at < now() - interval '10 minutes')
    order by c.created_at desc
    limit greatest(0, least(p_limit, v_cap - v_done))
    for update skip locked
  )
  returning l.id, l.domain, l.siren, l.company_name, l.naf_code, l.naf_label,
            l.company_created_at, l.contact_email, l.draft_attempts;
end $$;

-- p_refund : l'échec ne tient pas au lead (clé API, budget temps) -> tentative rendue.
create or replace function public.release_lead_for_draft(p_lead_id uuid, p_error text, p_refund boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.leads set draft_claimed_at = null,
         draft_attempts = case when p_refund then greatest(0, draft_attempts - 1) else draft_attempts end
  where id = p_lead_id and status = 'qualified';
  insert into public.audit_log (lead_id, domain, event, payload)
  select id, domain, 'draft:failed', jsonb_build_object('error', left(p_error, 300), 'attempt', draft_attempts)
  from public.leads where id = p_lead_id;
end $$;

create or replace function public.save_generated_draft(p_lead_id uuid, p_subject text, p_core text, p_payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_lead public.leads;
begin
  select * into v_lead from public.leads where id = p_lead_id for update;
  if v_lead.status is distinct from 'qualified' then
    raise exception 'lead % non qualifié (statut %)', p_lead_id, v_lead.status;
  end if;
  insert into public.drafts (lead_id, subject, body_html, body_text, body_core, llm_payload)
  values (p_lead_id, p_subject, '', '', p_core, p_payload)
  on conflict (lead_id) do update
    set subject = excluded.subject, body_core = excluded.body_core, llm_payload = excluded.llm_payload,
        created_at = now(), edited_by = null;
  update public.leads set status = 'pending_review', draft_claimed_at = null where id = p_lead_id;
  insert into public.audit_log (lead_id, domain, event, payload)
  values (p_lead_id, v_lead.domain, 'draft:generated',
          jsonb_build_object('model', p_payload->>'model', 'offer', p_payload->>'offer_prefix'));
end $$;

-- ---------------------------------------------------------------------------
-- Back-office (admin authentifié) : éditer, approuver, rejeter, régénérer
-- ---------------------------------------------------------------------------
create or replace function public.assert_admin()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'accès réservé aux administrateurs' using errcode = '42501'; end if;
end $$;

create or replace function public.admin_update_draft(p_lead_id uuid, p_subject text, p_body_core text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  if (select status from public.leads where id = p_lead_id) is distinct from 'pending_review' then
    raise exception 'seul un brouillon en relecture peut être modifié';
  end if;
  update public.drafts set subject = btrim(p_subject), body_core = p_body_core, edited_by = auth.uid()
  where lead_id = p_lead_id;
  insert into public.audit_log (lead_id, event, payload)
  values (p_lead_id, 'draft:edited', jsonb_build_object('by', auth.uid()));
end $$;

create or replace function public.admin_approve_draft(p_lead_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  if (select status from public.leads where id = p_lead_id) is distinct from 'pending_review' then
    raise exception 'seul un brouillon en relecture peut être approuvé';
  end if;
  update public.drafts set reviewed_at = now(), reviewed_by = auth.uid() where lead_id = p_lead_id;
  if not found then raise exception 'brouillon introuvable'; end if;
  update public.leads set status = 'ready' where id = p_lead_id;  -- garde-fous R6/R11/R3/R5 en trigger
end $$;

create or replace function public.admin_unapprove_draft(p_lead_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  update public.leads set status = 'pending_review' where id = p_lead_id and status = 'ready';
  if not found then raise exception 'lead non validé'; end if;
  update public.drafts set reviewed_at = null, reviewed_by = null where lead_id = p_lead_id;
end $$;

create or replace function public.admin_reject_lead(p_lead_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  if nullif(btrim(p_reason), '') is null then raise exception 'raison obligatoire'; end if;
  update public.leads set status = 'rejected', reject_reason = 'manual:' || left(btrim(p_reason), 120),
         draft_claimed_at = null
  where id = p_lead_id and status in ('qualified', 'pending_review', 'ready');
  if not found then raise exception 'lead non rejetable à ce statut'; end if;
end $$;

create or replace function public.admin_regenerate_draft(p_lead_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  update public.leads set status = 'qualified', draft_attempts = 0, draft_claimed_at = null
  where id = p_lead_id and status = 'pending_review';
  if not found then raise exception 'seul un brouillon en relecture peut être régénéré'; end if;
  insert into public.audit_log (lead_id, event, payload)
  values (p_lead_id, 'draft:regenerate_requested', jsonb_build_object('by', auth.uid()));
end $$;

create or replace function public.admin_update_sender_settings(
  p_sender_name text, p_sender_siren text, p_sender_address text,
  p_privacy_url text, p_cta_url text, p_unsubscribe_base_url text,
  p_draft_daily_cap integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  update public.settings set
    sender_name          = nullif(btrim(p_sender_name), ''),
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

create or replace function public.admin_upsert_sector_offer(p_naf_prefix text, p_label text, p_offer text, p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  insert into public.sector_offers (naf_prefix, label, offer, enabled)
  values (btrim(coalesce(p_naf_prefix, '')), btrim(p_label), btrim(p_offer), coalesce(p_enabled, true))
  on conflict (naf_prefix) do update
    set label = excluded.label, offer = excluded.offer, enabled = excluded.enabled, updated_at = now();
end $$;

-- ---------------------------------------------------------------------------
-- Droits
-- ---------------------------------------------------------------------------
alter table public.sector_offers enable row level security;
grant select on public.sector_offers to authenticated;
grant select, insert, update, delete on public.sector_offers to service_role;
create policy admin_read on public.sector_offers for select to authenticated using (public.is_admin());

revoke all on function public.unsubscribe_token(uuid), public.verify_unsubscribe_token(text),
  public.unsubscribe_url(uuid), public.render_footer_text(uuid), public.render_footer_html(uuid),
  public.draft_is_compliant(uuid), public.claim_leads_for_draft(integer),
  public.release_lead_for_draft(uuid, text, boolean), public.save_generated_draft(uuid, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.unsubscribe_token(uuid), public.verify_unsubscribe_token(text),
  public.unsubscribe_url(uuid), public.render_footer_text(uuid), public.render_footer_html(uuid),
  public.draft_is_compliant(uuid), public.claim_leads_for_draft(integer),
  public.release_lead_for_draft(uuid, text, boolean), public.save_generated_draft(uuid, text, text, jsonb),
  public.offer_for_naf(text), public.sender_settings_missing()
  to service_role;

revoke all on function public.admin_update_draft(uuid, text, text), public.admin_approve_draft(uuid),
  public.admin_unapprove_draft(uuid), public.admin_reject_lead(uuid, text), public.admin_regenerate_draft(uuid),
  public.admin_update_sender_settings(text, text, text, text, text, text, integer),
  public.admin_upsert_sector_offer(text, text, text, boolean), public.assert_admin()
  from public, anon;
grant execute on function public.admin_update_draft(uuid, text, text), public.admin_approve_draft(uuid),
  public.admin_unapprove_draft(uuid), public.admin_reject_lead(uuid, text), public.admin_regenerate_draft(uuid),
  public.admin_update_sender_settings(text, text, text, text, text, text, integer),
  public.admin_upsert_sector_offer(text, text, text, boolean), public.sender_settings_missing()
  to authenticated;

-- Les fonctions créées ici sont exécutables par PUBLIC par défaut : on ferme.
revoke all on function public.offer_for_naf(text), public.html_escape(text), public.text_to_html(text),
  public.sender_settings_missing(), public.drafts_guard(), public.leads_guard_draft()
  from public, anon;
revoke all on function public.leads_fill_naf_label() from public, anon;
