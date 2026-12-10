-- Phase 3 : envoi via Brevo (étape 6), un message à la fois.
-- Garde-fous : interrupteur général (désactivé par défaut), fenêtre d'envoi en
-- jours ouvrés, espacement aléatoire, plafond journalier (R12) compté avec les
-- envois en cours, liste d'opposition revérifiée (R6), brouillon validé et
-- conforme (R3/R5/R11), un seul envoi par domaine (R7, contrainte sur sends).

alter table public.settings
  add column sending_enabled     boolean not null default false,
  add column sender_email        text check (sender_email ~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$'),
  add column reply_to_email      text check (reply_to_email ~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$'),
  add column send_window_start   time not null default '09:00',
  add column send_window_end     time not null default '17:30',
  add column next_send_at        timestamptz,
  add constraint settings_send_window check (send_window_start < send_window_end);

-- Lancement prudent : 10 par jour, un envoi toutes les 15 à 45 minutes.
update public.settings set daily_cap = 10, min_send_interval_seconds = 900, max_send_interval_seconds = 2700 where id;

alter table public.leads
  add column send_claimed_at  timestamptz,
  add column send_attempts    smallint not null default 0;

create index leads_ready_idx on public.leads (status) where status = 'ready';
create index sends_provider_message_idx on public.sends (provider_message_id);

-- Fenêtre d'envoi : du lundi au vendredi, heure de Paris.
create or replace function public.send_window_open(p_at timestamptz)
returns boolean language sql stable security definer set search_path = '' as $$
  select extract(isodow from p_at at time zone 'Europe/Paris') <= 5
     and (p_at at time zone 'Europe/Paris')::time >= s.send_window_start
     and (p_at at time zone 'Europe/Paris')::time <  s.send_window_end
  from public.settings s where s.id
$$;

-- Raisons techniques pour lesquelles rien ne part maintenant (vide = prêt).
create or replace function public.send_blockers()
returns text[] language sql stable security definer set search_path = '' as $$
  select array_remove(array[
    case when not s.sending_enabled then 'envoi désactivé' end,
    case when s.sender_email is null then 'adresse d''expédition manquante' end,
    case when cardinality(public.sender_settings_missing()) > 0 then 'identité expéditeur incomplète' end
  ], null)
  from public.settings s where s.id
$$;

-- Réserve le prochain lead à envoyer (au plus un), ou rien.
create or replace function public.claim_lead_for_send()
returns table (id uuid, domain text, contact_email text, subject text, body_text text, body_html text,
               unsubscribe_token text, sender_name text, sender_email text, reply_to_email text)
language plpgsql security definer set search_path = '' as $$
declare
  s        public.settings;
  v_today  timestamptz := date_trunc('day', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris';
  v_used   integer;
  v_lead   uuid;
  r        record;
begin
  -- un seul appel à la fois (cron + éventuel appel manuel)
  if not pg_try_advisory_xact_lock(hashtext('iofacto.send.claim')) then return; end if;

  select * into s from public.settings where settings.id;
  if cardinality(public.send_blockers()) > 0 then return; end if;
  if not public.send_window_open(now()) then return; end if;
  if s.next_send_at is not null and s.next_send_at > now() then return; end if;

  select count(*) into v_used from public.sends where sent_at >= v_today;
  v_used := v_used + (select count(*) from public.leads c
                      where c.status = 'ready' and c.send_claimed_at >= now() - interval '10 minutes');
  if v_used >= s.daily_cap then return; end if;

  -- R6 : un lead prêt dont l'adresse ou le domaine est entre-temps opposé est écarté.
  for r in
    select c.id from public.leads c
    where c.status = 'ready' and public.is_suppressed(c.contact_email, c.domain)
    for update skip locked
  loop
    update public.leads set status = 'rejected', reject_reason = 'opposition', send_claimed_at = null where leads.id = r.id;
  end loop;

  select c.id into v_lead
  from public.leads c
  join public.drafts d on d.lead_id = c.id
  where c.status = 'ready'
    and c.send_attempts < 3
    and (c.send_claimed_at is null or c.send_claimed_at < now() - interval '10 minutes')
    and c.siren is not null and c.contact_email is not null
    and (d.reviewed_at is not null or s.auto_send_enabled)
    and public.draft_is_compliant(c.id)
    and not exists (select 1 from public.sends x where x.domain = c.domain)
  order by d.reviewed_at nulls last, c.created_at
  limit 1
  for update of c skip locked;
  if v_lead is null then return; end if;

  update public.leads set send_claimed_at = now(), send_attempts = send_attempts + 1 where leads.id = v_lead;
  update public.settings set next_send_at = now()
    + make_interval(secs => s.min_send_interval_seconds
                            + floor(random() * (s.max_send_interval_seconds - s.min_send_interval_seconds + 1)))
  where settings.id;

  return query
  select c.id, c.domain, c.contact_email, d.subject, d.body_text, d.body_html,
         public.unsubscribe_token(c.id), s.sender_name, s.sender_email, coalesce(s.reply_to_email, s.sender_email)
  from public.leads c join public.drafts d on d.lead_id = c.id
  where c.id = v_lead;
end $$;

-- p_refund : l'échec ne tient pas au lead (clé refusée, Brevo indisponible) -> tentative rendue.
-- p_block  : le message est peut-être parti sans avoir pu être enregistré -> plus jamais retenté.
create or replace function public.release_lead_for_send(p_lead_id uuid, p_error text,
                                                        p_refund boolean default false, p_block boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.leads set
    send_claimed_at = case when p_block then send_claimed_at else null end,
    send_attempts   = case when p_block then 9
                           when p_refund then greatest(0, send_attempts - 1)
                           else send_attempts end
  where id = p_lead_id and status = 'ready';
  if p_refund then
    update public.settings set next_send_at = null where id;  -- l'échec ne doit pas retarder le suivant
  end if;
  insert into public.audit_log (lead_id, domain, event, payload)
  select id, domain, case when p_block then 'send:blocked' else 'send:failed' end,
         jsonb_build_object('error', left(p_error, 300), 'attempt', send_attempts)
  from public.leads where id = p_lead_id;
end $$;

-- Enregistre un envoi : seul chemin vers le statut 'sent' (sends_guard revérifie tout).
create or replace function public.record_send(p_lead_id uuid, p_provider_message_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  l public.leads;
begin
  select * into l from public.leads where id = p_lead_id;
  insert into public.sends (lead_id, domain, provider_message_id)
  values (p_lead_id, l.domain, p_provider_message_id);
  update public.leads set status = 'sent', last_contact_at = now(), send_claimed_at = null where id = p_lead_id;
  insert into public.audit_log (lead_id, domain, event, payload)
  values (p_lead_id, l.domain, 'email_sent', jsonb_build_object('provider_message_id', p_provider_message_id));
end $$;

-- Événements renvoyés par Brevo (webhook). Rebond définitif, plainte, désinscription :
-- inscription immédiate en liste d'opposition (R6). Les autres événements sont ignorés
-- (ni ouvertures ni clics ne sont enregistrés).
create or replace function public.record_provider_event(p_event text, p_email text, p_message_id text, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_kind text := case lower(regexp_replace(coalesce(p_event, ''), '[^a-zA-Z]', '', 'g'))
    when 'hardbounce'   then 'hard_bounce'
    when 'invalid'      then 'hard_bounce'
    when 'invalidemail' then 'hard_bounce'
    when 'blocked'      then 'blocked'
    when 'spam'         then 'complaint'
    when 'complaint'    then 'complaint'
    when 'unsubscribed' then 'unsubscribed'
    else null end;
  l public.leads;
begin
  if v_kind is null then return 'ignored'; end if;

  select ld.* into l from public.sends x join public.leads ld on ld.id = x.lead_id
  where p_message_id is not null and x.provider_message_id = p_message_id;
  if not found and p_email is not null then
    select * into l from public.leads
    where contact_email = public.normalize_email(p_email) order by last_contact_at desc nulls last limit 1;
  end if;

  -- rebond / blocage : l'adresse ne fonctionne pas ; plainte / désinscription : adresse ET domaine.
  perform public.suppress(coalesce(p_email, l.contact_email),
                          case when v_kind in ('complaint', 'unsubscribed') then l.domain end,
                          case v_kind when 'complaint' then 'complaint' when 'unsubscribed' then 'one_click' else 'bounce' end);

  if l.id is not null and v_kind in ('complaint', 'unsubscribed') and l.status not in ('rejected', 'unsubscribed') then
    update public.leads set status = 'unsubscribed', send_claimed_at = null where id = l.id;
  end if;

  insert into public.audit_log (lead_id, domain, event, payload)
  values (l.id, l.domain, 'provider:' || v_kind, jsonb_build_object('reason', left(p_reason, 200), 'message_id', p_message_id));
  return v_kind;
end $$;

-- Back-office : réglages d'envoi.
create or replace function public.admin_update_send_settings(
  p_sending_enabled boolean, p_sender_email text, p_reply_to_email text, p_daily_cap integer,
  p_min_interval integer, p_max_interval integer, p_window_start time, p_window_end time)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  update public.settings set
    sending_enabled           = coalesce(p_sending_enabled, sending_enabled),
    sender_email              = nullif(lower(btrim(p_sender_email)), ''),
    reply_to_email            = nullif(lower(btrim(p_reply_to_email)), ''),
    daily_cap                 = coalesce(p_daily_cap, daily_cap),
    min_send_interval_seconds = coalesce(p_min_interval, min_send_interval_seconds),
    max_send_interval_seconds = coalesce(p_max_interval, max_send_interval_seconds),
    send_window_start         = coalesce(p_window_start, send_window_start),
    send_window_end           = coalesce(p_window_end, send_window_end),
    updated_at                = now()
  where id;
  insert into public.audit_log (event, payload)
  values ('settings:send', jsonb_build_object('sending_enabled', p_sending_enabled, 'daily_cap', p_daily_cap, 'by', auth.uid()));
end $$;

revoke all on function public.send_window_open(timestamptz), public.send_blockers(), public.claim_lead_for_send(),
  public.release_lead_for_send(uuid, text, boolean, boolean), public.record_send(uuid, text),
  public.record_provider_event(text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.send_window_open(timestamptz), public.send_blockers(), public.claim_lead_for_send(),
  public.release_lead_for_send(uuid, text, boolean, boolean), public.record_send(uuid, text),
  public.record_provider_event(text, text, text, text)
  to service_role;
revoke all on function public.admin_update_send_settings(boolean, text, text, integer, integer, integer, time, time) from public, anon;
grant execute on function public.admin_update_send_settings(boolean, text, text, integer, integer, integer, time, time) to authenticated;

-- Secret du webhook Brevo (généré ici, jamais dans le code) : l'URL configurée dans
-- Brevo porte ?k=<secret>. Lecture : select decrypted_secret from vault.decrypted_secrets
-- where name = 'brevo_webhook_secret';
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'brevo_webhook_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'brevo_webhook_secret',
                                'Secret du webhook Brevo -> fonction brevo-webhook (IOfacto)');
  end if;
end $$;

create or replace function public.verify_webhook_secret(p_secret text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v text;
  diff integer := 0;
begin
  select decrypted_secret into v from vault.decrypted_secrets where name = 'brevo_webhook_secret';
  if v is null or p_secret is null or length(p_secret) <> length(v) then
    return false;
  end if;
  for i in 1..length(v) loop
    diff := diff | (ascii(substr(v, i, 1)) # ascii(substr(p_secret, i, 1)));
  end loop;
  return diff = 0;
end $$;
revoke all on function public.verify_webhook_secret(text) from public, anon, authenticated;
grant execute on function public.verify_webhook_secret(text) to service_role;
