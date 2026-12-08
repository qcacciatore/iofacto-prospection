-- Décision du 08/12/2026 : associations (catégorie juridique 92xx) et SCI (6540-6544)
-- sont exclues de la prospection. Réglages modifiables, activés par défaut.
alter table public.settings
  add column exclude_associations boolean not null default true,
  add column exclude_sci boolean not null default true;
