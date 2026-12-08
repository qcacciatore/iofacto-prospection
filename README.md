# IOfacto — Prospection des nouveaux domaines .fr

Pipeline Supabase (Postgres + Edge Functions + pg_cron) et back-office Next.js.
État : **phase 1** (collecte et qualification, sans envoi).

```
supabase/
  migrations/   001 schéma + garde-fous + RLS · 002 empreintes parking · 003 pg_cron
  functions/    ingest-domains · check-website · match-company · find-contact · _shared · tests
  tests/        tests SQL des garde-fous (Postgres local)
backoffice/     Next.js 16, lecture seule (tableau de bord, leads, domaines)
docs/           registre de traitement · page données personnelles · note sous-traitants
```

## Source des domaines
Liste quotidienne Afnic : `https://www.afnic.fr/wp-media/ftp/domaineTLD_Afnic/AAAAMMJJ_CREA_fr.txt`
(page « Données partagées » de l'Afnic, environ 4 500 à 5 000 domaines par jour, disponible 7 jours). `ingest-domains` rejoue les 6 derniers jours de façon idempotente : un jour manqué est rattrapé.

## Tests
```bash
cd supabase/functions && deno test --allow-read tests/
PGHOST=... PGPORT=... supabase/tests/run_sql_tests.sh   # Postgres 15+ jetable
```

## Déploiement (projet xupgqryjoxvknravorwc)
1. Appliquer `supabase/migrations/*` dans l'ordre (la 003 en dernier, après l'étape 3).
2. Déployer les 4 fonctions avec `verify_jwt = false` : elles s'authentifient elles-mêmes via l'en-tête `x-cron-secret`.
3. Secrets :
   - fonctions : `CRON_SECRET` (au moins 32 caractères aléatoires) ;
   - Vault (SQL editor) : `select vault.create_secret('https://xupgqryjoxvknravorwc.supabase.co','project_url');`
     et `select vault.create_secret('<même CRON_SECRET>','cron_secret');`
4. Créer l'utilisateur admin (Auth), puis `insert into admin_users (user_id, email) values ('<uuid>', '<email>');`
5. Back-office : copier `backoffice/.env.example` vers `.env.local`, puis `npm i && npm run dev`.
