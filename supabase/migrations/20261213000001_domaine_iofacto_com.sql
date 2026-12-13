-- Le domaine d'IOfacto est iofacto.com (iofacto.fr n'existe pas) : liens du pied de message,
-- de la signature et de la désinscription.
alter table public.settings alter column unsubscribe_base_url set default 'https://iofacto.com/unsubscribe';
update public.settings set
  unsubscribe_base_url = replace(unsubscribe_base_url, '://iofacto.fr', '://iofacto.com'),
  privacy_url          = replace(privacy_url,          '://iofacto.fr', '://iofacto.com'),
  sender_url           = replace(sender_url,           '://iofacto.fr', '://iofacto.com'),
  cta_url              = replace(cta_url,              '://iofacto.fr', '://iofacto.com'),
  sender_email         = replace(sender_email,         '.iofacto.fr',   '.iofacto.com'),
  reply_to_email       = replace(reply_to_email,       '@iofacto.fr',   '@iofacto.com')
where id;
-- Brouillons non figés : nouveau rendu (le trigger drafts_guard recalcule pied et liens).
update public.drafts d set body_core = d.body_core
from public.leads l
where l.id = d.lead_id and l.status in ('qualified', 'pending_review');
