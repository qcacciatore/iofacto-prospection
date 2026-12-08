-- Décision du 08/12/2026 : activités immobilières (division NAF 68) exclues de la prospection.
alter table public.settings add column exclude_real_estate boolean not null default true;
