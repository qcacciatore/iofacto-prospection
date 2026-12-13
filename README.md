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

## Phase 2 — Brouillons et relecture (`draft-email`, toutes les 10 min)

- **LLM : Mistral** (`settings.llm_model`, défaut `mistral-small-latest`), sortie JSON contrainte par schéma `{ secteur, accroche, besoin_probable }`. L'accroche est validée (≤ 400 caractères, vouvoiement, sans lien, email, téléphone ni mention légale) puis insérée dans un **template fixe** (`_shared/draft.ts`) : intro (la source des données — R4 — est donnée sur la page « Vos données », liée en pied de message : « Vos données »), accroche, offre du secteur (`sector_offers`, préfixe NAF le plus long), lien de rendez-vous, engagement de non-relance, signature.
- **Pied de message (R3) et lien de désinscription (R5) ajoutés par la base** (trigger `drafts_guard`) à chaque écriture d'un brouillon : ni le LLM, ni l'Edge Function, ni le back-office ne peuvent les retirer. Le lien est `unsubscribe_base_url?t=<token>`, token = lead_id + HMAC-SHA256 (clé générée dans Vault, `verify_unsubscribe_token()` pour la phase 3). Le passage à `ready` revérifie la présence du pied de message et du lien de CE lead.
- Plafond : `draft_daily_cap` brouillons par jour (défaut 40), lots de 5. Aucune rédaction tant que l'identité de l'expéditeur est incomplète ou sans clé Mistral.
- **Back-office** : `/review` (à relire / validés), `/review/<id>` (modifier l'objet et le corps, approuver, rejeter avec raison, régénérer, repasser en relecture), `/settings` (identité de l'expéditeur, offres par secteur). Toutes les actions passent par des RPC qui revérifient le rôle admin.

Secret à créer (Dashboard → Edge Functions → Secrets) : `MISTRAL_API_KEY`.

## Phase 3 — envoi (Brevo)

- `send-emails` (pg_cron toutes les 2 min) : au plus **un** message par passage, jours ouvrés 9h–17h30 (heure de Paris),
  délai aléatoire 15–45 min entre deux envois, plafond 10/jour (R12), interrupteur **désactivé par défaut**.
  Réservation et contrôles en base (`claim_lead_for_send`) : brouillon validé et conforme, opposition revérifiée (R6),
  un seul envoi par domaine (R7). Un envoi dont l'issue est incertaine n'est jamais retenté.
- `send-test` : test d'un brouillon vers l'administrateur connecté (ou une adresse mail-tester.com), lien d'opposition neutralisé.
- `brevo-webhook` : rebond → adresse bloquée ; plainte / désinscription → adresse + domaine bloqués.
- `unsubscribe` : lien « Ne plus être contacté » (page iofacto.com) et désinscription en un clic (RFC 8058).
- R8 adapté : Brevo ne permet pas de couper le suivi des ouvertures/clics hors offre Enterprise ; ces mesures ne sont
  ni récupérées ni utilisées (seuls rebonds/plaintes/désinscriptions sont traités), et la page « Vos données » le dit.
- Mise en place pas à pas : `docs/04-mise-en-place-envoi.md`.
