# Fiche du registre des activités de traitement — BROUILLON

> Brouillon à relire. Les champs entre crochets `[…]` sont à compléter.
> Base : art. 30 RGPD ; modèle de registre CNIL.

## Prospection commerciale B2B par email des entreprises ayant récemment enregistré un nom de domaine .fr

| Rubrique | Contenu |
|---|---|
| **Responsable de traitement** | IOfacto SASU, SIREN [·········], [adresse du siège]. Représentant : [nom, fonction]. Contact : [adresse email dédiée, ex. donnees@iofacto.com] |
| **DPO** | Non désigné (non obligatoire : art. 37 RGPD). Référent : [nom] |
| **Date de création / mise à jour de la fiche** | [JJ/MM/AAAA] |

### 1. Finalités
- Prospection commerciale par email, auprès d'**entreprises**, pour proposer des services de conseil en automatisation, RPA, IA agentique et création de sites web.
- Sous-finalités : (a) détecter les noms de domaine .fr récemment enregistrés et sans site web ; (b) rattacher le domaine à une entreprise immatriculée (SIREN) ; (c) trouver une adresse de contact professionnelle ; (d) rédiger, valider puis envoyer **un seul** message ; (e) gérer les oppositions.
- Hors périmètre : prospection de particuliers, relances automatiques, profilage, suivi d'ouverture ou de clic.

### 2. Base légale
**Intérêt légitime** (art. 6.1.f RGPD) : développer l'activité commerciale d'IOfacto auprès de professionnels susceptibles d'avoir besoin de ses services.

Conditions de l'article L.34-5 du CPCE pour la prospection B2B par email sans consentement préalable :
- destinataire contacté **en sa qualité professionnelle** (rattachement obligatoire à un SIREN, règle technique R1) ;
- message **en rapport avec l'activité professionnelle** du destinataire (rédaction à partir du code NAF, R2) ;
- **information et opposition** simples et gratuites dans chaque message (R3, R4, R5).

*Mise en balance des intérêts* : [à rédiger, une demi-page. Points clés : données publiques et professionnelles ; un seul contact par domaine, sans relance ; volume limité (30/jour) ; pas de traçage ; opposition immédiate et permanente ; exclusion des entrepreneurs individuels sans nom commercial distinct, pour éviter de viser une personne physique à titre privé ; respect des oppositions présentes dans SIRENE.]

### 3. Personnes concernées
- Représentants et salariés des entreprises dont l'adresse professionnelle est utilisée, et entrepreneurs individuels **exerçant sous un nom commercial distinct**.
- Exclus : particuliers, EI sans nom commercial distinct, entités dont la fiche SIRENE est non diffusible ou porte une opposition, administrations et collectivités.

### 4. Catégories de données
| Donnée | Source | Utilité |
|---|---|---|
| Nom de domaine, date d'enregistrement | Afnic, open data (liste quotidienne) | point de départ |
| État technique du domaine : DNS (A/AAAA/MX), code HTTP, titre de page, empreinte de parking | consultation technique directe | qualification « sans site » |
| SIREN, dénomination ou nom commercial, code NAF, date de création, état administratif | base SIRENE via l'API Recherche d'entreprises | rattachement B2B, personnalisation |
| Adresse email professionnelle (`contact@domaine`, ou email du titulaire **personne morale** publié par l'Afnic en RDAP) | DNS MX / RDAP Afnic | envoi |
| Brouillon du message, validation (qui, quand) | interne | R11 |
| Date d'envoi, identifiant technique du message | fournisseur d'envoi | preuve, R7 |
| Empreintes SHA-256 des emails et domaines opposés | lien de désinscription, réponses | liste d'opposition |

**Non collectés** : nom des dirigeants, nom de la personne pour un EI (seul le nom commercial est conservé), téléphone, adresse postale, données sensibles, adresses nominatives devinées (`prenom.nom@`), données de navigation ou d'ouverture.

### 5. Destinataires
- Interne : [dirigeant d'IOfacto], seul habilité au back-office.
- Sous-traitants (art. 28) : Supabase (hébergement base et fonctions, région [eu-west-3 Paris]) ; fournisseur d'envoi [Resend / Brevo] ; fournisseur LLM [à choisir] pour la rédaction (reçoit domaine, raison sociale, NAF, date de création : **aucune adresse email**). Voir `03-note-sous-traitants.md`.
- Aucune cession ni location de données.

### 6. Transferts hors UE
[À compléter selon les fournisseurs retenus : aucun si tout est hébergé dans l'UE ; sinon, Data Privacy Framework ou clauses contractuelles types.]

### 7. Durées de conservation (appliquées automatiquement par `run_retention_purge`, chaque jour)
| Données | Durée |
|---|---|
| Domaines non qualifiés (site existant, pas d'entreprise, pas de contact, rejet) | **30 jours** après la collecte |
| Leads non convertis (prospects) | **3 ans** après le dernier contact, ou après la collecte s'il n'y a pas eu d'envoi |
| Journal d'audit d'un lead | supprimé en même temps que le lead |
| Liste d'opposition (empreintes SHA-256) | **sans limite**, pour garantir l'effectivité de l'opposition |

### 8. Mesures de sécurité
- RLS activée sur toutes les tables ; accès limité au service role (fonctions serveur) et aux administrateurs authentifiés listés dans `admin_users`.
- Garde-fous en base (contraintes et triggers), testés automatiquement : pas d'envoi sans SIREN, sans validation humaine, ni vers une adresse ou un domaine opposé ; un envoi par domaine ; plafond journalier.
- Journal d'audit en écriture seule ; liste d'opposition non modifiable ni purgeable.
- Liste d'opposition stockée sous forme d'empreintes, sans adresses en clair.
- Secrets (clé de service, secret cron, clé HMAC de désinscription) gérés dans Supabase Vault et dans les secrets des fonctions, jamais dans le code.
- Fonctions du pipeline appelables uniquement avec un secret partagé (pg_cron).
- Comptes administrateurs : [MFA activée sur Supabase et sur le back-office].

### 9. Droits des personnes
Accès, rectification, effacement, limitation, **opposition** (art. 21 : opposition à la prospection = de plein droit). Exercice : lien de désinscription dans chaque message ou [adresse email dédiée]. Réponse sous un mois. Réclamation possible auprès de la CNIL.

### 10. AIPD
Non requise a priori : pas de critère des lignes directrices du CEPD rempli de façon significative (pas de profilage à effets juridiques, pas de données sensibles, pas de surveillance systématique). [Décision à confirmer et à dater.]
