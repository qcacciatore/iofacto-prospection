-- Désinscription (R5/R6) : un jeton signé valide inscrit l'adresse ET le domaine
-- du prospect dans la liste d'opposition, définitivement.
-- Appelée uniquement par la fonction Edge « unsubscribe » (service role).
create or replace function public.unsubscribe_by_token(p_token text, p_source text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  l    public.leads%rowtype;
begin
  if p_source not in ('unsubscribe_link', 'one_click') then
    raise exception 'source inconnue : %', p_source;
  end if;
  v_id := public.verify_unsubscribe_token(p_token);
  if v_id is null then return 'invalid'; end if;

  select * into l from public.leads where id = v_id for update;
  if not found then
    -- Prospect déjà purgé : rien à bloquer de plus, on répond « ok » sans rien révéler.
    insert into public.audit_log (lead_id, event, payload)
    values (v_id, 'unsubscribe:unknown_lead', jsonb_build_object('source', p_source));
    return 'ok';
  end if;

  perform public.suppress(l.contact_email, l.domain, p_source);

  if l.status not in ('rejected', 'unsubscribed') then
    update public.leads set status = 'unsubscribed', draft_claimed_at = null where id = l.id;
  end if;

  insert into public.audit_log (lead_id, domain, event, payload)
  values (l.id, l.domain, 'unsubscribe', jsonb_build_object('source', p_source, 'previous_status', l.status));
  return 'ok';
end $$;

revoke all on function public.unsubscribe_by_token(text, text) from public, anon, authenticated;
grant execute on function public.unsubscribe_by_token(text, text) to service_role;
