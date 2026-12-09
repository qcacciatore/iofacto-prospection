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

## Déploiement (projet xupgqryjoxvknravorwc) — fait le 08/12/2026
1. Migrations 001, 002, puis 003 (pg_cron/pg_net, secret généré dans Vault).
2. Les 4 fonctions sont déployées avec `verify_jwt = false` : elles exigent l'en-tête `x-cron-secret`,
   vérifié en base par `verify_cron_secret()` contre le secret Vault. Aucun secret n'est à saisir à la main.
3. Reste à faire : créer l'utilisateur admin (Auth), puis
   `insert into admin_users (user_id, email) values ('<uuid>', '<email>');`
4. Back-office : copier `backoffice/.env.example` vers `.env.local`, puis lancer `npm i && npm run dev`.

## Bilan quotidien par email (`daily-report`, 7 h 40 UTC)

Chiffres agrégés des 24 dernières heures (aucune donnée de contact) + alertes :
pas de fichier Afnic ingéré, tâches planifiées en échec, appels hors délai (> 20),
domaines abandonnés par l'API entreprises (> 5), domaines non testés depuis 24 h,
domaines bloqués au rattachement. Chaque bilan est aussi consigné dans `audit_log`
(`daily_report`), même quand l'envoi n'est pas configuré.

Secrets à créer dans Supabase (Edge Functions → Secrets) :

| Secret | Rôle |
|---|---|
| `ALERT_EMAIL_TO` | destinataire du bilan |
| `RESEND_API_KEY` **ou** `BREVO_API_KEY` | service d'envoi |
| `ALERT_EMAIL_FROM` | expéditeur (obligatoire avec Brevo ; avec Resend, `onboarding@resend.dev` par défaut, qui n'écrit qu'à l'adresse du compte Resend) |
