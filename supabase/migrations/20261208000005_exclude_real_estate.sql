-- Décision du 08/12/2026 : activités immobilières (division NAF 68) exclues de la prospection,
-- sauf les agences immobilières (68.31Z), conservées (règle dans _shared/company.ts).
alter table public.settings add column exclude_real_estate boolean not null default true;
