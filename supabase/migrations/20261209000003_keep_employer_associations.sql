-- Décision du 09/12/2026 : les associations employeuses (au moins un salarié déclaré
-- dans SIRENE) sont de nouveau prospectables ; les autres restent exclues.
alter table public.settings add column keep_employer_associations boolean not null default true;
