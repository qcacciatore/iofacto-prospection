# Note sur les sous-traitants — BROUILLON à vérifier

> Les points ci-dessous sont **à vérifier sur les documents contractuels en vigueur** au moment de la souscription (DPA, liste des sous-traitants ultérieurs, régions d'hébergement). Je ne les ai pas consultés en ligne pendant cette session : ils servent de liste de contrôle, pas de conclusion.

## Ce qu'il faut obtenir de chaque fournisseur (art. 28 RGPD)
1. **DPA** signé ou accepté (accord de traitement des données) : objet, durée, instructions, confidentialité, sécurité, sous-traitants ultérieurs, assistance pour les droits, suppression en fin de contrat, audits.
2. **Localisation** des données et du support : UE de préférence.
3. Si transfert hors UE : adhésion au **Data Privacy Framework** UE–États-Unis, ou **clauses contractuelles types** (CCT 2021) avec analyse d'impact du transfert.
4. **Liste des sous-traitants ultérieurs** et procédure de notification des changements.
5. **Rétention** côté fournisseur (journaux, contenus) et possibilité de la réduire.

## Grille par fournisseur

| | Supabase | Fournisseur d'envoi (Resend / Brevo) | Fournisseur LLM : **Mistral AI** (choisi le 09/12/2026) |
|---|---|---|---|
| Données transmises | toutes (hébergement) | email destinataire, contenu du message | domaine, raison sociale / nom commercial, NAF, date de création ; **aucun email** |
| Région à choisir | eu-west-3 (Paris) ✔ choisi | Brevo : société française, à confirmer. Resend : vérifier la région d'envoi UE | société française, API « La Plateforme » : vérifier la région UE et que les données API ne servent pas à l'entraînement |
| DPA | [ ] à accepter dans le dashboard | [ ] | [ ] |
| Transfert hors UE / garanties | [ ] société américaine : DPF / CCT | [ ] | [ ] |
| Points spécifiques | activer MFA ; sauvegardes = copies des données à prendre en compte dans la rétention | **désactiver le suivi d'ouverture et la réécriture des liens (R8)** ; vérifier la durée de conservation des journaux | **pas d'utilisation des données pour l'entraînement** ; rétention minimale ou nulle |

## Recommandation provisoire
- Pour l'envoi, **Brevo** (société française, hébergement UE) simplifie la question des transferts. Resend convient aussi si la région UE et le DPA sont confirmés. Dans les deux cas, couper le tracking au niveau du compte **et** par message.
- Pour le LLM : **Mistral AI** (API `api.mistral.ai`, modèle réglable dans `settings.llm_model`, défaut `mistral-small-latest`). Le code n'envoie que le domaine, la raison sociale, le code et le libellé NAF et la date de création, jamais l'email du contact (vérifié par un test). À faire : accepter le DPA de Mistral, vérifier dans les conditions de l'offre API que les entrées ne servent pas à l'entraînement et la durée de conservation des journaux, puis l'inscrire dans le registre (fiche 01).
- Reporter les choix définitifs dans les fiches 01 (registre) et 02 (page publique).
