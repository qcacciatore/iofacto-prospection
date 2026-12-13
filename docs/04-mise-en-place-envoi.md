# Mise en place de l'envoi (Brevo, sous-domaine `studio.iofacto.com`)

Tout le code est en place et déployé. L'envoi reste **désactivé** tant que l'interrupteur
du back-office (Réglages → Envoi) n'est pas coché : rien ne peut partir par accident.

## 1. Compte Brevo
1. Créer un compte sur brevo.com (offre gratuite : 300 emails/jour).
2. Accepter le DPA (contrat de sous-traitance RGPD) dans les paramètres du compte.

## 2. Authentifier le sous-domaine
1. Brevo → *Expéditeurs, domaines et IP dédiées* → *Domaines* → **Ajouter un domaine** : `studio.iofacto.com`.
2. Brevo affiche 3 ou 4 enregistrements DNS (code Brevo, DKIM, éventuellement SPF/DMARC).
3. OVH → Noms de domaine → iofacto.com → **Zone DNS** → *Ajouter une entrée* : recopier chaque
   enregistrement **tel que Brevo l'indique** (sous-domaine `studio`).
4. Ajouter aussi le DMARC du sous-domaine si Brevo ne le fournit pas :
   - type `TXT`, sous-domaine `_dmarc.studio`, valeur `v=DMARC1; p=none; rua=mailto:contact@iofacto.com`
5. Revenir dans Brevo → **Authentifier** (la propagation DNS peut prendre jusqu'à quelques heures).

## 3. Boîte de réponse
Le sous-domaine `studio.iofacto.com` ne reçoit pas d'emails. Les réponses arrivent dans la boîte
existante de `iofacto.com` (Outlook) : la renseigner comme **adresse de réponse** dans le back-office.
Les emails de `iofacto.com` (MX, SPF, DKIM, DMARC d'Outlook) ne sont **pas modifiés** : on n'ajoute que
des entrées dont le sous-domaine se termine par `studio`.

## 4. Clé API
1. Brevo → *SMTP & API* → *Clés API* → **Générer une clé** (nom : `iofacto-prospection`).
2. Supabase → Edge Functions → *Secrets* → ajouter `BREVO_API_KEY` = la clé. Ne jamais la coller ailleurs.

## 5. Webhook (rebonds, plaintes, désinscriptions)
1. Lire le secret du webhook dans Supabase → SQL Editor :
   ```sql
   select decrypted_secret from vault.decrypted_secrets where name = 'brevo_webhook_secret';
   ```
2. Brevo → *Transactionnel* → *Paramètres* → *Webhooks* → **Ajouter un webhook** :
   - URL : `https://xupgqryjoxvknravorwc.supabase.co/functions/v1/brevo-webhook?k=<secret>`
   - événements : **Hard bounce, Bloqué, Spam (plainte), Désinscrit, Adresse invalide**
     (inutile de cocher Ouvert / Cliqué : ils sont ignorés).

## 6. Réglages du back-office (Réglages → Envoi)
- Adresse d'expédition : `quentin.cacciatore@studio.iofacto.com`
- Adresse de réponse : `quentin@iofacto.com`
- 10 envois/jour, 9:00 → 17:30, délai 15 → 45 min (valeurs par défaut)
- **Ne pas cocher** « Activer l'envoi » avant les tests.

## 7. Tests sur vos propres adresses
1. Ouvrir une fiche dans *Relecture* → **M'envoyer un test** (part uniquement vers votre adresse
   d'administrateur, objet `[TEST]`, lien « Ne plus être contacté » neutralisé).
2. Vérifier : arrivée en boîte de réception (pas en spam), affichage texte et HTML, signature,
   pied de message, bouton « Se désabonner » de Gmail (en-tête List-Unsubscribe).
3. Score de délivrabilité : copier l'adresse affichée par mail-tester.com dans le champ à côté du bouton
   de test, envoyer, puis lire le score sur mail-tester.com (viser 9/10 ou plus).

## 8. Lancement
1. Valider quelques brouillons (statut `ready`).
2. Cocher **Activer l'envoi**. Le premier message part au prochain passage (toutes les 2 min,
   jours ouvrés, dans la plage horaire), puis un toutes les 15 à 45 minutes, 10 par jour au plus.
3. Surveiller pendant deux semaines : rebonds < 3 %, aucune plainte. Puis passer à 20, puis 30/jour.

## Ce que fait le système, en bref
- `send-emails` (pg_cron, toutes les 2 min) : réserve **un** lead prêt si l'heure, le plafond et
  l'espacement le permettent, revérifie la liste d'opposition, envoie via Brevo, enregistre l'envoi.
- Échec réseau / Brevo indisponible : réessai plus tard. Clé refusée : arrêt et alerte.
  Délai dépassé (message peut-être parti) : **jamais** de second essai pour ce domaine.
- `brevo-webhook` : rebond → adresse bloquée ; plainte ou désinscription → adresse **et** domaine bloqués.
- `unsubscribe` : lien « Ne plus être contacté » et bouton « Se désabonner » de Gmail/Outlook.
